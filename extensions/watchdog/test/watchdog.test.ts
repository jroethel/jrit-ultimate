import type {
  ConversationId,
  EntryRecord,
  Task,
  ToolExecutionApi,
} from '@earendil-works/pi-durable'
import { apis, eventHost, openers, until, createTestExtensionHost } from '../../../test/helpers.ts'
import { RunFailed } from '../../inbox/api.ts'
import { BACKGROUND_CONTEXT as context, awaitWithContext } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import { obj, opt, str } from '@earendil-works/pi-schema'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import {
  configure,
  createRegistry,
  defineDoc,
  defineExtension,
  defineTask,
  defineTool,
  Harness,
  hook,
  GenerationTask,
  LiveDoc,
  MemoryStorage,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import watchdog, {
  AFTER_RESET_MS,
  diagnose,
  OUTAGE_AFTER_MS,
  OUTAGE_MS,
  RESET_WITHIN_MS,
  RETRY_DELAYS_MS,
  WAKE_POLL_MS,
} from '../server.ts'
import { createWake, SETTLE_MS, TICK_MS } from '../wake.ts'
import { LEFT_OUT, REFUSAL_HINT } from '../refusal.ts'
import { Recover, WatchdogApi } from '../api.ts'
import type { ProviderOut, RecoverService } from '../api.ts'
import { Messages } from '../../messages/api.ts'
import { Standing, Subagents } from '../../subagents/api.ts'
import subagents from '../../subagents/server.ts'
import { Workspaces } from '../../workspaces/workspaces.ts'
import { Branches } from '../../workspaces/api.ts'
import { Thread } from '../../conversations/api.ts'
import { concludedIn } from '../../conversations/projection.ts'
import { Metadata } from '../../../server/metadata.ts'
import { UiState } from '../../../shared/ui-state.ts'
import { createModelGate } from '../../../server/model-gate.ts'
import { guardToolArguments, modelTrace } from '../../../server/tool-arguments.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})
const error = (text = 'invalid model configuration') =>
  fauxAssistantMessage('', { stopReason: 'error', errorMessage: text })
const overloaded = 'Our servers are currently overloaded. Please try again later.'
const rateHint =
  'Still rate limited after Pi’s retries; once the limit resets (or the agent has another model), resume this conversation with a message'
const model = { provider: 'faux', modelId: 'faux-1' }
const Anchor = defineTask<null, { phase: 'done' }, null>({
  name: 'watchdog-test.anchor',
  version: 1,
  initial: () => ({ phase: 'done' }),
  phases: {
    done: (_task, runtime, ctx) =>
      runtime.commit(
        () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
        ctx,
      ),
  },
  abort: (_task, runtime, ctx) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
})
async function fixture(
  respond?: FauxResponseFactory,
  install = true,
  effectGate?: {
    phase: 'retry' | 'report'
    entered: boolean
    promise: Promise<void>
    before?: boolean
  },
  recover?: RecoverService['recover'],
) {
  let now = 1_000_000
  const registry = createRegistry()
  const models = createModels()
  const faux = fauxProvider()
  models.setProvider(faux.provider)
  const route: FauxResponseFactory = (...args) => {
    faux.appendResponses([route])
    return respond?.(...args) ?? fauxAssistantMessage('ok')
  }
  faux.setResponses([route])
  const other = fauxProvider({ provider: 'other' })
  models.setProvider(other.provider)
  const routeOther: FauxResponseFactory = (...args) => {
    other.appendResponses([routeOther])
    return respond?.(...args) ?? fauxAssistantMessage('ok')
  }
  other.setResponses([routeOther])
  const modelGate = createModelGate()
  const trace = modelTrace({
    begin: () => ({ trace: { traceId: '', spanId: '' }, finish: () => {} }),
  } as never)
  registry.install(trace.extension)
  const storage = new MemoryStorage()
  storage.close = async () => {}
  const options = {
    models: guardToolArguments(models, trace, modelGate),
    registry,
    now: () => now,
    settings: { retry: { maxRetries: 0 } },
  }
  let harness = await Harness.open(storage, options, context)
  const root = await harness.root(context, { agent: { model } })
  const lifecycle = openers()
  const notices: string[] = []
  const services = apis()
  services.provided.set('conversations', { concludedIn })
  if (recover) services.provided.set(Recover.name, { recover })
  services.provided.set('workspaces', { doc: Workspaces, get: async () => undefined })
  const starters = new Map<ConversationId, ConversationId>()
  services.provided.set(Branches.name, {
    starter: async (id: ConversationId) => starters.get(id),
    working: async () => false,
  })
  services.provided.set('coding-tools', { stopBackground: async () => undefined })
  const events = eventHost(() => harness, 'test')
  const host = createTestExtensionHost({
    ...services,
    modelGate,
    emit: events.emit,
    harness: () => harness,
    metadata: Metadata,
    notice: (text: string) => notices.push(text),
    onOpen: lifecycle.onOpen,
    scanSubmissions: (...args: Parameters<MemoryStorage['scanSubmissions']>) =>
      storage.scanSubmissions(...args),
  })
  const subagentsHost = {
    ...host,
    onOpen: () => {},
    onClose: () => {},
  } as unknown as Parameters<typeof subagents>[0]
  const backendForStop = subagents(subagentsHost)
  let tick = () => {}
  const wake = createWake({
    now: () => now,
    every: (next) => {
      tick = next
      return () => {}
    },
  })
  const original = watchdog(host, wake)
  const backend = {
    ...original,
    tasks: original.tasks!.map((registered) => {
      if (!effectGate) return registered
      const task = registered as Task<
        null,
        { phase: 'wait' } | { phase: 'retry' } | { phase: 'report' },
        null,
        object
      >
      const phase = effectGate.phase
      const runPhase = task.definition.phases[phase] as typeof task.definition.phases.retry
      return {
        definition: {
          ...task.definition,
          phases: {
            ...task.definition.phases,
            [phase]: async (
              ...[record, runtime, ctx]: Parameters<typeof task.definition.phases.retry>
            ) =>
              runPhase(
                record,
                {
                  ...runtime,
                  conversation: async (...args) => {
                    const handle = (await runtime.conversation(...args))!
                    return new Proxy(handle, {
                      get(target, key) {
                        if (key !== 'submit') return Reflect.get(target, key)
                        return async (...input: Parameters<typeof handle.submit>) => {
                          const pause = async () => {
                            if (!effectGate.entered) {
                              effectGate.entered = true
                              await awaitWithContext(effectGate.promise, ctx)
                            }
                          }
                          if (effectGate.before) await pause()
                          const receipt = await handle.submit(...input)
                          if (!effectGate.before) await pause()
                          return receipt
                        }
                      },
                    })
                  },
                },
                ctx,
              ),
          },
        },
      }
    }),
  }
  const hold = Promise.withResolvers<void>()
  let entered = false
  const refusals: { calls: number; holdAt?: number } = { calls: 0 }
  registry.install(
    defineExtension({
      name: 'test',
      tasks: [Anchor],
      tools: [
        defineTool({
          name: 'hold',
          description: 'Hold a run',
          parameters: obj({}),
          execute: async (_args, _api, ctx) => {
            entered = true
            await awaitWithContext(hold.promise, ctx)
            return { output: [{ type: 'text', text: 'released' }] }
          },
        }),
        defineTool({
          name: 'refuse',
          description: 'Fail with the given text, or succeed without one',
          parameters: obj({ error: opt(str()) }),
          replay: 'safe',
          execute: async (args, _api, ctx) => {
            refusals.calls += 1
            if (refusals.calls === refusals.holdAt) await awaitWithContext(hold.promise, ctx)
            if (args.error !== undefined) throw new Error(args.error)
            return { output: [{ type: 'text', text: 'fine' }] }
          },
        }),
        defineTool({
          name: 'read',
          description: 'Read a file',
          parameters: obj({ path: str() }),
          execute: async ({ path }) => ({
            output: [{ type: 'text', text: `contents of ${path}` }],
          }),
        }),
        defineTool({
          name: 'bash',
          description: 'Refuse, time out, or run and exit with code 1',
          parameters: obj({ command: str() }),
          execute: async ({ command }) => {
            if (command === 'refused') throw new Error('Nothing in this command ran')
            if (command === 'slow') throw new Error('Command timed out after 30 seconds')
            return {
              output: [],
              isError: true,
              diagnostics: [
                { severity: 'error', code: 'exit_code', message: 'Command exited with code 1' },
              ],
            }
          },
        }),
      ],
    }),
  )
  if (install) registry.install(backend)
  async function conversation(title: string, owner?: ConversationId) {
    return harness.commit(async (tx) => {
      const anchor =
        owner === undefined
          ? undefined
          : await tx.createTask(Anchor, null, {
              conversationId: owner,
              ownership: { kind: 'conversation' },
            })
      const child = await tx.createConversation({
        ownership: anchor === undefined ? { kind: 'ownerless' } : { kind: 'task', taskId: anchor },
      })
      await configure(tx, child.id, { model })
      Object.assign(await tx.doc(Metadata, child.id), { title })
      if (owner !== undefined)
        (await tx.doc(Subagents, owner)).agents[String(child.id)] = {
          conversationId: child.id,
          agent: 'scout',
          background: true,
        }
      return child.id
    }, context)
  }
  const ultimate = await conversation('@ultimate')
  await harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ultimate
  }, context)
  async function open() {
    await lifecycle.open()
    harness.resume()
  }
  async function close() {
    await lifecycle.close()
    await harness.close(context)
  }
  if (install) await open()
  cleanups.push(close)
  const entries = async (id = ultimate, kind = 'watchdog.failure'): Promise<EntryRecord[]> =>
    (
      await harness.commit(
        (tx) => tx.scanEntries({ conversationId: id, order: 'ascending' }, 500),
        context,
      )
    ).items.filter((entry) => entry.kind === kind)
  const tasks = async () =>
    (await harness.commit((tx) => tx.scanTasks({ kind: 'watchdog.failure' }, 500), context)).items
  const submit = async (id: ConversationId, content: string, requestId?: string) =>
    (await harness.conversation(id, context))!.submit(
      { type: 'input', content, ...(requestId ? { requestId } : {}) },
      context,
    )
  return {
    get harness() {
      return harness
    },
    root,
    registry,
    host,
    modelGate,
    starters,
    refusals,
    failures: (since: number) => services.need(WatchdogApi).failures(since),
    ultimate,
    notices,
    conversation,
    entries,
    tasks,
    submit,
    held: () => entered,
    release: hold.resolve,
    stop: async (id: ConversationId, parent: ConversationId) => {
      const tool = backendForStop.tools!.find((candidate) => candidate.name === 'subagent')!
      const memos = new Map<string, unknown>()
      return tool.execute(
        { action: 'stop', id },
        {
          conversationId: parent,
          callId: 'stop-test',
          snapshot: harness.snapshot.bind(harness),
          commit: harness.commit.bind(harness),
          waitForTask: harness.waitForTask.bind(harness),
          details: async () => {},
          memo: async (key: string, value: unknown) => {
            if (value === context) return memos.get(key)
            if (!memos.has(key)) memos.set(key, value)
            return memos.get(key)
          },
        } as unknown as ToolExecutionApi,
        context,
      )
    },
    open,
    install: async () => {
      registry.install(backend)
      await open()
    },
    detach: lifecycle.close,
    reopen: async (downFor = 0) => {
      await close()
      now += downFor
      harness = await Harness.open(storage, options, context)
      await open()
    },
    crash: async () => {
      await lifecycle.close()
      harness = await Harness.open(storage, options, context)
      await open()
    },
    /** Time passes while the host is awake: the wake ticker keeps ticking. */
    advance: (ms: number) => {
      const end = now + ms
      while (now < end) {
        now = Math.min(end, now + TICK_MS)
        tick()
      }
      harness.resume()
    },
    /** The host is suspended for `ms`: on resume, due timers fire before the wake ticker catches up. */
    suspend: (ms: number) => {
      now += ms
      harness.resume()
    },
    /** The wake ticker's first tick after a suspension. */
    tick: () => tick(),
    now: () => now,
    sleeping: async () => {
      await until(async () => (await tasks()).some((task) => task.state.status === 'sleeping'))
      return (await tasks()).find((task) => task.state.status === 'sleeping')!
    },
  }
}
const inputText = (transcript: Parameters<FauxResponseFactory>[0]) => {
  const message = transcript.messages.findLast((candidate) => candidate.role === 'user')
  return typeof message?.content === 'string' ? message.content : ''
}

it('reports a branch failure once, with its title, error and last tool step; replay sends no duplicate', async () => {
  const f = await fixture((transcript) =>
    inputText(transcript) === 'fail' ? error() : fauxAssistantMessage('ok'),
  )
  const branch = await f.conversation('Fix the build')
  await f.harness.commit(async (tx) => {
    await tx.appendEntry(branch, {
      kind: 'pi.assistant',
      model: [
        fauxAssistantMessage([fauxToolCall('read', { path: 'README.md' })], {
          stopReason: 'toolUse',
        }),
      ],
    })
  }, context)
  await (await f.submit(branch, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toEqual({
    conversation: branch,
    title: 'Fix the build',
    error: 'invalid model configuration',
    step: 'read',
    retried: false,
  })
  await f.reopen()
  await f.open()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(1)
  expect(await f.tasks()).toHaveLength(1)
  expect(f.notices).toEqual([])
  expect(await f.failures(0)).toEqual([
    {
      conversation: branch,
      title: 'Fix the build',
      error: 'invalid model configuration',
      step: 'read',
      retried: false,
      at: 1_000_000,
    },
  ])
  expect(await f.failures(1_000_001)).toEqual([])
  const failed = await eventHost(() => f.harness, 'test').eventLog.recent({ events: [RunFailed] })
  expect(failed.map((event) => event.data)).toEqual([
    {
      conversation: branch,
      text: `#${branch} "Fix the build" failed: invalid model configuration`,
      owner: 'ultimate',
    },
  ])
})

it('routes an owned child failure only to its parent', async () => {
  const f = await fixture((transcript) =>
    inputText(transcript) === 'fail' ? error() : fauxAssistantMessage('ok'),
  )
  const parent = await f.conversation('Coordinator')
  const child = await f.conversation('Scout', parent)
  await (await f.submit(child, 'fail')).wait(context)
  await until(async () => (await f.entries(parent)).length === 1)
  expect(await f.entries()).toHaveLength(0)
  expect(await f.entries(parent, 'subagents.report')).toHaveLength(0)
})

it('reports a run that a crash interrupted at once, without a retry', async () => {
  let answering = false
  const f = await fixture((transcript) => {
    if (inputText(transcript) !== 'answer slowly') return fauxAssistantMessage('ok')
    answering = true
    return new Promise(() => {})
  })
  const branch = await f.conversation('Long task')
  await f.submit(branch, 'answer slowly')
  await until(() => answering)
  await f.crash()
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toEqual({
    conversation: branch,
    title: 'Long task',
    error: 'The host stopped while the model was answering, on attempt 1',
    step: 'model request',
    retried: false,
  })
  await f.harness.waitForIdle(context)
  const [task] = await f.tasks()
  expect(task.state.status).toBe('terminal')
  expect(task.input).toMatchObject({ temporary: false })
})

it('ignores user Stop', async () => {
  const f = await fixture((transcript) =>
    inputText(transcript) === 'hold'
      ? fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
      : fauxAssistantMessage('ok'),
  )
  const branch = await f.conversation('Stop me')
  const submitted = await f.submit(branch, 'hold')
  await until(async () => f.held())
  const run = (await f.harness.snapshot(LiveDoc, branch, context))!.run!
  await f.harness.abortTask(run.taskId, context)
  expect(await submitted.wait(context)).toMatchObject({ status: 'unanswered', reason: 'aborted' })
  f.release()
  await f.detach()
  expect(await f.tasks()).toHaveLength(0)
  expect(await f.entries()).toHaveLength(0)
})

it.each([false, true])(
  'subagent Stop cancels a delayed watchdog retry across reopen: %s',
  async (reopen) => {
    const seen: string[] = []
    const f = await fixture((transcript) => {
      const text = inputText(transcript)
      seen.push(text)
      return text === 'fail' ? error(overloaded) : fauxAssistantMessage('ok')
    })
    const parent = await f.conversation('Coordinator')
    const child = await f.conversation('Scout', parent)
    await (await f.submit(child, 'fail')).wait(context)
    await f.sleeping()
    if (reopen) await f.reopen()
    await f.stop(child, parent)
    await f.reopen()
    f.advance(60_000)
    await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
    expect(seen).toEqual(['fail'])
    expect(await f.entries(parent)).toHaveLength(0)
    expect(
      (await f.host.scanSubmissions({ conversationId: child }, 100, undefined, context)).items.some(
        (input) => input.requestId?.startsWith('watchdog-retry:'),
      ),
    ).toBe(false)
  },
)

it.each(['queued', 'running'] as const)(
  'subagent Stop cancels a %s watchdog continuation',
  async (state) => {
    const barrier = Promise.withResolvers<void>()
    const admission = {
      phase: 'retry' as const,
      entered: false,
      promise: barrier.promise,
      before: true,
    }
    const f = await fixture(
      (transcript) => {
        const text = inputText(transcript)
        if (text === 'fail') return error(overloaded)
        return fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
      },
      true,
      state === 'queued' ? admission : undefined,
    )
    const parent = await f.conversation('Coordinator')
    const child = await f.conversation('Scout', parent)
    await (await f.submit(child, 'fail')).wait(context)
    await f.sleeping()
    f.advance(60_000)
    if (state === 'queued') {
      await until(async () => admission.entered)
      await f.submit(child, 'hold')
      await until(async () => f.held())
      barrier.resolve()
    }
    await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
    await until(async () =>
      (await f.host.scanSubmissions({ conversationId: child }, 100, undefined, context)).items.some(
        (input) => input.requestId?.startsWith('watchdog-retry:'),
      ),
    )
    await f.stop(child, parent)
    f.release()
    const inputs = (
      await f.host.scanSubmissions({ conversationId: child }, 100, undefined, context)
    ).items
    expect(inputs.find((input) => input.requestId?.startsWith('watchdog-retry:'))).toMatchObject({
      status: 'unanswered',
      reason: 'aborted',
    })
    expect((await f.harness.snapshot(LiveDoc, child, context))?.run).toBeUndefined()
    expect(await f.entries(parent)).toHaveLength(0)
  },
)

it('waits 60 s, then continues once, and a reopen repeats nothing', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    if (text === 'fail' || text.startsWith('Your previous run')) {
      seen.push(text)
      return text === 'fail'
        ? error(
            'Incomplete Claude Code upstream response (status unknown, capture incomplete, relay failure Error)',
          )
        : fauxAssistantMessage('recovered')
    }
    return fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Provider blip')
  await (await f.submit(branch, 'fail')).wait(context)
  const sleeping = await f.sleeping()
  expect(sleeping.state).toMatchObject({ status: 'sleeping', until: 1_060_000 })
  f.advance(59_999)
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail'])
  await f.reopen()
  f.advance(1)
  await until(async () => seen.length === 2)
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(0)
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(seen).toHaveLength(2)
})

it('continues at once, without a delay, when a recover provider says it recovered the run', async () => {
  const seen: string[] = []
  const asked: string[] = []
  const f = await fixture(
    (transcript) => {
      const text = inputText(transcript)
      seen.push(text)
      return text === 'fail'
        ? error('Weekly usage limit reached')
        : fauxAssistantMessage('recovered')
    },
    true,
    undefined,
    async (tx, id, message) => {
      asked.push(message)
      // Pi refuses table reads after the first table write in a commit, and a provider that moves the run writes one.
      await tx.appendEntry(id, { kind: 'models.reason', data: { reason: 'failover' } })
      return true
    },
  )
  const branch = await f.conversation('Limit')
  await (await f.submit(branch, 'fail')).wait(context)
  await until(async () => seen.length === 2)
  await f.harness.waitForIdle(context)
  expect(asked).toEqual(['Weekly usage limit reached'])
  expect(seen[1]).toContain('start afresh')
  expect(await f.entries()).toHaveLength(0)
})

it('backs off over four continuations, then reports once after all of them', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    if (text !== 'fail' && !text.startsWith('Your previous run')) return fauxAssistantMessage('ok')
    seen.push(text)
    return error('Claude Code stream timed out')
  })
  const branch = await f.conversation('Outage')
  await (await f.submit(branch, 'fail')).wait(context)
  for (const [attempt, delay] of RETRY_DELAYS_MS.entries()) {
    const sleeping = await f.sleeping()
    const { until: wakeAt } = sleeping.state as { until: number }
    f.advance(delay - 1)
    await f.harness.waitForIdle(context)
    expect(seen).toHaveLength(attempt + 1)
    expect(wakeAt).toBe(f.now() + 1)
    f.advance(1)
    await until(async () => seen.length === attempt + 2)
    await f.harness.waitForIdle(context)
    if (attempt === 1) await f.reopen()
  }
  await until(async () => (await f.entries()).length === 1)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect((await f.entries())[0].data).toMatchObject({ retried: true, retries: 4 })
  expect(seen).toHaveLength(5)
  const requests = (
    await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context)
  ).items.flatMap((input) =>
    input.requestId?.startsWith('watchdog-retry:') ? [input.requestId] : [],
  )
  expect(new Set(requests).size).toBe(4)
})

it.each(['sent nothing', 'sent no first event'])(
  'reports after the continuation stalls the same way (%s), naming the stall and the model',
  async (wording) => {
    const stall = `Model stream stalled: anthropic/claude-opus-5-5 ${wording} for 300 s`
    const seen: string[] = []
    const f = await fixture((transcript) => {
      const text = inputText(transcript)
      if (text !== 'fail' && !text.startsWith('Your previous run'))
        return fauxAssistantMessage('ok')
      seen.push(text)
      return error(stall)
    })
    const branch = await f.conversation('Silent model')
    await (await f.submit(branch, 'fail')).wait(context)
    await f.sleeping()
    f.advance(RETRY_DELAYS_MS[0])
    await until(async () => (await f.entries()).length === 1)
    await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
    expect(seen).toHaveLength(2)
    expect((await f.entries())[0].data).toMatchObject({
      conversation: branch,
      error: stall,
      retried: true,
      hint: expect.stringMatching(
        new RegExp(
          `^anthropic/claude-opus-5-5 stalled twice in a row \\(${wording} for 300 s\\).*not a login problem`,
        ),
      ),
    })
  },
)

it('drops a pending continuation once the conversation ran again, even if that run failed too', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' || text === 'again' ? error(overloaded) : fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Moved on')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  await (await f.submit(branch, 'again')).wait(context)
  // Both failures sleep until the same minute: only the newer one continues.
  await until(async () => (await f.tasks()).length === 2)
  f.advance(60_000)
  await until(async () => seen.length === 3)
  await f.harness.waitForIdle(context)
  expect(seen.slice(0, 2)).toEqual(['fail', 'again'])
  expect(seen[2]).toContain('Your previous run stopped with a provider error')
  const continuations = (
    await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context)
  ).items.filter((input) => input.requestId?.startsWith('watchdog-retry:'))
  expect(continuations).toHaveLength(1)
})

it.each(['retry', 'report'] as const)(
  'deduplicates %s after a crash between submit and its checkpoint',
  async (phase) => {
    const barrier = Promise.withResolvers<void>()
    const held = { phase, entered: false, promise: barrier.promise }
    const f = await fixture(
      (transcript) => {
        const text = inputText(transcript)
        if (phase === 'retry')
          return text === 'fail' ? error(overloaded) : fauxAssistantMessage('recovered')
        return text === 'fail' ? error('invalid model configuration') : fauxAssistantMessage('ok')
      },
      true,
      held,
    )
    const branch = await f.conversation('Crash gap')
    await (await f.submit(branch, 'fail')).wait(context)
    if (phase === 'retry') {
      await f.sleeping()
      f.advance(60_000)
    }
    await until(async () => held.entered)
    await f.reopen()
    barrier.resolve()
    if (phase === 'report') await until(async () => (await f.entries()).length === 1)
    await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
    await f.reopen()
    await f.harness.waitForIdle(context)
    expect(await f.entries()).toHaveLength(phase === 'report' ? 1 : 0)
    const requests = (
      await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context)
    ).items
    expect(requests.filter((input) => input.requestId?.startsWith('watchdog-retry:'))).toHaveLength(
      phase === 'retry' ? 1 : 0,
    )
  },
)

it('recognizes pi-ai retryable errors, and leaves a conversation that somebody resumed alone', async () => {
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    if (text === 'fail') return error(overloaded)
    if (text === 'hold')
      return fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
    return fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Resumed')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  await f.submit(branch, 'hold')
  await until(async () => f.held())
  f.advance(60_000)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect(await f.entries()).toHaveLength(0)
  const inputs = (await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context))
    .items
  expect(inputs.some((input) => input.requestId?.startsWith('watchdog-retry:'))).toBe(false)
  f.release()
})

it("continues a run that failed on the user's answer to a card", async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' ? error(overloaded) : fauxAssistantMessage('recovered')
  })
  const branch = await f.conversation('Answered')
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.push({
      id: 7,
      from: 'user',
      to: branch,
      text: 'fail',
      at: 0,
      reply: true,
      re: 6,
      state: 'delivered',
    })
  }, context)
  await (await f.submit(branch, 'fail', 'board:7')).wait(context)
  await f.sleeping()
  f.advance(60_000)
  await until(async () => seen.length === 2)
  expect(seen[1]).toMatch(/^Your previous run stopped with a provider error/)
})

it('reports a faulted message delivery to its sender, once', async () => {
  const f = await fixture()
  const branch = await f.conversation('Favourites')
  const Delivery = defineTask<
    { message: { id: number; from: number; to: number } },
    { phase: 'deliver' },
    null
  >({
    name: 'board.delivery',
    version: 1,
    initial: () => ({ phase: 'deliver' }),
    phases: {
      deliver: () => {
        throw new Error('messages needs subagents, which no enabled extension provides')
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
  f.registry.install(defineExtension({ name: 'messages', tasks: [Delivery] }))
  await f.harness.commit(
    (tx) =>
      tx.createTask(
        Delivery,
        { message: { id: 5, from: f.ultimate, to: branch } },
        { conversationId: ROOT_CONVERSATION_ID, ownership: { kind: 'conversation' } },
      ),
    context,
  )
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toEqual({
    conversation: branch,
    title: 'Favourites',
    error:
      'Message 5 to #' +
      branch +
      ' was not delivered: messages needs subagents, which no enabled extension provides',
    step: 'message delivery',
    retried: false,
  })
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(1)
})

it('reports a faulted delivery from the user to @ultimate as a card, not a notice', async () => {
  const f = await fixture()
  const Delivery = defineTask<
    { message: { id: number; from: 'user'; to: number } },
    { phase: 'deliver' },
    null
  >({
    name: 'board.delivery',
    version: 1,
    initial: () => ({ phase: 'deliver' }),
    phases: {
      deliver: () => {
        throw new Error('disposed')
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
  f.registry.install(defineExtension({ name: 'messages', tasks: [Delivery] }))
  await f.harness.commit(
    (tx) =>
      tx.createTask(
        Delivery,
        { message: { id: 9, from: 'user', to: f.ultimate } },
        { conversationId: ROOT_CONVERSATION_ID, ownership: { kind: 'conversation' } },
      ),
    context,
  )
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toMatchObject({ step: 'message delivery' })
  expect(f.notices).toEqual([])
})

it('reports a generation running at installation without backfilling newer historical failures', async () => {
  const f = await fixture((transcript) => {
    if (inputText(transcript).startsWith('[run failed]')) return fauxAssistantMessage('ok')
    if (inputText(transcript) === 'historical') return error('old failure')
    return transcript.messages.at(-1)?.role === 'toolResult'
      ? error('in-flight failure')
      : fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
  }, false)
  const running = await f.conversation('In flight at install')
  const pending = await f.submit(running, 'in flight')
  await until(async () => f.held())
  const historical = await f.conversation('Already failed')
  await (await f.submit(historical, 'historical')).wait(context)
  await f.install()
  f.release()
  await pending.wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toMatchObject({
    conversation: running,
    error: 'in-flight failure',
  })
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(1)
  expect(await f.tasks()).toHaveLength(1)
})

it('recovers missed failures without reporting historical failures on fresh install', async () => {
  const f = await fixture(
    (transcript) => (inputText(transcript) === 'fail' ? error() : fauxAssistantMessage('ok')),
    false,
  )
  const branch = await f.conversation('Offline failure')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.install()
  await f.harness.waitForIdle(context)
  expect(await f.tasks()).toHaveLength(0)
  await f.detach()
  await (await f.submit(branch, 'fail')).wait(context)
  await f.reopen()
  await until(async () => (await f.entries()).length === 1)
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(1)
})

it.each([false, true])(
  'does not borrow retryability from history (no model: %s)',
  async (noModel) => {
    const f = await fixture((transcript) =>
      inputText(transcript) === 'fail'
        ? error('invalid configuration')
        : fauxAssistantMessage('ok'),
    )
    const branch = await f.conversation('Current failure')
    await f.harness.commit(async (tx) => {
      await tx.appendEntry(branch, {
        kind: 'pi.assistant',
        model: [
          fauxAssistantMessage([fauxToolCall('read', { path: 'README.md' })], {
            stopReason: 'toolUse',
          }),
        ],
      })
      await tx.appendEntry(branch, {
        kind: 'pi.assistant',
        model: [error(overloaded)],
      })
      if (noModel)
        await configure(tx, branch, { model: { provider: 'missing', modelId: 'missing' } })
    }, context)
    await (await f.submit(branch, 'fail')).wait(context)
    await until(async () => (await f.entries()).length === 1)
    expect((await f.entries())[0].data).toMatchObject({
      conversation: branch,
      step: 'read',
      retried: false,
      error: noModel ? 'Model missing/missing is not available' : 'invalid configuration',
    })
    f.advance(60_000)
    await f.harness.waitForIdle(context)
    expect((await f.tasks()).map((task) => task.state.status)).toEqual(['terminal'])
    expect(
      (
        await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context)
      ).items.some((input) => input.requestId?.startsWith('watchdog-retry:')),
    ).toBe(false)
  },
)

it('recovers no-model failures separately from earlier reply-expecting inputs and retry runs', async () => {
  const f = await fixture((transcript) =>
    inputText(transcript) === 'fail' ? error() : fauxAssistantMessage('ok'),
  )
  const branch = await f.conversation('Missing provider')
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.push({
      id: 7,
      from: f.ultimate,
      to: branch,
      text: 'fail',
      at: 0,
      reply: true,
      state: 'delivered',
    })
  }, context)
  await f.detach()
  await (await f.submit(branch, 'fail', 'board:7')).wait(context)
  await f.harness.commit(
    (tx) => configure(tx, branch, { model: { provider: 'missing', modelId: 'missing' } }),
    context,
  )
  await (await f.submit(branch, 'retry', 'watchdog-retry:fixture')).wait(context)
  await (await f.submit(branch, 'manual')).wait(context)
  await f.reopen()
  await until(async () => (await f.entries()).length === 2)
  expect((await f.entries()).map((entry) => entry.data)).toEqual([
    {
      conversation: branch,
      title: 'Missing provider',
      error: 'Model missing/missing is not available',
      step: 'model request',
      retried: true,
    },
    {
      conversation: branch,
      title: 'Missing provider',
      error: 'Model missing/missing is not available',
      step: 'model request',
      retried: false,
    },
  ])
  expect(await f.tasks()).toHaveLength(2)
})

it('writes a display-only card into @ultimate’s own transcript when it fails after every retry, once across a replay', async () => {
  let modelCalls = 0
  const barrier = Promise.withResolvers<void>()
  const held = { phase: 'report' as const, entered: false, promise: barrier.promise }
  const f = await fixture(
    () => {
      modelCalls++
      return error(overloaded)
    },
    true,
    held,
  )
  await (await f.submit(f.ultimate, 'fail')).wait(context)
  for (const delay of RETRY_DELAYS_MS) {
    await f.sleeping()
    f.advance(delay)
    await until(
      async () =>
        held.entered || (await f.tasks()).every((task) => task.state.status !== 'running'),
    )
  }
  await until(async () => held.entered)
  await f.reopen()
  barrier.resolve()
  const own = () => f.entries(f.ultimate, 'watchdog.standing-failure')
  await until(async () => (await own()).length === 1)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(await own()).toHaveLength(1)
  expect(await f.entries()).toHaveLength(0)
  expect((await own())[0].data).toMatchObject({
    conversation: f.ultimate,
    retried: true,
    retries: RETRY_DELAYS_MS.length,
  })
  expect(f.notices).toEqual([])
  expect(modelCalls).toBe(RETRY_DELAYS_MS.length + 1)
})

it('reports a broken login at once, with a hint to log in again and no retry', async () => {
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    return text === 'fail'
      ? error('Claude Code is installed but not logged in. Run `claude auth login` and try again.')
      : fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Logged out')
  await (await f.submit(branch, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toMatchObject({
    retried: false,
    hint: 'Run `claude auth login` in a terminal',
  })
  const inputs = (await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context))
    .items
  expect(inputs.some((input) => input.requestId?.startsWith('watchdog-retry:'))).toBe(false)
})

it('leaves a refused message out of later requests, so the next unrelated turn is answered', async () => {
  const sent: string[][] = []
  const f = await fixture((transcript) => {
    const texts = transcript.messages.flatMap((message) =>
      message.role === 'user' && typeof message.content === 'string' ? [message.content] : [],
    )
    if (texts.some((text) => text.includes('[run failed]'))) return fauxAssistantMessage('ok')
    sent.push(texts)
    return texts.some((text) => text.includes('flagged'))
      ? {
          ...fauxAssistantMessage('', {
            stopReason: 'error',
            errorMessage: 'Cyber safeguards flagged this message.',
          }),
          rawStopReason: 'refusal',
        }
      : fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Refused')
  await (await f.submit(branch, 'a flagged question')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toMatchObject({ retried: false, hint: REFUSAL_HINT })
  expect(await f.entries(branch, 'watchdog.left-out')).toHaveLength(1)
  await (await f.submit(branch, 'an unrelated question')).wait(context)
  expect(sent.at(-1)).toContain('an unrelated question')
  expect(sent.at(-1)).toContain(LEFT_OUT)
  expect(sent.at(-1)!.some((text) => text.includes('flagged'))).toBe(false)
})

// Real errors from failed runs, and what the card's next step is.
it.each([
  [
    'OAuth refresh failed for anthropic: Anthropic token refresh request failed. url=https://platform.claude.com/v1/oauth/token; details=Error: HTTP request failed. status=400; body={"error": "invalid_grant", "error_description": "Refresh token not found or invalid"}',
    false,
    'Log in to anthropic again: [Log in to a provider](#open-auth.login)',
  ],
  [
    'OAuth refresh failed for openai: OpenAI OAuth token request failed (400): {\n  "error": "invalid_grant"\n}',
    false,
    'Log in to openai again: [Log in to a provider](#open-auth.login)',
  ],
  [
    'Claude Code is installed but not logged in. Run `claude auth login` and try again.',
    false,
    'Run `claude auth login` in a terminal',
  ],
  [
    'Incomplete Claude Code upstream response (status unknown, capture incomplete, relay failure Error)',
    true,
    undefined,
  ],
  [
    'Incomplete Claude Code upstream response (status unknown, capture incomplete, relay failure AggregateError)',
    true,
    undefined,
  ],
  [
    'Incomplete Claude Code upstream response (status 200, capture incomplete, relay failure Error, native retries denied 1)',
    true,
    undefined,
  ],
  [
    'Incomplete Claude Code upstream response (status 400, capture incomplete, upstream said: A maximum of 4 blocks with cache_control may be provided. Found 5.)',
    false,
    undefined,
  ],
  [overloaded, true, undefined],
  // A provider that went silent: no silent retries from Pi, one visible retry here.
  ['Model stream stalled: proxy/shopify/dev sent nothing for 300 s', true, undefined],
  [
    "Incomplete Claude Code upstream response (status 429, capture incomplete, upstream said: This request would exceed your account's rate limit. Please try again later.)",
    false,
    rateHint,
  ],
  ['429 Too Many Requests', false, rateHint],
  // Quota and billing errors are not rate limits Pi retries: they fail as usual, without the pause's hint.
  [
    'You exceeded your current quota, please check your plan and billing details. (insufficient_quota)',
    false,
    undefined,
  ],
  [
    'Claude Code billing: this request was charged to Claude usage credits instead of your plan limits (rate limit status allowed_warning, five_hour).',
    false,
    undefined,
  ],
  ['Overloaded (529)', true, undefined],
  // Two branches retried this for an hour before being handed to fresh ones (#1100481, #1111974).
  [
    "Claude Code request rewrite failed: Claude Code request has 190 user messages where Pi's history has 191",
    false,
    'This history does not map onto Claude Code’s request, so every retry fails the same way; switch this conversation to another model or hand its work to a fresh branch, and report the mismatch',
  ],
  // A conversation pinned to a provider whose login was removed (rog, 2026-10-25).
  [
    'Provider is not configured: openrouter',
    false,
    'openrouter has no login here. [Log in to a provider](#open-auth.login) again, or message the conversation: its next run switches to a model that has one',
  ],
  [
    'Claude Code is not installed. Install it with `npm install -g @anthropic-ai/claude-code` or set PI_CLAUDE_CODE_COMMAND to the executable.',
    false,
    undefined,
  ],
  // Five runs failed on an expired gateway credential; their cards showed only the raw 401 body.
  [
    `401 {"type":"error","error":{"type":"authentication_error","message":"Credential has expired. Generate a new one at https://gateway.example.com","code":"token_expired","param":null},"location":"proxy","log_level":"warn","description":"The proxy threw an 'AuthenticationError' error","reason":"Credential has expired. Generate a new one at https://gateway.example.com","details":null}`,
    false,
    'The faux credential expired, so every retry fails the same way: generate a new one at https://gateway.example.com, then resume this conversation with a message',
  ],
  [
    '401 {"error":{"message":"Provided authentication token is expired.","code":"token_expired"}}',
    false,
    'The faux credential expired, so every retry fails the same way: log in to faux again ([Log in to a provider](#open-auth.login)), then resume this conversation with a message',
  ],
] as const)('diagnoses %s', (text, temporary, hint) => {
  const message = error(text)
  expect(diagnose(text, message)).toEqual(hint ? { hint, temporary } : { temporary })
})

// Z.AI's five-hour limit stated its reset in UTC+8, and three cards for one stopped branch said only "once the limit resets".
const usageLimit =
  '429: {"code":"1308","message":"Usage limit reached for 5 hour. Your limit will reset at 2026-12-20 04:15:47"}'

it('names a Z.AI usage limit reset in the host time zone, and raises one inbox card per limit', async () => {
  const zone = process.env.TZ
  process.env.TZ = 'America/New_York'
  cleanups.push(async () => {
    process.env.TZ = zone
  })
  const before = Date.parse('2026-12-19T19:14:00Z')
  expect(diagnose(usageLimit, error(usageLimit), before)).toEqual({
    hint: 'Usage limit reached; it resets at 15:15 today. Resume this conversation with a message then, or switch it to another model',
    temporary: false,
  })
  expect(
    diagnose(usageLimit, error(usageLimit), Date.parse('2026-12-18T12:00:00Z')).hint,
  ).toContain('resets at 15:15 on 2026-12-19')
  expect(diagnose('429 Too Many Requests', error('429 Too Many Requests'), before).hint).toBe(
    rateHint,
  )
  const claude =
    'Claude Code usage limit reached (five_hour), resets at 2026-12-19T20:15:00.000Z: quota exceeded'
  expect(diagnose(claude, error(claude), before).hint).toContain('resets at 15:15 today')

  const f = await fixture((transcript) =>
    inputText(transcript) === 'fail' ? error(usageLimit) : fauxAssistantMessage('ok'),
  )
  const parent = await f.conversation('Coordinator')
  const child = await f.conversation('Scout', parent)
  await (await f.submit(child, 'fail')).wait(context)
  await (await f.submit(parent, 'fail')).wait(context)
  await until(async () => (await f.failures(0)).length === 2)
  const failed = await eventHost(() => f.harness, 'test').eventLog.recent({ events: [RunFailed] })
  expect(failed).toHaveLength(1)
  expect(failed[0].data.text).toContain('Usage limit reached; it resets at')
})

const ReceiptsDoc = defineDoc<{
  highWater?: number
  tasks: Record<string, true>
  pending?: Record<string, true>
}>({
  kind: 'watchdog.receipts',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: () => false,
  initial: () => ({ tasks: {} }),
})

it('advances the watermark past held tasks, tracking them in pending until they settle', async () => {
  const f = await fixture((transcript) => {
    if (inputText(transcript).startsWith('[run failed]')) return fauxAssistantMessage('ok')
    if (inputText(transcript) === 'fail') return error('boom')
    return transcript.messages.at(-1)?.role === 'toolResult'
      ? fauxAssistantMessage('done')
      : fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
  })
  const readReceipts = () => f.harness.snapshot(ReceiptsDoc, ROOT_CONVERSATION_ID, context)
  const generationTask = async (id: ConversationId) =>
    (
      await f.harness.commit(
        (tx) => tx.scanTasks({ conversationId: id, kind: 'pi.generation' }, 500),
        context,
      )
    ).items[0]

  // First failure runs and settles completely; reopen advances highWater past it and prunes its receipt.
  const first = await f.conversation('First')
  await (await f.submit(first, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  await f.harness.waitForIdle(context)
  expect(Object.keys((await readReceipts())!.tasks)).toHaveLength(1)

  await f.reopen()
  await f.harness.waitForIdle(context)
  expect((await readReceipts())!.tasks).toEqual({})

  // A held older task no longer pins the watermark: reopen advances highWater past the newer failure and
  // tracks the held task in pending instead, so the newer failure is reported exactly once across reopens.
  const blocker = await f.conversation('Blocker')
  await f.submit(blocker, 'hold')
  await until(async () => f.held())
  const heldIds = (
    await f.harness.commit((tx) => tx.scanTasks({ conversationId: blocker }, 500), context)
  ).items.map((task) => String(task.id))

  const second = await f.conversation('Second')
  await (await f.submit(second, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 2)
  await until(async () =>
    (await f.harness.commit((tx) => tx.scanTasks({}, 500), context)).items.every(
      (task) => task.conversationId === blocker || task.state.status === 'terminal',
    ),
  )
  const failedTask = await generationTask(second)
  expect(Object.keys((await readReceipts())!.tasks)).toEqual([String(failedTask.id)])

  await f.reopen()
  const duringHold = (await readReceipts())!
  expect(duringHold.tasks).toEqual({})
  expect(Object.keys(duringHold.pending ?? {})).toEqual(heldIds)
  expect(duringHold.highWater!).toBeGreaterThanOrEqual(failedTask.id)
  expect(await f.entries()).toHaveLength(2)

  // Once the held task finishes, the next reopen clears it from pending.
  f.release()
  await f.harness.waitForIdle(context)
  await f.reopen()
  await f.harness.waitForIdle(context)
  const afterRelease = (await readReceipts())!
  expect(afterRelease.tasks).toEqual({})
  expect(afterRelease.pending).toEqual({})
  expect(afterRelease.highWater!).toBeGreaterThanOrEqual(failedTask.id)
  expect(await f.entries()).toHaveLength(2)
})

it('reports a held task that fails after a reopen exactly once', async () => {
  const f = await fixture((transcript) => {
    if (inputText(transcript).startsWith('[run failed]')) return fauxAssistantMessage('ok')
    return transcript.messages.at(-1)?.role === 'toolResult'
      ? error('boom')
      : fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
  })
  const readReceipts = () => f.harness.snapshot(ReceiptsDoc, ROOT_CONVERSATION_ID, context)

  const blocker = await f.conversation('Blocker')
  await f.submit(blocker, 'hold')
  await until(async () => f.held())
  // The reopen moves the held conversation's tasks below the watermark and into pending; only that
  // lets the failure below, which the open scan will never see again, be reported at all.
  await f.reopen()

  await f.detach()
  f.release()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(0)

  await f.reopen()
  await until(async () => (await f.entries()).length === 1)
  await f.harness.waitForIdle(context)
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(1)
  expect((await readReceipts())!.pending).toEqual({})
  expect(f.notices).toEqual([])
})

const continuations = async (f: Awaited<ReturnType<typeof fixture>>, id: ConversationId) =>
  (await f.host.scanSubmissions({ conversationId: id }, 100, undefined, context)).items.filter(
    (input) => input.requestId?.startsWith('watchdog-retry:'),
  )
const HOURS = 60 * 60_000

it('holds a continuation that falls due while the host sleeps until it woke and settled, then sends it once', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' ? error(overloaded) : fauxAssistantMessage('recovered')
  })
  const branch = await f.conversation('Lid closed')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  f.suspend(2 * HOURS)
  await until(async () =>
    (await f.tasks()).some(
      (task) => task.state.status === 'sleeping' && task.state.until === f.now() + WAKE_POLL_MS,
    ),
  )
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail'])
  f.tick()
  f.advance(SETTLE_MS)
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail'])
  f.advance(WAKE_POLL_MS)
  await until(async () => seen.length === 2)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect(seen[1]).toContain('Your previous run stopped with a provider error')
  expect(await continuations(f, branch)).toHaveLength(1)
  expect(await f.entries()).toHaveLength(0)
})

it('continues a run that failed while the host slept without counting it, and a repeated stall across the sleep does not stop it', async () => {
  const stall = 'Model stream stalled: anthropic/claude-opus-5-5 sent nothing for 300 s'
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    if (text === 'fail' || seen.length === 2) return error(stall)
    return fauxAssistantMessage('recovered')
  })
  const branch = await f.conversation('Stalled in the dark')
  f.suspend(3 * HOURS)
  await (await f.submit(branch, 'fail')).wait(context)
  await until(async () => (await f.tasks()).length === 1)
  expect((await f.tasks())[0].input).toMatchObject({
    retries: 0,
    temporary: true,
    cutOffBySleep: true,
    error: stall,
  })
  expect((await f.tasks())[0].input).not.toHaveProperty('hint')
  f.tick()
  f.advance(SETTLE_MS)
  f.advance(WAKE_POLL_MS)
  await until(async () => seen.length === 2)
  await until(async () => (await f.tasks()).length === 2)
  const second = (await f.tasks()).find((task) => task.state.status !== 'terminal')!
  expect(second.input).toMatchObject({ retries: 0, temporary: true, error: stall })
  expect(second.input).not.toHaveProperty('cutOffBySleep')
  f.advance(RETRY_DELAYS_MS[0])
  await until(async () => seen.length === 3)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect(await f.entries()).toHaveLength(0)
  expect(await continuations(f, branch)).toHaveLength(2)
})

it('wakes a conversation whose report arrived while the host slept, once it woke', async () => {
  const report = '[subagent 7 (scout) answered] The answer is 42.'
  const transcripts: string[][] = []
  const f = await fixture((transcript) => {
    const texts = transcript.messages.flatMap((message) =>
      message.role === 'user' && typeof message.content === 'string' ? [message.content] : [],
    )
    transcripts.push(texts)
    return texts.at(-1) === report
      ? error('Connection error.: getaddrinfo ENOTFOUND proxy.shopify.ai')
      : fauxAssistantMessage('read the report')
  })
  const parent = await f.conversation('Coordinator')
  f.suspend(HOURS)
  await (await f.submit(parent, report)).wait(context)
  await until(async () => (await f.tasks()).length === 1)
  expect((await f.tasks())[0].input).toMatchObject({ cutOffBySleep: true })
  // The next dark wake passes the continuation's deadline: still asleep, so nothing is sent.
  f.suspend(30 * 60_000)
  await until(async () =>
    (await f.tasks()).some(
      (task) => task.state.status === 'sleeping' && task.state.until === f.now() + WAKE_POLL_MS,
    ),
  )
  expect(transcripts).toHaveLength(1)
  f.tick()
  f.advance(2 * WAKE_POLL_MS)
  await until(async () => transcripts.length === 2)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect(transcripts[1]).toContain(report)
  expect(transcripts[1].at(-1)).toContain('Your previous run stopped with a provider error')
  expect(await f.entries()).toHaveLength(0)
})

it('sends no continuation when the conversation ran again while the host slept', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' ? error(overloaded) : fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Resumed by hand')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  f.suspend(2 * HOURS)
  await until(async () =>
    (await f.tasks()).some(
      (task) => task.state.status === 'sleeping' && task.state.until === f.now() + WAKE_POLL_MS,
    ),
  )
  f.tick()
  await (await f.submit(branch, 'carry on')).wait(context)
  f.advance(SETTLE_MS + WAKE_POLL_MS)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail', 'carry on'])
  expect(await continuations(f, branch)).toHaveLength(0)
})

it('subagent Stop cancels a continuation that waits for the host to wake', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' ? error(overloaded) : fauxAssistantMessage('ok')
  })
  const parent = await f.conversation('Coordinator')
  const child = await f.conversation('Scout', parent)
  await (await f.submit(child, 'fail')).wait(context)
  await f.sleeping()
  f.suspend(2 * HOURS)
  await until(async () =>
    (await f.tasks()).some(
      (task) => task.state.status === 'sleeping' && task.state.until === f.now() + WAKE_POLL_MS,
    ),
  )
  await f.stop(child, parent)
  f.tick()
  f.advance(SETTLE_MS + WAKE_POLL_MS)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail'])
  expect(await continuations(f, child)).toHaveLength(0)
  expect(await f.entries(parent)).toHaveLength(0)
})

it('still reports a run with no model at once when it fails while the host sleeps', async () => {
  const f = await fixture()
  const branch = await f.conversation('No model in the dark')
  await f.harness.commit(
    (tx) => configure(tx, branch, { model: { provider: 'missing', modelId: 'missing' } }),
    context,
  )
  f.suspend(HOURS)
  await (await f.submit(branch, 'hello')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toMatchObject({
    conversation: branch,
    error: 'Model missing/missing is not available',
    retried: false,
  })
  expect((await f.tasks())[0].input).not.toHaveProperty('cutOffBySleep')
})

type Call = Parameters<typeof fauxToolCall>
const refuse = (text?: string): Call => ['refuse', text === undefined ? {} : { error: text }]
function loop(rounds: Call[][]) {
  let requests = 0
  const respond: FauxResponseFactory = (transcript) => {
    if (inputText(transcript) !== 'loop') return fauxAssistantMessage('ok')
    const calls = rounds[requests++]
    return calls
      ? fauxAssistantMessage(
          calls.map((call) => fauxToolCall(...call)),
          { stopReason: 'toolUse' },
        )
      : fauxAssistantMessage('finished')
  }
  return { respond, requests: () => requests }
}
const same = Array.from({ length: 6 }, () => [refuse('No card was made')])

it('ends a run at the third identical failure, tells the branch’s starter and the branch itself, and never continues it', async () => {
  const looping = loop(same)
  const f = await fixture(looping.respond)
  const starter = await f.conversation('Coordinator')
  const branch = await f.conversation('Ask the user')
  f.starters.set(branch, starter)
  const settled = await (await f.submit(branch, 'loop')).wait(context)
  expect(settled).toMatchObject({ status: 'unanswered', reason: 'repeated_failure' })
  await until(async () => (await f.entries(starter)).length === 1)
  const card = (await f.entries(starter))[0].data as { error: string }
  expect(card).toMatchObject({ conversation: branch, step: 'refuse', retried: false })
  expect(card.error).toBe(
    '`refuse` failed 3 times in a row with the same error, so this run was stopped: No card was made',
  )
  expect(await f.entries(branch, 'watchdog.standing-failure')).toHaveLength(1)
  expect(await f.entries()).toHaveLength(0)
  f.advance(2 * 60 * 60_000)
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(looping.requests()).toBe(3)
  expect(await f.entries(starter)).toHaveLength(1)
})

it.each<[string, Call[][]]>([
  ['a success', [[refuse('a')], [refuse('a')], [refuse()], [refuse('a')], [refuse('a')]]],
  ['another error', [[refuse('a')], [refuse('a')], [refuse('b')], [refuse('a')], [refuse('a')]]],
  ['a parallel call that succeeds', Array.from({ length: 4 }, () => [refuse('a'), refuse()])],
  ['one turn with three identical failures', [[refuse('a'), refuse('a'), refuse('a')]]],
  [
    'a command repeated until it passes',
    Array.from({ length: 4 }, () => [['bash', { command: 'curl -sf localhost' }]]),
  ],
  ['a wait that times out', Array.from({ length: 4 }, () => [['bash', { command: 'slow' }]])],
])('lets a run go on when the failures are broken by %s', async (_name, rounds) => {
  const looping = loop(rounds)
  const f = await fixture(looping.respond)
  const branch = await f.conversation('Work')
  const settled = await (await f.submit(branch, 'loop')).wait(context)
  expect(settled.status).toBe('done')
  expect(looping.requests()).toBe(rounds.length + 1)
  expect(await f.tasks()).toHaveLength(0)
})

it('tells a subagent’s owner why its run was stopped, and shows @ultimate its own', async () => {
  const f = await fixture(loop([...same, ...same]).respond)
  const parent = await f.conversation('Coordinator')
  const child = await f.conversation('Scout', parent)
  const settled = await (await f.submit(child, 'loop')).wait(context)
  expect(settled.status).toBe('unanswered')
  await until(async () => (await f.entries(parent)).length === 1)
  expect((await f.entries(parent))[0].data).toMatchObject({
    conversation: child,
    error: expect.stringContaining('No card was made'),
  })
  expect(await f.entries()).toHaveLength(0)
  await (await f.submit(f.ultimate, 'loop')).wait(context)
  await until(async () => (await f.entries(f.ultimate, 'watchdog.standing-failure')).length === 1)
  expect(await f.entries()).toHaveLength(0)
})

it('counts identical failures across a host restart', async () => {
  const looping = loop(same)
  const f = await fixture(looping.respond)
  const branch = await f.conversation('Work')
  f.refusals.holdAt = 3
  await f.submit(branch, 'loop')
  await until(() => f.refusals.calls === 3)
  await f.reopen()
  await until(async () => (await f.entries()).length === 1)
  expect(f.refusals.calls).toBe(4)
  expect(looping.requests()).toBe(3)
})

it('counts a bash call that was refused before it ran', async () => {
  const looping = loop(Array.from({ length: 6 }, () => [['bash', { command: 'refused' }]]))
  const f = await fixture(looping.respond)
  const branch = await f.conversation('Work')
  await (await f.submit(branch, 'loop')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect(looping.requests()).toBe(3)
})

const limitUntil = (at: number) =>
  `Claude Code usage limit reached (five_hour), resets at ${new Date(at).toISOString()}: quota exceeded`
const settledTasks = (f: Awaited<ReturnType<typeof fixture>>) =>
  until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))

/** Runs stop on a usage limit that resets `resetsIn` ms from now; every answer before `limitedFor` hits it. */
async function limited(
  resetsIn: number,
  limitedFor = resetsIn,
  recover?: RecoverService['recover'],
) {
  const seen: string[] = []
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(
    (transcript) => {
      const text = inputText(transcript)
      if (text.startsWith('[run failed]')) return fauxAssistantMessage('ok')
      seen.push(text)
      return f.now() < start + limitedFor
        ? error(limitUntil(start + resetsIn))
        : fauxAssistantMessage('recovered')
    },
    true,
    undefined,
    recover,
  )
  const start = f.now()
  const branch = await f.conversation('Limited')
  await (await f.submit(branch, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  const hint = async (index = 0) => ((await f.entries())[index].data as { hint: string }).hint
  return { f, branch, seen, hint }
}

// A run stopped minutes before its limit reset, and sat for hours until the user wrote.
it('continues a run once after its usage limit resets, across a restart, and says so on the card', async () => {
  const { f, branch, seen, hint } = await limited(2 * HOURS)
  expect(await hint()).toContain('continues by itself once')
  expect((await f.sleeping()).state).toMatchObject({
    until: f.now() + 2 * HOURS + AFTER_RESET_MS,
    checkpoint: { phase: 'wait' },
  })
  await f.reopen()
  f.advance(2 * HOURS + AFTER_RESET_MS - 1)
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail'])
  f.advance(1)
  await until(async () => seen.length === 2)
  await settledTasks(f)
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(seen[1]).toContain('Your previous run stopped with a provider error')
  expect(await continuations(f, branch)).toHaveLength(1)
  expect(await f.entries()).toHaveLength(1)
})

it('continues after the reset when the recover provider was asked and chose to leave the run where it is', async () => {
  const asked: string[] = []
  const { f, branch, seen, hint } = await limited(HOURS, HOURS, async (_tx, _id, message) => {
    asked.push(message)
    return false
  })
  expect(asked).toHaveLength(1)
  expect(await hint()).toContain('continues by itself once')
  await f.sleeping()
  f.advance(HOURS + AFTER_RESET_MS)
  await until(async () => seen.length === 2)
  await settledTasks(f)
  expect(asked).toHaveLength(1)
  expect(await continuations(f, branch)).toHaveLength(1)
})

it('continues after a reset that passed while the host was down', async () => {
  const { f, branch, seen } = await limited(HOURS)
  await f.sleeping()
  await f.reopen(10 * HOURS)
  await until(async () => seen.length === 2)
  await settledTasks(f)
  expect(await continuations(f, branch)).toHaveLength(1)
})

it('asks for the user when the continued run hits a usage limit again', async () => {
  const { f, branch, seen, hint } = await limited(HOURS, 5 * HOURS)
  await f.sleeping()
  f.advance(HOURS + AFTER_RESET_MS)
  await until(async () => (await f.entries()).length === 2)
  await settledTasks(f)
  expect(await hint(1)).toContain('Resume this conversation with a message then')
  f.advance(10 * HOURS)
  await f.harness.waitForIdle(context)
  expect(seen).toHaveLength(2)
  expect(await continuations(f, branch)).toHaveLength(1)
})

it('asks for the user at once when the reset is more than six hours away', async () => {
  const { f, seen, hint } = await limited(RESET_WITHIN_MS + 1)
  expect(await hint()).toContain('Resume this conversation with a message then')
  await settledTasks(f)
  f.advance(RESET_WITHIN_MS + 2 * AFTER_RESET_MS)
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail'])
})

it.each(['got a new input', 'moved to another model', 'was concluded'])(
  'does not continue after the reset when the conversation %s',
  async (meanwhile) => {
    const { f, branch, seen } = await limited(
      HOURS,
      meanwhile === 'got a new input' ? 0.5 * HOURS : HOURS,
    )
    await f.sleeping()
    f.advance(0.5 * HOURS)
    if (meanwhile === 'got a new input') await (await f.submit(branch, 'go on')).wait(context)
    await f.harness.commit(async (tx) => {
      if (meanwhile === 'moved to another model')
        await configure(tx, branch, { model: { provider: 'faux', modelId: 'faux-2' } })
      if (meanwhile === 'was concluded')
        (await tx.doc(UiState, ROOT_CONVERSATION_ID))['ext.conversations.concluded'] = [branch]
    }, context)
    f.advance(HOURS)
    await settledTasks(f)
    await f.harness.waitForIdle(context)
    expect(seen).toEqual(meanwhile === 'got a new input' ? ['fail', 'go on'] : ['fail'])
    expect(await continuations(f, branch)).toHaveLength(0)
  },
)

it('continues every run that stopped on the same limit once after its reset, with one inbox item', async () => {
  const { f, branch, seen } = await limited(HOURS)
  const others = [await f.conversation('Second'), await f.conversation('Third')]
  for (const id of others) await (await f.submit(id, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 3)
  f.advance(HOURS + AFTER_RESET_MS)
  await until(async () => seen.length === 6)
  await settledTasks(f)
  await f.harness.waitForIdle(context)
  for (const id of [branch, ...others]) expect(await continuations(f, id)).toHaveLength(1)
  expect(seen.slice(3).every((text) => text.startsWith('Your previous run'))).toBe(true)
  const failed = await eventHost(() => f.harness, 'test').eventLog.recent({ events: [RunFailed] })
  expect(failed).toHaveLength(1)
})

const elsewhere = { provider: 'other', modelId: 'faux-1' }
const LIMIT = 'Weekly usage limit reached'
type Turn = Call | 'fail' | 'answer'

/** Each request takes the next turn; `recover` moves a failed run to the other provider while `moves` lasts. */
async function moving(turns: Turn[], moves = 1, failWith = LIMIT) {
  const requests: string[][] = []
  const asked: (ProviderOut | undefined)[] = []
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(
    (transcript) => {
      const text = inputText(transcript)
      if (text.startsWith('[run failed]') || text === 'earlier') return fauxAssistantMessage('ok')
      requests.push(
        transcript.messages.flatMap((message) =>
          message.role === 'system'
            ? []
            : [
                typeof message.content === 'string'
                  ? message.content
                  : message.content
                      .map((part) =>
                        part.type === 'text'
                          ? part.text
                          : part.type === 'toolCall'
                            ? part.name
                            : '',
                      )
                      .join(),
              ],
        ),
      )
      const turn = turns.shift() ?? 'answer'
      if (turn === 'answer') return fauxAssistantMessage('done')
      return turn === 'fail'
        ? fauxAssistantMessage('', {
            stopReason: 'error',
            errorMessage: failWith,
            timestamp: f.now(),
          })
        : fauxAssistantMessage([fauxToolCall(...turn)], { stopReason: 'toolUse' })
    },
    true,
    undefined,
    async (tx, id, message, out) => {
      asked.push(out)
      if (moves === 0 || (message !== LIMIT && !out)) return false
      moves -= 1
      await tx.appendEntry(id, { kind: 'models.reason', data: { reason: 'failover' } })
      await configure(tx, id, { model: elsewhere })
      return true
    },
  )
  return { f, requests, asked }
}
const settledAnswer = async (f: Awaited<ReturnType<typeof fixture>>) => {
  await settledTasks(f)
  await f.harness.waitForIdle(context)
}
const reading: Call = ['read', { path: 'a.ts' }]

it('restarts a run that had only read on the next model, from its input, and keeps the attempt in the transcript', async () => {
  const { f, requests } = await moving([reading, ['bash', { command: 'git log | head' }], 'fail'])
  const branch = await f.conversation('Reader')
  await (await f.submit(branch, 'earlier')).wait(context)
  await (await f.submit(branch, 'task')).wait(context)
  await until(() => requests.length === 4)
  await settledAnswer(f)
  expect(requests[3]).toEqual([
    'earlier',
    'ok',
    'task',
    expect.stringContaining('start afresh from the messages above'),
  ])
  const [restarted] = await f.entries(branch, 'watchdog.restarted')
  expect(restarted.data).toMatchObject({ from: 'faux/faux-1', to: 'other/faux-1' })
  expect(await f.entries(branch, 'pi.tool-result')).toHaveLength(2)
  expect(await continuations(f, branch)).toHaveLength(1)
  expect(await f.entries()).toHaveLength(0)
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(requests).toHaveLength(4)
})

it.each<[string, Call]>([
  ['an unknown tool', refuse()],
  ['an unknown command', ['bash', { command: 'deploy' }]],
])('continues on the next model after %s', async (_name, call) => {
  const { f, requests } = await moving([reading, call, 'fail'])
  const branch = await f.conversation('Doer')
  await (await f.submit(branch, 'task')).wait(context)
  await until(() => requests.length === 4)
  await settledAnswer(f)
  expect(requests[3]).toContain('contents of a.ts')
  expect(requests[3].at(-1)).toContain('Continue from where you left off')
  expect(await f.entries(branch, 'watchdog.restarted')).toHaveLength(0)
})

it('restarts once per input: the second failure continues, and a new input may restart again', async () => {
  const { f, requests } = await moving([reading, 'fail', reading, 'fail', 'answer', 'fail'], 3)
  const branch = await f.conversation('Twice')
  await (await f.submit(branch, 'task')).wait(context)
  await until(() => requests.length === 5)
  await settledAnswer(f)
  expect(requests[2].at(-1)).toContain('start afresh')
  expect(requests[4].at(-1)).toContain('Continue from where you left off')
  expect(await f.entries(branch, 'watchdog.restarted')).toHaveLength(1)
  await (await f.submit(branch, 'next task')).wait(context)
  await until(() => requests.length === 7)
  await settledAnswer(f)
  expect(await f.entries(branch, 'watchdog.restarted')).toHaveLength(2)
})

it('never restarts @ultimate or its thread', async () => {
  const { f, requests } = await moving([reading, 'fail', 'answer', reading, 'fail'], 2)
  const thread = await f.conversation('Thread')
  await f.harness.commit(async (tx) => {
    Object.assign(await tx.doc(Thread, thread), { root: f.ultimate })
  }, context)
  for (const id of [f.ultimate, thread]) {
    await (await f.submit(id, 'task')).wait(context)
    await settledAnswer(f)
    expect(await f.entries(id, 'watchdog.restarted')).toHaveLength(0)
  }
  await until(() => requests.length === 6)
  expect(requests[5].at(-1)).toContain('Continue from where you left off')
})

it('restarts from the summary when the run was compacted on the way', async () => {
  const { f, requests } = await moving([reading, reading, 'fail'])
  const branch = await f.conversation('Compacted')
  f.registry.install(
    defineExtension({
      name: 'compacts-once',
      hooks: [
        hook(GenerationTask, {
          async afterTools(_assistant, _results, api, ctx) {
            if (requests.length !== 2) return undefined
            const kept = (await f.entries(branch, 'pi.assistant')).at(-1)!
            await (await f.harness.conversation(branch, ctx))!.submit(
              {
                type: 'write',
                entry: {
                  kind: 'pi.compaction',
                  head: kept.id,
                  model: [{ role: 'user', content: 'summary', timestamp: 1 }],
                },
              },
              ctx,
            )
            return undefined
          },
        }),
      ],
    }),
  )
  await (await f.submit(branch, 'task')).wait(context)
  await until(() => requests.length === 4)
  await settledAnswer(f)
  expect(requests[2]).toEqual(['summary', 'read', 'contents of a.ts'])
  expect(requests[3]).toEqual(['summary', expect.stringContaining('start afresh')])
})

it('counts a provider as out for 30 minutes once the retries after 1 and 5 minutes failed too', async () => {
  const { f, requests, asked } = await moving(Array(3).fill('fail'), 1, overloaded)
  const branch = await f.conversation('Outage')
  await (await f.submit(branch, 'task')).wait(context)
  await until(() => asked.length === 1)
  expect(asked[0]).toBeUndefined()
  for (const delay of RETRY_DELAYS_MS.slice(0, 2)) {
    await f.sleeping()
    f.advance(delay)
    await until(() => asked.length === (delay === RETRY_DELAYS_MS[0] ? 2 : 3))
  }
  expect(asked[1]).toBeUndefined()
  expect(asked[2]).toEqual({ provider: 'faux', until: f.now() + OUTAGE_MS })
  await until(() => requests.length === 4)
  expect(requests[3]).toEqual(['task', expect.stringContaining('start afresh')])
})

it.each([
  ['a rate limit that one run waited out', 2 * OUTAGE_AFTER_MS, true],
  ['one long answer that broke off', undefined, false],
])('judges %s by when its requests failed', async (_name, earlier, out) => {
  const asked: (ProviderOut | undefined)[] = []
  const failedAt = (timestamp: number) =>
    fauxAssistantMessage('', {
      stopReason: 'error',
      errorMessage: '429 Too Many Requests',
      timestamp,
    })
  const f: Awaited<ReturnType<typeof fixture>> = await fixture(
    async () => {
      if (earlier !== undefined)
        await f.harness.commit(
          (tx) =>
            tx.appendEntry(branch, { kind: 'pi.assistant', model: [failedAt(f.now() - earlier)] }),
          context,
        )
      return failedAt(f.now() - OUTAGE_AFTER_MS)
    },
    true,
    undefined,
    async (_tx, _id, _message, provider) => {
      asked.push(provider)
      return false
    },
  )
  const branch = await f.conversation('Held')
  await (await f.submit(branch, 'task')).wait(context)
  await until(() => asked.length > 0)
  expect(asked[0]).toEqual(out ? { provider: 'faux', until: f.now() + OUTAGE_MS } : undefined)
})

it('leaves a failing provider once per input, then reports instead of passing the run back and forth', async () => {
  const { f, requests, asked } = await moving(Array(30).fill('fail'), 9, overloaded)
  const branch = await f.conversation('Both down')
  await (await f.submit(branch, 'task')).wait(context)
  for (let wait = 0; (await f.entries()).length === 0 && wait < 20; wait++) {
    f.advance(RETRY_DELAYS_MS[3])
    await f.harness.waitForIdle(context)
    await until(async () =>
      (await f.tasks()).every((task) => ['terminal', 'sleeping'].includes(task.state.status)),
    )
  }
  await settledAnswer(f)
  expect(await f.entries()).toHaveLength(1)
  expect(asked.filter((out) => out)).toHaveLength(1)
  expect(await f.entries(branch, 'watchdog.restarted')).toHaveLength(1)
  const sent = requests.length
  f.advance(10 * HOURS)
  await f.harness.waitForIdle(context)
  expect(requests).toHaveLength(sent)
})

it('reports a continuation that an extension refuses, once', async () => {
  const { f, requests } = await moving(['fail'])
  const branch = await f.conversation('Refused')
  f.registry.install(
    defineExtension({
      name: 'refuses',
      hooks: [
        hook(GenerationTask, {
          beforeInput: (input) => {
            if (JSON.stringify(input.model).includes('start afresh')) throw new Error('No login')
            return undefined
          },
        }),
      ],
    }),
  )
  await (await f.submit(branch, 'task')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  await settledAnswer(f)
  await f.reopen()
  await f.harness.waitForIdle(context)
  const cards = await f.entries()
  expect(cards).toHaveLength(1)
  expect(cards[0].data).toMatchObject({ hint: 'It could not be continued: No login' })
  expect(requests).toHaveLength(1)
})

const waitingAt = (f: Awaited<ReturnType<typeof fixture>>, count: number) =>
  until(() => f.modelGate.load().faux?.waiting === count)
const until30 = (f: Awaited<ReturnType<typeof fixture>>) => f.now() + OUTAGE_MS

it('moves the runs that wait for a provider whose test request failed, restarting one that had only read', async () => {
  const { f, requests, asked } = await moving([reading, 'answer', refuse()], 2)
  const reader = await f.conversation('Reader')
  const doer = await f.conversation('Doer')
  f.registry.install(
    defineExtension({
      name: 'holds-after-tools',
      hooks: [
        hook(GenerationTask, {
          afterTools: () => {
            f.modelGate.hold('faux')
            return undefined
          },
        }),
      ],
    }),
  )
  const holdAfterFirstTurn = async (id: ConversationId) => {
    f.modelGate.release('faux')
    await f.submit(id, 'task')
    await waitingAt(f, 1)
  }
  await holdAfterFirstTurn(reader)
  f.modelGate.giveUp('faux', until30(f))
  await until(() => requests.length === 2)
  await settledAnswer(f)
  expect(asked).toEqual([{ provider: 'faux', until: until30(f) }])
  expect(requests[1]).toEqual(['task', expect.stringContaining('start afresh')])
  expect((await f.entries(reader, 'watchdog.restarted'))[0].data).toMatchObject({
    from: 'faux/faux-1',
    to: 'other/faux-1',
  })
  await holdAfterFirstTurn(doer)
  f.modelGate.giveUp('faux', until30(f))
  await until(() => requests.length === 4)
  await settledAnswer(f)
  expect(requests[3].at(-1)).toContain('Continue from where you left off')
  expect(await continuations(f, reader)).toHaveLength(1)
  expect(await continuations(f, doer)).toHaveLength(1)
  expect(await f.entries()).toHaveLength(0)
})

it('keeps a run waiting that nobody moves, and answers it once the provider is back', async () => {
  const { f, requests, asked } = await moving([], 0)
  const branch = await f.conversation('Stays')
  f.modelGate.hold('faux')
  const submission = await f.submit(branch, 'task')
  await waitingAt(f, 1)
  f.modelGate.giveUp('faux', until30(f))
  await until(() => asked.length === 1)
  await waitingAt(f, 1)
  expect(await f.tasks()).toHaveLength(0)
  f.modelGate.release('faux')
  expect((await submission.wait(context)).status).toBe('done')
  expect(requests).toEqual([['task']])
})

it('moves a run that starts to wait after the test request failed, also once the host is back', async () => {
  const { f, requests } = await moving([], 1)
  const branch = await f.conversation('Late')
  f.modelGate.hold('faux')
  f.modelGate.giveUp('faux', until30(f))
  await f.detach()
  await f.submit(branch, 'task')
  await waitingAt(f, 1)
  await f.open()
  await until(() => requests.length === 1)
  await settledAnswer(f)
  expect(requests[0].at(-1)).toContain('start afresh')
  expect(await f.entries()).toHaveLength(0)
})

it('leaves a run waiting that already left a failing provider', async () => {
  const { f, asked } = await moving(Array(3).fill('fail'), 1, overloaded)
  const branch = await f.conversation('Left before')
  f.modelGate.hold('other')
  await (await f.submit(branch, 'task')).wait(context)
  for (const delay of RETRY_DELAYS_MS.slice(0, 2)) {
    await f.sleeping()
    f.advance(delay)
    await until(() => asked.length === (delay === RETRY_DELAYS_MS[0] ? 2 : 3))
  }
  await until(() => f.modelGate.load().other?.waiting === 1)
  f.modelGate.giveUp('other', until30(f))
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve))
  expect(asked).toHaveLength(3)
  expect(f.modelGate.load().other?.waiting).toBe(1)
  f.modelGate.release('other')
  await settledAnswer(f)
})
