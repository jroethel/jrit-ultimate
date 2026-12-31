import { parseConversationId } from '../../lib/ids.shared.ts'
import type { ConversationId, Cursor, SubmissionId, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry'
import type { ProbeResult } from '../../server/model-gate.ts'
import { activeTasks } from '../../lib/active-tasks.ts'
import { onCommit } from '../../lib/commits.ts'
import { AgentDoc, defineDoc, LiveDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { rebuiltOnOpen, inProcess, settled } from '../../lib/errors.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import { rateLimited } from '../../lib/rate-limit.ts'
import { Standing } from '../subagents/api.ts'
import { PauseApi } from './api.ts'
import { formatDuration } from '../../lib/format.shared.ts'
import { autoPlayMinutes } from './autoplay.shared.ts'
import { AutoPlayAction, PauseAction, PauseDoc, PlayAction, StateAction } from './refs.ts'
import { holdsHost } from './scope.shared.ts'
import type {
  AutoPlayed,
  HeldNote,
  PauseDocState,
  PauseNote,
  PauseState,
  RateLimit,
} from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

const State = defineDoc<PauseDocState>({
  kind: PauseDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ paused: false }),
})
export const docs = [State]

type Host = Pick<
  ExtensionHost,
  | 'harness'
  | 'hold'
  | 'release'
  | 'resource'
  | 'onOpen'
  | 'implement'
  | 'conversations'
  | 'modelGate'
>

export const PROBE_AFTER_MS = 6 * 60_000
export const OUT_MS = 30 * 60_000

const sharedPauseFlag = (host: Pick<ExtensionHost, 'resource'>) =>
  host.resource('pause.flag', () => ({ paused: false }))

function applyHolds(host: Host, doc: PauseDocState) {
  sharedPauseFlag(host).paused = holdsHost(doc)
  if (holdsHost(doc)) host.hold('pause')
  for (const provider of doc.held ?? []) host.modelGate.hold(provider)
  for (const [provider, until] of Object.entries(doc.out ?? {}))
    host.modelGate.giveUp(provider, until)
}

const read = async (host: Host) =>
  (await host.harness().snapshot(State, ROOT_CONVERSATION_ID, context)) ?? { paused: false }

function serializePause<T>(
  host: Pick<ExtensionHost, 'resource'>,
  work: () => Promise<T>,
): Promise<T> {
  const queue = host.resource('pause.queue', () => ({
    chain: Promise.resolve() as Promise<unknown>,
  }))
  const next = queue.chain.then(work)
  queue.chain = settled(next)
  return next
}

async function state(host: Host): Promise<PauseState> {
  const doc = await read(host)
  return {
    paused: doc.paused,
    ...(doc.paused ? { scope: holdsHost(doc) ? ('host' as const) : ('providers' as const) } : {}),
    ...(doc.held?.length ? { held: doc.held } : {}),
    ...(doc.since === undefined ? {} : { since: doc.since }),
    ...(doc.limit === undefined ? {} : { limit: doc.limit }),
    ...(autoPlayMinutes(doc) === undefined ? {} : { autoPlay: autoPlayMinutes(doc) }),
    ...(autoPlayAt(doc) === undefined ? {} : { autoPlayAt: autoPlayAt(doc) }),
    running: holdsHost(doc) ? await activeTasks(host.harness(), host.conversations()) : [],
  }
}

async function recordRuns(tx: Tx, runs: NonNullable<PauseDocState['runs']>, provider?: string) {
  const statusesWithRetryBackoff = ['pending', 'running', 'waiting', 'sleeping'] as const
  for (const status of statusesWithRetryBackoff) {
    let cursor: Cursor | undefined
    do {
      const page = await tx.scanTasks({ kind: 'pi.generation', status }, 100, cursor)
      for (const task of page.items) {
        if (Object.hasOwn(runs, task.conversationId)) continue
        if (
          provider !== undefined &&
          (await tx.doc(AgentDoc, task.conversationId)).model?.provider !== provider
        )
          continue
        const run = (await tx.doc(LiveDoc, task.conversationId)).run
        if (run?.taskId === task.id)
          runs[task.conversationId] = { task: task.id, input: run.inputs[0] }
      }
      cursor = page.next
    } while (cursor)
  }
  return runs
}

async function holdAndRecordPause(host: Host, limit?: RateLimit) {
  const harness = host.harness()
  if (limit) host.modelGate.hold(limit.provider)
  else {
    host.hold('pause')
    sharedPauseFlag(host).paused = true
  }
  await harness.commit(async (tx) => {
    const doc = await tx.doc(State, ROOT_CONVERSATION_ID)
    const held = new Set(doc.paused ? (doc.held ?? []) : [])
    if (limit) held.add(limit.provider)
    if (doc.paused) {
      if (limit && !doc.limit) doc.limit = limit
      const userPressedPause = !limit
      if (userPressedPause) doc.manual = true
      const newlyHeld = limit && !doc.held?.includes(limit.provider)
      if (newlyHeld || userPressedPause)
        doc.runs = await recordRuns(tx, { ...doc.runs }, limit?.provider)
      if (held.size) doc.held = [...held]
      if (newlyHeld) doc.probeAt = { ...doc.probeAt, [limit.provider]: Date.now() + PROBE_AFTER_MS }
      return
    }
    Object.assign(doc, {
      paused: true,
      since: Date.now(),
      runs: await recordRuns(tx, {}, limit?.provider),
      ...(limit
        ? {
            limit,
            held: [...held],
            probeAt: { [limit.provider]: Date.now() + PROBE_AFTER_MS },
          }
        : { manual: true }),
    })
  }, context)
  rearm(host, await read(host))
}

async function pause(host: Host) {
  await holdAndRecordPause(host)
  return state(host)
}

const autoPlayAt = (doc: PauseDocState) =>
  doc.paused && doc.limit && !doc.manual && autoPlayMinutes(doc) && doc.since !== undefined
    ? doc.since + autoPlayMinutes(doc)! * 60_000
    : undefined

const outsideSchedulerTimer = (host: Pick<ExtensionHost, 'resource'>) =>
  host.resource('pause.autoplay', () => ({ cancel: undefined as Cancel | undefined }))

function rearmAutoPlay(host: Host, doc: PauseDocState) {
  const slot = outsideSchedulerTimer(host)
  slot.cancel?.()
  slot.cancel = undefined
  const at = autoPlayAt(doc)
  if (at === undefined) return
  slot.cancel = deadline(
    Math.max(0, at - Date.now()),
    () => {
      rebuiltOnOpen(
        'open re-arms auto-play from the persisted pause deadline',
        autoPlay(host).catch((error: unknown) => {
          console.error('pause: playing by itself failed:', error)
        }),
      )
    },
    { unref: true },
  )
}

const mayProbe = (doc: PauseDocState) =>
  doc.paused && !doc.manual && autoPlayMinutes(doc) !== undefined

const probeTimer = (host: Pick<ExtensionHost, 'resource'>) =>
  host.resource('pause.probe', () => ({
    cancel: undefined as Cancel | undefined,
    running: new Set<string>(),
  }))

const untested = (host: Host, doc: PauseDocState) =>
  mayProbe(doc)
    ? Object.entries(doc.probeAt ?? {}).filter(
        ([provider]) => !probeTimer(host).running.has(provider),
      )
    : []

function rearm(host: Host, doc: PauseDocState) {
  rearmAutoPlay(host, doc)
  const slot = probeTimer(host)
  slot.cancel?.()
  slot.cancel = undefined
  const due = untested(host, doc).map(([, at]) => at)
  if (!due.length) return
  slot.cancel = deadline(
    Math.max(0, Math.min(...due) - Date.now()),
    () => {
      rebuiltOnOpen(
        'open re-arms the test request from the persisted probeAt',
        probeHeld(host).catch((error: unknown) => {
          console.error('pause: testing a held provider failed:', error)
        }),
      )
    },
    { unref: true },
  )
}

export async function probeHeld(host: Host, now = Date.now) {
  const due = untested(host, await read(host)).filter(([, at]) => at <= now())
  await Promise.all(due.map(([provider]) => probe(host, provider, now)))
}

async function probe(host: Host, provider: string, now: () => number) {
  const { running } = probeTimer(host)
  running.add(provider)
  try {
    let result: ProbeResult
    do result = await host.modelGate.probe(provider)
    while (typeof result === 'object' && result.stopReason === 'aborted')
    if (result === undefined) return
    const stillLimited = typeof result === 'object' && isRetryableAssistantError(result)
    await serializePause(host, () => settleProbe(host, provider, stillLimited, now()))
  } finally {
    running.delete(provider)
  }
  rearm(host, await read(host))
}

async function settleProbe(host: Host, provider: string, stillLimited: boolean, now: number) {
  const { held = [], ...before } = await read(host)
  if (!mayProbe(before) || !held.includes(provider)) return
  if (!stillLimited && held.length === 1) {
    await noteRunsThenRelease(host, true)
    return
  }
  await host.harness().commit(async (tx) => {
    const doc = await tx.doc(State, ROOT_CONVERSATION_ID)
    delete doc.probeAt?.[provider]
    if (stillLimited) doc.out = { ...doc.out, [provider]: now + OUT_MS }
    else doc.held = held.filter((other) => other !== provider)
  }, context)
  if (stillLimited) host.modelGate.giveUp(provider, now + OUT_MS)
  else host.modelGate.release(provider)
}

export async function autoPlay(host: Host, now = Date.now()) {
  return serializePause(host, async () => {
    const doc = await read(host)
    const at = autoPlayAt(doc)
    if (at === undefined || now < at) return false
    const data: AutoPlayed = { since: doc.since!, at: now, minutes: autoPlayMinutes(doc)! }
    const autoPlayOncePerPause = `pause.autoplay:${data.since}`
    const harness = host.harness()
    const ultimate = (await harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))?.ultimate
    if (ultimate !== undefined)
      await (
        await harness.conversation(ultimate, context)
      )?.submit(
        {
          type: 'write',
          requestId: autoPlayOncePerPause,
          entry: {
            kind: 'pause.autoplay',
            data,
            model: [
              {
                role: 'user',
                content: `Ultimate played by itself ${formatDuration(now - data.since)} after the rate limit paused it (Play by itself after ${data.minutes} min).`,
                timestamp: now,
              },
            ],
          },
        },
        context,
      )
    await noteRunsThenRelease(host, true)
    return true
  })
}

async function setAutoPlay(host: Host, minutes: unknown) {
  if (
    minutes !== null &&
    (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440)
  )
    throw new Error('minutes must be a whole number from 1 to 1440, or null to turn it off')
  await host.harness().commit(async (tx) => {
    const doc = await tx.doc(State, ROOT_CONVERSATION_ID)
    doc.autoPlay = minutes ?? false
  }, context)
  rearm(host, await read(host))
  return state(host)
}

async function holdRetryOrRelease(host: Host, limit: RateLimit) {
  try {
    await holdAndRecordPause(host, limit)
  } catch (error) {
    const doc = await read(host)
    if (!doc.held?.includes(limit.provider)) host.modelGate.release(limit.provider)
    throw error
  }
  await writePauseLimitOnce(host, await read(host))
  await writeHeldRunOnce(host, limit)
}

async function writeHeldRunOnce(host: Host, limit: RateLimit) {
  const harness = host.harness()
  const child = limit.conversationId
  const parent = await harness.commit(
    async (tx) => (await tx.conversation(child))?.owner?.conversationId,
    context,
  )
  const input = (await harness.snapshot(LiveDoc, child, context))?.run?.inputs[0]
  if (parent === undefined || input === undefined) return
  if (!(await harness.snapshot(LiveDoc, parent, context))?.run) return
  const data: HeldNote = {
    child,
    provider: limit.provider,
    model: limit.model,
    at: limit.at,
    scope: 'provider',
  }
  await (
    await harness.conversation(parent, context)
  )?.submit(
    {
      type: 'write',
      requestId: `pause.held:${child}:${input}`,
      entry: { kind: 'pause.held', data },
    },
    context,
  )
}

async function writePauseLimitOnce(host: Host, doc: PauseDocState) {
  const harness = host.harness()
  const ultimate = (await harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))?.ultimate
  if (!doc.paused || !doc.limit || ultimate === undefined) return
  await (
    await harness.conversation(ultimate, context)
  )?.submit(
    {
      type: 'write',
      requestId: `pause.limit:${doc.since}`,
      entry: { kind: 'pause.limit', data: doc.limit },
    },
    context,
  )
}

async function recordedRunOutcome(
  host: Host,
  id: ConversationId,
  recorded: { task: number; input?: number },
) {
  const harness = host.harness()
  const run = (await harness.snapshot(LiveDoc, id, context))?.run
  if (
    run &&
    (run.taskId === recorded.task ||
      (recorded.input !== undefined && run.inputs[0] === recorded.input))
  )
    return 'continued'
  if (recorded.input === undefined) return undefined
  const recordedInputOutcome = await (
    await harness.submission(recorded.input as SubmissionId, context)
  )?.status(context)
  return recordedInputOutcome?.status === 'done' ? 'finished' : undefined
}

async function noteRunsThenRelease(host: Host, auto = false) {
  const harness = host.harness()
  const doc = await read(host)
  if (doc.paused && doc.since !== undefined) {
    const until = Date.now()
    const span = `${formatDuration(until - doc.since)}${doc.limit ? ` (${doc.limit.provider} rate limited ${doc.limit.model})` : ''}`
    for (const [key, recorded] of Object.entries(doc.runs ?? {})) {
      const id = parseConversationId(Number(key))
      const how = await recordedRunOutcome(host, id, recorded)
      if (!how) continue
      const note: PauseNote = {
        since: doc.since,
        until,
        ...(how === 'finished' && { finished: true }),
        ...(auto && { auto: true }),
      }
      const content =
        how === 'finished'
          ? `Paused for ${span} after this run's last answer.`
          : `Paused for ${span}; the run continued after ${auto ? 'Ultimate played by itself' : 'Play'}.`
      const conversation = await harness.conversation(id, context)
      const noteOncePerPause = `pause.note:${note.since}`
      await conversation?.submit(
        {
          type: 'write',
          requestId: noteOncePerPause,
          entry: {
            kind: 'pause.note',
            data: note,
            model: [{ role: 'user', content, timestamp: note.until }],
          },
        },
        context,
      )
    }
  }
  await harness.commit(async (tx) => {
    const current = await tx.doc(State, ROOT_CONVERSATION_ID)
    current.paused = false
    delete current.since
    delete current.runs
    delete current.limit
    delete current.manual
    delete current.held
    delete current.probeAt
    delete current.out
  }, context)
  rearm(host, await read(host))
  sharedPauseFlag(host).paused = false
  host.release('pause')
  for (const provider of doc.held ?? []) host.modelGate.release(provider)
  return state(host)
}

export default function pauseExtension(host: Host) {
  host.implement(PauseApi, { paused: () => sharedPauseFlag(host).paused })
  host.onOpen(async (opened) => {
    opened.defer(() => {
      outsideSchedulerTimer(host).cancel?.()
      probeTimer(host).cancel?.()
    })
    await serializePause(host, async () => {
      const doc = await read(host)
      applyHolds(host, doc)
      if (!doc.paused) return
      rearm(host, doc)
      await writePauseLimitOnce(host, doc)
    })
    const unsubscribe = onCommit(host.harness(), (publication) => {
      const generationsSleepingBeforeRetry = new Set(
        publication.changes.flatMap((change) =>
          change.type === 'task' &&
          change.value.kind === 'pi.generation' &&
          change.value.state.status === 'sleeping'
            ? [change.value.conversationId]
            : [],
        ),
      )
      for (const change of publication.changes) {
        const message = change.type === 'entry' ? change.value.model?.[0] : undefined
        if (
          change.type !== 'entry' ||
          !generationsSleepingBeforeRetry.has(change.value.conversationId) ||
          message?.role !== 'assistant' ||
          message.stopReason !== 'error' ||
          !rateLimited(message.errorMessage ?? '')
        )
          continue
        const limit: RateLimit = {
          provider: message.provider,
          model: message.model,
          error: message.errorMessage!,
          at: message.timestamp,
          conversationId: change.value.conversationId,
          scope: 'provider',
        }
        host.modelGate.hold(limit.provider)
        inProcess(
          'the rate-limit hold controls generation retries in this process',
          serializePause(host, () => holdRetryOrRelease(host, limit)).catch((error: unknown) => {
            console.error('pause: pausing for a rate limit failed:', error)
          }),
        )
      }
    })
    opened.defer(unsubscribe)
  })
  return { name: 'pause' }
}

export const actions = {
  state: implementAction(StateAction, (_args, { host }) => state(host)),
  pause: implementAction(PauseAction, (_args, { host }) => serializePause(host, () => pause(host))),
  play: implementAction(PlayAction, (_args, { host }) =>
    serializePause(host, () => noteRunsThenRelease(host)),
  ),
  autoPlay: implementAction(AutoPlayAction, (args, { host }) =>
    serializePause(host, () => setAutoPlay(host, (args as { minutes?: unknown } | null)?.minutes)),
  ),
}
