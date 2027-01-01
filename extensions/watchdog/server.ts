import { parseEntryId, parseTaskId, offsetEntryId } from '../../lib/ids.shared.ts'
import type {
  ConversationId,
  Cursor,
  EntryId,
  SubmissionRecord,
  TaskRecord,
  Tx,
} from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { onCommit } from '../../lib/commits.ts'
import type { JsonValue } from '@earendil-works/chord/json'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry'
import {
  AgentDoc,
  defineDoc,
  defineExtension,
  defineTask,
  GenerationTask,
  hook,
  hookTask,
  LiveDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { Stuck } from '../../server/model-gate.ts'
import { rateLimited } from '../../lib/rate-limit.ts'
import { expiredCredential } from '../../lib/expired-credential.ts'
import { ConversationsApi, Thread } from '../conversations/api.ts'
import { Messages } from '../messages/api.ts'
import type { Message } from '../messages/api.ts'
import { ChildFailures, Standing } from '../subagents/api.ts'
import { RunFailed } from '../inbox/api.ts'
import { Branches } from '../workspaces/api.ts'
import { Recover, WatchdogApi } from './api.ts'
import type { ReportedFailure } from './api.ts'
import type { Failure } from './refs.ts'
import {
  FailureEntry,
  LeftOutEntry,
  RestartedEntry,
  StandingFailureEntry,
} from './entries.shared.ts'
import { attemptSince } from './attempt.ts'
import { isRefusal, leaveOutSinceLastAnswer, REFUSAL_HINT } from './refusal.ts'
import { describeRepeat, REPEATED_FAILURE, REPEAT_HINT, repeatedFailure } from './repeats.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { createWake } from './wake.ts'
import type { Wake } from './wake.ts'

export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000]
export const FAILURE_LIMIT = 20
export const RESET_WITHIN_MS = 6 * 60 * 60_000
export const AFTER_RESET_MS = 60_000
export const OUTAGE_AFTER_MS = RETRY_DELAYS_MS[0] + RETRY_DELAYS_MS[1]
export const OUTAGE_MS = 30 * 60_000

const RETRY = 'watchdog-retry:'
const continuedFailure = (input: SubmissionRecord) =>
  input.requestId?.startsWith(RETRY) ? Number(input.requestId.slice(RETRY.length)) : undefined
const retriesOf = (input: { retried: boolean; retries?: number }) =>
  input.retries ?? (input.retried ? 1 : 0)
const retryDelay = (retries: number) =>
  RETRY_DELAYS_MS[Math.min(retries, RETRY_DELAYS_MS.length - 1)]

const Reported = defineDoc<{ failures: ReportedFailure[] }>({
  kind: 'watchdog.reported',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: checkpointEvery(100),
  initial: () => ({ failures: [] }),
})

const Receipts = defineDoc<ReceiptsDocState>({
  kind: 'watchdog.receipts',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: checkpointEvery(100),
  initial: () => ({ tasks: {} }),
})
const terminal = { status: 'terminal', outcome: { status: 'completed', result: null } } as const
const reportedReasons = ['model_error', 'no_model', 'interrupted', 'restart_limit']
const failed = (task: TaskRecord<JsonValue, JsonValue, JsonValue>) =>
  task.kind === GenerationTask.definition.name &&
  task.state.status === 'terminal' &&
  task.state.outcome.status === 'failed' &&
  reportedReasons.includes(
    (task.state.outcome.error.detail as { reason?: string } | undefined)?.reason ?? '',
  )
const faultedDelivery = (task: TaskRecord<JsonValue, JsonValue, JsonValue>) =>
  task.kind === 'board.delivery' &&
  task.state.status === 'terminal' &&
  task.state.outcome.status === 'faulted'
const reportable = (task: TaskRecord<JsonValue, JsonValue, JsonValue>) =>
  failed(task) || faultedDelivery(task)
const failedInput = (input: SubmissionRecord) =>
  input.type === 'input' && input.status === 'unanswered' && reportedReasons.includes(input.reason)

async function lastErrorBeforeNextGeneration(tx: Tx, task: Generation, next?: Generation) {
  let upper = sharedOrderTaskEntryBoundary(task.id)
  let assistant: AssistantMessage | undefined
  if (
    task.state.status === 'terminal' &&
    task.state.outcome.status === 'failed' &&
    (task.state.outcome.error.detail as { reason?: string } | undefined)?.reason === 'model_error'
  ) {
    let cursor: Cursor | undefined
    do {
      const page = await tx.scanEntries(
        {
          conversationId: task.conversationId,
          minEntryId: sharedOrderTaskEntryBoundary(task.id),
          ...(next ? { maxEntryId: offsetEntryId(sharedOrderTaskEntryBoundary(next.id), -1) } : {}),
          order: 'descending',
        },
        100,
        cursor,
      )
      const entry = page.items.find((candidate) => candidate.model?.[0]?.role === 'assistant')
      const message = entry?.model?.[0]
      if (message?.role === 'assistant') {
        if (message.stopReason === 'error') {
          upper = entry!.id
          assistant = message
        }
        break
      }
      cursor = page.next
    } while (cursor)
  }
  return { upper, assistant }
}

const ZAI_USAGE_LIMIT = /"code":"1308".*reset at (\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)/
const ZAI_UTC_OFFSET_HOURS = 8

const CLAUDE_USAGE_LIMIT = /^Claude Code usage limit reached.*, resets at (\S+): quota exceeded/

export function usageLimitReset(error: string) {
  const claude = CLAUDE_USAGE_LIMIT.exec(error)
  if (claude) return new Date(claude[1])
  const match = ZAI_USAGE_LIMIT.exec(error)
  if (!match) return undefined
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
  return new Date(Date.UTC(year, month - 1, day, hour - ZAI_UTC_OFFSET_HOURS, minute, second))
}

const pad = (value: number) => String(value).padStart(2, '0')

function localReset(reset: Date, now: number) {
  const time = `${pad(reset.getHours())}:${pad(reset.getMinutes())}`
  const day = `${reset.getFullYear()}-${pad(reset.getMonth() + 1)}-${pad(reset.getDate())}`
  return new Date(now).toDateString() === reset.toDateString()
    ? `${time} today`
    : `${time} on ${day}`
}

type Diagnosis = { hint?: string; temporary: boolean; continueAt?: number }

export function diagnose(
  error: string,
  assistant?: AssistantMessage,
  now = Date.now(),
  mayWaitForReset = false,
): Diagnosis {
  if (assistant && isRefusal(assistant)) return { hint: REFUSAL_HINT, temporary: false }
  const reset = usageLimitReset(error)
  if (reset && mayWaitForReset && reset.getTime() - now <= RESET_WITHIN_MS)
    return {
      hint: `Usage limit reached; it resets at ${localReset(reset, now)}. This conversation continues by itself once, shortly after that, unless it gets a message, is stopped, moves to another model or is concluded first`,
      temporary: false,
      continueAt: Math.max(reset.getTime(), now) + AFTER_RESET_MS,
    }
  if (reset)
    return {
      hint: `Usage limit reached; it resets at ${localReset(reset, now)}. Resume this conversation with a message then, or switch it to another model`,
      temporary: false,
    }
  if (rateLimited(error))
    return {
      hint: 'Still rate limited after Pi’s retries; once the limit resets (or the agent has another model), resume this conversation with a message',
      temporary: false,
    }
  if (/not logged in/i.test(error))
    return { hint: 'Run `claude auth login` in a terminal', temporary: false }
  const missing = /Provider is not configured: ([\w-]+)|No API key (?:found )?for "?([\w-]+)/i.exec(
    error,
  )
  if (missing)
    return {
      hint: `${missing[1] ?? missing[2]} has no login here. [Log in to a provider](#open-auth.login) again, or message the conversation: its next run switches to a model that has one`,
      temporary: false,
    }
  // Pi upstream: @earendil-works/pi-claude-code@0.1.0 src/claude-cli.ts (patched) names a failed replay rewrite.
  if (error.startsWith('Claude Code request rewrite failed: '))
    return {
      hint: 'This history does not map onto Claude Code’s request, so every retry fails the same way; switch this conversation to another model or hand its work to a fresh branch, and report the mismatch',
      temporary: false,
    }
  const provider = /OAuth refresh failed for ([\w-]+)/i.exec(error)?.[1] ?? assistant?.provider
  const expired = expiredCredential(error)
  if (expired)
    return {
      hint: `The ${provider ?? 'provider'} credential expired, so every retry fails the same way: ${expired.renewAt ? `generate a new one at ${expired.renewAt}` : `log in to ${provider ?? 'the provider'} again ([Log in to a provider](#open-auth.login))`}, then resume this conversation with a message`,
      temporary: false,
    }
  if (/OAuth refresh failed|invalid_grant/i.test(error))
    return {
      hint: `Log in to ${provider ?? 'the provider'} again: [Log in to a provider](#open-auth.login)`,
      temporary: false,
    }
  return {
    temporary:
      /^Incomplete Claude Code upstream response \(status (200|unknown),/.test(error) ||
      error.startsWith('Model stream stalled: ') ||
      !!(assistant && isRetryableAssistantError(assistant)),
  }
}

const STALL = /^Model stream stalled: (\S+) (.+) for (\d+) s/

function repeatedStall(error: string, previous?: string) {
  const stall = STALL.exec(error)
  if (!stall || error !== previous) return undefined
  return {
    hint: `${stall[1]} stalled twice in a row (${stall[2]} for ${stall[3]} s), so the watchdog stopped continuing it. This is a provider stall, not a login problem: switch this conversation to another model, or resume it with a message once ${stall[1]} answers again`,
    temporary: false,
  }
}

type Continued = { retries: number; waitedForReset: boolean; from?: WatchdogInput }

async function continuedFrom(
  tx: Tx,
  recipient: ConversationId,
  runInputs: SubmissionRecord[],
): Promise<Continued> {
  const continued = runInputs.map(continuedFailure).find((id) => id !== undefined)
  if (continued === undefined) return { retries: 0, waitedForReset: false }
  if (!Number.isInteger(continued)) return { retries: 1, waitedForReset: true }
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanTasks(
      { conversationId: recipient, kind: 'watchdog.failure', order: 'descending' },
      500,
      cursor,
    )
    const previous = page.items.find(
      (task) => (task.input as { failedTask?: number }).failedTask === continued,
    )
    if (previous) {
      const from = previous.input as WatchdogInput
      return {
        retries: retriesOf(from) + (from.cutOffBySleep ? 0 : 1),
        waitedForReset: from.continueAt !== undefined || from.waitedForReset === true,
        from,
      }
    }
    cursor = page.next
  } while (cursor)
  const continuationOfAnUnknownFailureReportsRatherThanLoops = RETRY_DELAYS_MS.length
  return { retries: continuationOfAnUnknownFailureReportsRatherThanLoops, waitedForReset: true }
}

type Generation = TaskRecord<JsonValue, JsonValue, JsonValue>
const sharedOrderTaskEntryBoundary = (id: Generation['id']) => parseEntryId(Number(id))

type ReceiptsDocState = {
  highWater?: number
  tasks: Record<string, true>
  pending?: Record<string, true>
  leaving?: Record<string, { task: number; provider: string; model?: string }>
}

function pruneReceipts(receipts: ReceiptsDocState) {
  if (receipts.highWater === undefined) return
  for (const id of Object.keys(receipts.tasks))
    if (Number(id) <= receipts.highWater) delete receipts.tasks[id]
}

const handled = (receipts: ReceiptsDocState, id: Generation['id']) =>
  receipts.tasks[String(id)] ||
  (id <= (receipts.highWater ?? Infinity) && !receipts.pending?.[String(id)])

function markHandled(receipts: ReceiptsDocState, id: Generation['id']) {
  receipts.tasks[String(id)] = true
  if (receipts.pending) delete receipts.pending[String(id)]
}

function advanceWatermark(receipts: ReceiptsDocState, tasks: readonly Generation[]) {
  for (const task of tasks) {
    receipts.highWater = task.id
    if (task.state.status !== 'terminal' && !receipts.tasks[String(task.id)]) {
      receipts.pending ??= {}
      receipts.pending[String(task.id)] = true
    }
  }
  pruneReceipts(receipts)
}

async function details(tx: Tx, metadata: ExtensionHost['metadata'], task: Generation) {
  const generations: Generation[] = []
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanTasks(
      { conversationId: task.conversationId, kind: GenerationTask.definition.name },
      500,
      cursor,
    )
    generations.push(...page.items)
    cursor = page.next
  } while (cursor)
  const index = generations.findIndex((candidate) => candidate.id === task.id)
  const previous = generations.findLastIndex(
    (candidate) => candidate.id < task.id && failed(candidate),
  )
  const { upper, assistant } = await lastErrorBeforeNextGeneration(tx, task, generations[index + 1])
  const lower =
    previous < 0
      ? 0
      : (await lastErrorBeforeNextGeneration(tx, generations[previous], generations[previous + 1]))
          .upper
  let step = 'model request'
  cursor = undefined
  do {
    const page = await tx.scanEntries(
      { conversationId: task.conversationId, maxEntryId: upper },
      100,
      cursor,
    )
    for (const entry of page.items) {
      const message = entry.model?.[0]
      const call =
        message?.role === 'assistant' &&
        message.content.findLast((part) => part.type === 'toolCall')
      if (call && call.type === 'toolCall') {
        step = call.name
        break
      }
    }
    cursor = page.next
  } while (cursor && step === 'model request')
  const title = (await tx.doc(metadata, task.conversationId)).title ?? 'Untitled'
  return { upper, lower, step, assistant, title, newest: index === generations.length - 1 }
}

type WatchdogInput = Failure & {
  failedTask: number
  recipient: ConversationId
  temporary: boolean
  until: number
  delivery?: true
  cutOffBySleep?: true
  continueAt?: number
  model?: string
  waitedForReset?: true
  start?: EntryId
  continuations?: EntryId[]
  restart?: 'now' | 'before'
  leftOutage?: true
}

async function treeConcluded(host: ExtensionHost, tx: Tx, id: ConversationId) {
  const concluded = await host.need(ConversationsApi).concludedIn(tx)
  for (let at: ConversationId | undefined = id; at !== undefined;)
    if (concluded.has(at)) return true
    else at = (await tx.conversation(at))?.owner?.conversationId
  return false
}

async function answersAnAgent(tx: Tx, inputs: readonly SubmissionRecord[]) {
  const { messages } = await tx.doc(Messages, ROOT_CONVERSATION_ID)
  return inputs.some((input) => {
    const match = /^board:(\d+)$/.exec(input.requestId ?? '')
    return (
      match &&
      messages.some(
        (message) => message.id === Number(match[1]) && message.reply && message.from !== 'user',
      )
    )
  })
}

async function modelOf(tx: Tx, id: ConversationId) {
  const { model } = await tx.doc(AgentDoc, id)
  return model && `${model.provider}/${model.modelId}`
}

async function actsForUltimate(tx: Tx, id: ConversationId, ultimate: ConversationId | undefined) {
  return ultimate !== undefined && ((await tx.doc(Thread, id)).root ?? id) === ultimate
}

export const WAKE_POLL_MS = 60_000
export const SLEEP_CUTS_OFF_WITHIN_MS = 10 * 60_000

export default function watchdog(host: ExtensionHost, wake: Wake = createWake()) {
  const Watchdog = defineTask<
    WatchdogInput,
    { phase: 'wait' } | { phase: 'retry' } | { phase: 'report'; refused?: string },
    null
  >({
    name: 'watchdog.failure',
    version: 1,
    initial: (input) => ({
      phase:
        input.cutOffBySleep || (input.temporary && retriesOf(input) < RETRY_DELAYS_MS.length)
          ? 'wait'
          : 'report',
    }),
    phases: {
      wait: (task, runtime, ctx) => runtime.sleepUntil(task.input.until, { phase: 'retry' }, ctx),
      retry: async (task, runtime, ctx) => {
        const { conversation, failedTask, error, continueAt, model, restart } = task.input
        const request = `${RETRY}${failedTask}`
        const child = (await runtime.conversation(conversation, ctx))!
        let retryAlreadySubmitted = false
        let movedOn = false
        await runtime.commit(async (tx) => {
          retryAlreadySubmitted = !!(await tx.submissionByRequest(child.id, request))
          const newest = (
            await tx.scanTasks(
              {
                conversationId: child.id,
                kind: GenerationTask.definition.name,
                order: 'descending',
              },
              1,
            )
          ).items[0]
          movedOn =
            (await tx.doc(LiveDoc, child.id)).run !== undefined ||
            (newest !== undefined && newest.id > failedTask) ||
            (continueAt !== undefined &&
              ((await modelOf(tx, child.id)) !== model ||
                (await treeConcluded(host, tx, child.id))))
        }, ctx)
        if (!retryAlreadySubmitted && !movedOn) {
          const now = runtime.now()
          if (wake.asleep(now, now))
            return runtime.sleepUntil(now + WAKE_POLL_MS, { phase: 'retry' }, ctx)
          try {
            await child.submit(
              {
                type: 'input',
                content:
                  restart === 'now'
                    ? `The first attempt at this stopped with a provider error (${error}). It had only read, and its steps are left out here: start afresh from the messages above.`
                    : `Your previous run stopped with a provider error (${error}). Continue from where you left off; check what you already did and do not redo it.`,
                requestId: request,
                whenBusy: 'followUp',
              },
              ctx,
            )
          } catch (refusal) {
            if (runtime.signal.aborted) throw refusal
            const refused = refusal instanceof Error ? refusal.message : String(refusal)
            await runtime.commit(
              () => ({ status: 'running', checkpoint: { phase: 'report', refused } }),
              ctx,
            )
            return
          }
        }
        await runtime.commit(() => terminal, ctx)
      },
      report: async (task, runtime, ctx) => {
        const { conversation, title, error, step, failedTask, recipient } = task.input
        const { refused } = task.state.checkpoint
        const hint = refused ? `It could not be continued: ${refused}` : task.input.hint
        const continueAt = refused ? undefined : task.input.continueAt
        const report = `watchdog-report:${failedTask}${refused ? ':refused' : ''}`
        const retries = retriesOf(task.input)
        const data: Failure = {
          conversation,
          title,
          error,
          step,
          retried: retries > 0,
          ...(retries > 1 ? { retries } : {}),
          ...(hint ? { hint } : {}),
        }
        const content = `[run failed] #${conversation} "${title}": ${error}. Last step: ${step}.${retries ? ` After ${retries === 1 ? 'one automatic retry' : `${retries} automatic retries`}.` : ''}${hint ? ` ${hint}.` : ''}`
        if (recipient === conversation && !task.input.delivery) {
          const own = (await runtime.conversation(conversation, ctx))!
          await own.submit(
            {
              type: 'write',
              requestId: report,
              entry: { kind: StandingFailureEntry.kind, data },
            },
            ctx,
          )
        } else {
          const target = (await runtime.conversation(recipient, ctx))!
          await target.submit(
            {
              type: 'input',
              content: `${content}\n${continueAt === undefined ? 'Check the conversation; resume it with a message, or tell the user if it needs them.' : 'Leave it to continue by itself: a message before the reset cancels that and runs into the same limit.'}`,
              entry: { kind: FailureEntry.kind, data },
              requestId: report,
              whenBusy: 'steer',
            },
            ctx,
          )
        }
        await runtime.commit(async (tx) => {
          const reported = await tx.doc(Reported, ROOT_CONVERSATION_ID)
          const limited = usageLimitReset(error) !== undefined
          if (
            !limited ||
            !reported.failures.some((failure) => failure.error === error && failure.hint === hint)
          )
            await host.emit(tx, RunFailed, {
              text: `#${conversation} "${title}" failed: ${limited ? hint : error}`,
              owner: recipient === conversation && !task.input.delivery ? 'user' : 'ultimate',
              conversation,
            })
          reported.failures.push({
            ...data,
            at: task.input.until - retryDelay(retries),
          })
          reported.failures.sort((a, b) => b.at - a.at)
          reported.failures.splice(FAILURE_LIMIT)
          return continueAt === undefined
            ? terminal
            : { status: 'sleeping', until: continueAt, checkpoint: { phase: 'wait' } }
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })

  const EndRepeatingRun = defineTask<
    { generation: number; tool: string; error: string },
    { phase: 'end' },
    { terminate: true }
  >({
    name: 'watchdog.end-repeating-run',
    version: 1,
    initial: () => ({ phase: 'end' }),
    phases: {
      end: async (task, runtime, ctx) => {
        const id = runtime.conversationId
        const { generation, tool, error } = task.input
        const starter = await host.want(Branches)?.starter(id, ctx)
        await runtime.commit(async (tx) => {
          const recipient =
            (await tx.conversation(id))?.owner?.conversationId ??
            starter ??
            (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
          if (recipient === undefined)
            throw new Error('Watchdog needs @ultimate to report a run it stopped')
          // Pi upstream: @earendil-works/pi-durable@1.11.0 src/harness/generation.ts — holdRun settles a run's inputs before the run ends; settled here as failed, the terminated run does not count as an answer.
          const { run } = await tx.doc(LiveDoc, id)
          if (run) {
            for (const input of run.inputs)
              tx.settleSubmission(input, {
                status: 'unanswered',
                reason: REPEATED_FAILURE,
                detail: error,
              })
            run.inputs = []
          }
          const failure: Failure = {
            conversation: id,
            title: (await tx.doc(host.metadata, id)).title ?? 'Untitled',
            error,
            step: tool,
            hint: REPEAT_HINT,
            retried: false,
          }
          if (recipient !== id)
            await tx.appendEntry(id, { kind: StandingFailureEntry.kind, data: failure })
          await tx.createTask(
            Watchdog,
            {
              ...failure,
              failedTask: generation,
              recipient,
              temporary: false,
              until: runtime.now() + retryDelay(0),
            },
            { conversationId: recipient, ownership: { kind: 'conversation' }, background: true },
          )
          return {
            status: 'terminal',
            outcome: { status: 'completed', result: { terminate: true } },
          }
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })

  async function detectFaultedDelivery(task: TaskRecord<JsonValue, JsonValue, JsonValue>) {
    await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      if (handled(receipts, task.id)) return
      markHandled(receipts, task.id)
      if (task.state.status !== 'terminal' || task.state.outcome.status !== 'faulted') return
      const { message } = task.input as { message: Message }
      const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      const recipient = typeof message.from === 'number' ? message.from : ultimate
      if (recipient === undefined)
        throw new Error('Watchdog needs @ultimate to report a faulted message delivery')
      const conversation = typeof message.to === 'number' ? message.to : recipient
      const title = (await tx.doc(host.metadata, conversation)).title ?? 'Untitled'
      await tx.createTask(
        Watchdog,
        {
          failedTask: task.id,
          conversation,
          recipient,
          title,
          error: `Message ${message.id} to ${typeof message.to === 'number' ? `#${message.to}` : message.to} was not delivered: ${task.state.outcome.error.message}`,
          step: 'message delivery',
          retried: false,
          temporary: false,
          delivery: true,
          until: (task.endedAt ?? Date.now()) + retryDelay(0),
        },
        { conversationId: recipient, ownership: { kind: 'conversation' }, background: true },
      )
    }, context)
  }

  async function detect(
    task: TaskRecord<JsonValue, JsonValue, JsonValue>,
    inputs?: SubmissionRecord[],
  ) {
    if (faultedDelivery(task)) return detectFaultedDelivery(task)
    if (!failed(task)) return
    let submissions = inputs
    if (!submissions) {
      submissions = []
      let cursor: Cursor | undefined
      do {
        const page = await host.scanSubmissions(
          { conversationId: task.conversationId, status: 'unanswered' },
          500,
          cursor,
          context,
        )
        submissions.push(...page.items.filter(failedInput))
        cursor = page.next
      } while (cursor)
    }
    await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      if (handled(receipts, task.id)) return
      const info = await details(tx, host.metadata, task)
      const runInputs = submissions.filter(
        (input) =>
          failedInput(input) &&
          input.entry !== undefined &&
          (inputs !== undefined || (input.entry > info.lower && input.entry <= info.upper)),
      )
      markHandled(receipts, task.id)
      const leaving = receipts.leaving?.[task.conversationId]
      delete receipts.leaving?.[task.conversationId]
      if (await answersAnAgent(tx, runInputs)) return
      const child = (await tx.conversation(task.conversationId))!
      const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      const owner = child.owner?.conversationId
      const recipient = owner ?? ultimate
      if (recipient === undefined)
        throw new Error('Watchdog needs @ultimate to report a failed run')
      if (task.state.status !== 'terminal' || task.state.outcome.status !== 'failed') return
      const error = task.state.outcome.error.message
      const end = task.endedAt ?? Date.now()
      const providerError =
        (task.state.outcome.error.detail as { reason?: string } | undefined)?.reason ===
        'model_error'
      const cutOffBySleep =
        providerError &&
        wake.asleep(Math.max(task.startedAt ?? end, end - SLEEP_CUTS_OFF_WITHIN_MS), end)
      const continued = await continuedFrom(tx, recipient, runInputs)
      const { waitedForReset, from } = continued
      const mayWaitForReset = !waitedForReset && !(await treeConcluded(host, tx, child.id))
      const continuations = [
        ...(from?.continuations ?? []),
        ...runInputs
          .filter((input) => continuedFailure(input) !== undefined)
          .map(({ entry }) => entry!),
      ]
      const start = continuations.length
        ? from?.start
        : runInputs.map(({ entry }) => entry!).toSorted((a, b) => a - b)[0]
      const provider = providerError ? info.assistant?.provider : undefined
      const attempt =
        start === undefined ? undefined : await attemptSince(tx, child.id, start, provider)
      const diagnosed = diagnose(error, info.assistant, end, mayWaitForReset)
      const reset = usageLimitReset(error)?.getTime()
      const failing = attempt?.failing
      const keptFailing =
        failing !== undefined &&
        !from?.leftOutage &&
        (diagnosed.temporary || rateLimited(error)) &&
        failing.to - failing.from >= OUTAGE_AFTER_MS &&
        !wake.asleep(failing.from, end)
      const until = reset ?? (keptFailing ? end + OUTAGE_MS : undefined)
      const mayRestart =
        attempt?.onlyRead === true &&
        from?.restart === undefined &&
        info.newest &&
        (await tx.doc(LiveDoc, child.id)).run === undefined &&
        !(await actsForUltimate(tx, child.id, ultimate))
      const alreadyMoved = leaving?.task === task.id && leaving.provider === provider
      const before = alreadyMoved ? leaving.model : await modelOf(tx, child.id)
      const out = provider === undefined || until === undefined ? undefined : { provider, until }
      const recovered =
        alreadyMoved || (await host.want(Recover)?.recover(tx, child.id, error, out))
      const restart = recovered && mayRestart ? 'now' : from?.restart && 'before'
      const leftOutage =
        from?.leftOutage || alreadyMoved || (recovered && out !== undefined && reset === undefined)
      const retries = recovered ? 0 : continued.retries
      const { hint, temporary, continueAt }: Diagnosis =
        recovered || cutOffBySleep
          ? { temporary: true }
          : (repeatedStall(error, from?.cutOffBySleep ? undefined : from?.error) ?? diagnosed)
      const model = await modelOf(tx, child.id)
      if (restart === 'now') {
        const entries = [...attempt!.hidden, ...continuations]
        await tx.appendEntry(RestartedEntry, child.id, {
          data: { entries, from: before ?? '', to: model ?? '' },
          edits: entries.map((target) => ({ target, action: 'omit' })),
        })
      }
      await tx.createTask(
        Watchdog,
        {
          failedTask: task.id,
          conversation: child.id,
          recipient,
          title: info.title,
          error,
          step: info.step,
          ...(hint ? { hint } : {}),
          retried: retries > 0,
          retries,
          temporary,
          until: recovered ? end : end + retryDelay(retries),
          ...(cutOffBySleep ? { cutOffBySleep: true as const } : {}),
          ...(waitedForReset ? { waitedForReset: true as const } : {}),
          ...(start === undefined ? {} : { start }),
          ...(continuations.length ? { continuations } : {}),
          ...(restart ? { restart } : {}),
          ...(leftOutage ? { leftOutage: true as const } : {}),
          ...(continueAt === undefined
            ? {}
            : {
                continueAt,
                ...(model ? { model } : {}),
              }),
        },
        { conversationId: recipient, ownership: { kind: 'conversation' }, background: true },
      )
    }, context)
  }

  async function leaveStuckProvider({ provider, conversation, until }: Stuck) {
    const error = `${provider} stayed over its limit in a test request, so this run moves to its next model`
    const moved = await host.harness().commit(async (tx) => {
      const { run } = await tx.doc(LiveDoc, conversation)
      if (!run || (await tx.doc(AgentDoc, conversation)).model?.provider !== provider) return false
      const inputs = (await Promise.all(run.inputs.map((id) => tx.submission(id)))).filter(
        (input) => input !== undefined,
      )
      const recipient =
        (await tx.conversation(conversation))?.owner?.conversationId ??
        (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      if (recipient === undefined || (await answersAnAgent(tx, inputs))) return false
      if ((await continuedFrom(tx, recipient, inputs)).from?.leftOutage) return false
      const model = await modelOf(tx, conversation)
      const recovered = await host
        .want(Recover)
        ?.recover(tx, conversation, error, { provider, until })
      if (!recovered) return false
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      receipts.leaving = {
        ...receipts.leaving,
        [conversation]: { task: run.taskId, provider, ...(model ? { model } : {}) },
      }
      return true
    }, context)
    if (moved) host.modelGate.refuse(provider, conversation, new Error(error))
  }

  let recovery = Promise.resolve()
  host.implement(ChildFailures, {
    holds: (reason) => reason === REPEATED_FAILURE || reportedReasons.includes(reason),
    continues: (input) => continuedFailure(input) !== undefined,
    continuations: async (tx, parent, child) => {
      const continuations = []
      let cursor: Cursor | undefined
      do {
        const page = await tx.scanTasks(
          { conversationId: parent, kind: Watchdog.definition.name },
          500,
          cursor,
        )
        for (const task of page.items) {
          const { conversation, failedTask } = task.input as WatchdogInput
          if (conversation === child)
            continuations.push({ task: task.id, request: `${RETRY}${failedTask}` })
        }
        cursor = page.next
      } while (cursor)
      return continuations
    },
  })
  host.implement(WatchdogApi, {
    failures: async (since) =>
      (
        (await host.harness().snapshot(Reported, ROOT_CONVERSATION_ID, context))?.failures ?? []
      ).filter((failure) => failure.at >= since),
  })
  host.onOpen(async (opened) => {
    const unsubscribe = onCommit(host.harness(), (publication) => {
      const inputs = publication.changes.flatMap((change) =>
        change.type === 'submission' && failedInput(change.value) ? [change.value] : [],
      )
      for (const change of publication.changes) {
        if (change.type !== 'task' || !reportable(change.value)) continue
        recovery = recovery
          .then(() =>
            detect(
              change.value,
              inputs.filter((input) => input.conversationId === change.value.conversationId),
            ),
          )
          .catch((error: unknown) => host.notice(`Watchdog recovery failed: ${String(error)}`))
      }
    })
    const stopStuck = host.modelGate.onStuck((stuck) => {
      recovery = recovery
        .then(() => leaveStuckProvider(stuck))
        .catch((error: unknown) => host.notice(`Watchdog recovery failed: ${String(error)}`))
    })
    const stopWake = wake.start()
    opened.defer(async () => {
      unsubscribe()
      stopStuck()
      stopWake()
      await recovery
    })
    const { scanned, rechecked } = await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      if (receipts.highWater === undefined) {
        receipts.highWater = 0
        let cursor: Cursor | undefined
        do {
          const page = await tx.scanTasks({}, 500, cursor)
          advanceWatermark(receipts, page.items)
          cursor = page.next
        } while (cursor)
        return { scanned: [], rechecked: [] }
      }
      const found: Generation[] = []
      let cursor: Cursor | undefined
      do {
        const page = await tx.scanTasks({ order: 'descending' }, 500, cursor)
        found.push(...page.items.filter((task) => task.id > receipts.highWater!))
        cursor = (page.items.at(-1)?.id ?? 0) > receipts.highWater ? page.next : undefined
      } while (cursor)
      const due: Generation[] = []
      for (const id of Object.keys(receipts.pending ?? {})) {
        const task = await tx.task(parseTaskId(Number(id)))
        if (task !== undefined && reportable(task)) due.push(task)
      }
      return { scanned: found.toReversed(), rechecked: due }
    }, context)
    for (const task of [...scanned, ...rechecked]) await detect(task)
    await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      advanceWatermark(receipts, scanned)
      const pending = receipts.pending
      if (!pending) return
      for (const id of Object.keys(pending)) {
        const task = await tx.task(parseTaskId(Number(id)))
        if (task === undefined || (task.state.status === 'terminal' && !reportable(task)))
          delete pending[id]
      }
    }, context)
  })
  return defineExtension({
    name: 'watchdog',
    tasks: [Watchdog, EndRepeatingRun],
    hooks: [
      hook(GenerationTask, {
        async afterResponse(message, api, ctx) {
          if (!isRefusal(message)) return
          const once = `watchdog.left-out:${message.timestamp}`
          if (await api.memo<boolean>(once, ctx)) return
          const id = api.conversationId
          const { entries } = await (await host.harness().conversation(id, ctx))!.context(ctx)
          const edits = leaveOutSinceLastAnswer(entries)
          if (edits.length)
            await host.harness().commit(async (tx) => {
              await tx.appendEntry(id, {
                kind: LeftOutEntry.kind,
                data: { entries: edits.map((edit) => edit.target) },
                edits,
              })
            }, ctx)
          await api.memo(once, true, ctx)
        },
        async afterTools(_assistant, _results, api, ctx) {
          const failure = await host
            .harness()
            .commit((tx) => repeatedFailure(tx, api.conversationId), ctx)
          if (!failure) return undefined
          return {
            tasks: [
              hookTask(EndRepeatingRun, {
                generation: api.taskId,
                tool: failure.tool,
                error: describeRepeat(failure),
              }),
            ],
          }
        },
      }),
    ],
  })
}
