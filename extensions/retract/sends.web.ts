import type { ConversationId } from '@earendil-works/pi-durable'
import { api, errorMessage, focusComposer, notify } from '@/sdk/solid'
import type { ComposerSent } from '@/sdk/solid'
import { deadline } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import { RetractAction } from '../lineage/refs.ts'

export type Pending = {
  send: ComposerSent
  phase: 'sending' | 'sent' | 'retracting'
  startedAt: number
  endsAt: number
  submission?: number
}

const pending = new Map<ConversationId, Pending>()
const timers = new Map<ConversationId, Cancel>()
const listeners = new Set<() => void>()

function set(conversation: ConversationId, next: Pending | undefined) {
  timers.get(conversation)?.()
  timers.delete(conversation)
  if (next) pending.set(conversation, next)
  else pending.delete(conversation)
  for (const listener of listeners) listener()
}

const expireAt = (conversation: ConversationId, send: ComposerSent, endsAt: number) =>
  timers.set(
    conversation,
    deadline(endsAt - Date.now(), () => {
      if (pending.get(conversation)?.send === send) set(conversation, undefined)
    }),
  )

export function track(send: ComposerSent, delayMs: number, windowMs: number) {
  const { conversation } = send
  const now = Date.now()
  set(conversation, {
    send,
    phase: 'sending',
    startedAt: now,
    endsAt: now + delayMs,
  })
  void send.submission.then((submission) => {
    const latest = pending.get(conversation)
    if (latest?.send !== send || latest.phase === 'retracting') return
    if (submission === undefined || windowMs === 0) return set(conversation, undefined)
    const startedAt = Date.now()
    const endsAt = startedAt + windowMs
    set(conversation, { send, phase: 'sent', startedAt, endsAt, submission })
    expireAt(conversation, send, endsAt)
  })
}

export const pendingOf = (conversation: ConversationId | undefined) =>
  conversation === undefined ? undefined : pending.get(conversation)

export const retractable = (conversation: ConversationId | undefined) => {
  const phase = pendingOf(conversation)?.phase
  return phase === 'sending' || phase === 'sent'
}

export function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export async function retract(conversation: ConversationId | undefined) {
  const current = pendingOf(conversation)
  if (!current || conversation === undefined || current.phase === 'retracting') return
  const { send } = current
  if (current.phase === 'sending' && send.cancel()) {
    set(conversation, undefined)
    send.restore()
    focusComposer()
    return
  }
  set(conversation, { ...current, phase: 'retracting' })
  try {
    const submission = current.submission ?? (await send.submission)
    if (submission === undefined) return
    await api.action(RetractAction, { conversation, submission })
    send.restore()
    focusComposer()
  } catch (failure) {
    notify({ level: 'error', message: `Not retracted: ${errorMessage(failure)}` })
  } finally {
    if (pendingOf(conversation)?.send === send) set(conversation, undefined)
  }
}
