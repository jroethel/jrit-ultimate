import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { FallbackEntry, ReasonEntry } from './entries.shared.ts'

export interface Switch {
  model?: {
    from: string
    to: string
    fromRef: string
    toRef: string
    by: 'fallback' | 'pick'
    reason?: string
    onRetry: boolean
  }
  thinking?: { from: string; to: string }
}

const responseOf = (entry: EntryRecord): AssistantMessage | undefined => {
  const message = entry.model?.[0]
  return entry.kind === 'pi.assistant' && message?.role === 'assistant' ? message : undefined
}

function levels(before: AssistantMessage, after: AssistantMessage) {
  if (before.thinkingLevel && after.thinkingLevel)
    return { from: before.thinkingLevel, to: after.thinkingLevel }
  if (before.providerThinkingLevel && after.providerThinkingLevel)
    return { from: before.providerThinkingLevel, to: after.providerThinkingLevel }
  return undefined
}

export function switchAt(entries: readonly EntryRecord[], entry: EntryRecord): Switch | undefined {
  const response = responseOf(entry)
  if (!response) return undefined
  const leveled = !!(response.thinkingLevel || response.providerThinkingLevel)
  let previous: AssistantMessage | undefined
  let thinking: Switch['thinking']
  let fellBack = false
  let reason: string | undefined
  for (let index = entries.indexOf(entry) - 1; index >= 0; index--) {
    const each = entries[index]
    const message = responseOf(each)
    if (!previous && FallbackEntry.is(each) && each.data.to) fellBack = true
    if (!previous && ReasonEntry.is(each)) reason ??= each.data.reason
    if (!message) continue
    previous ??= message
    thinking = levels(message, response)
    if (thinking || !leveled) break
  }
  if (!previous) return undefined
  const change: Switch = {}
  if (previous.provider !== response.provider || previous.model !== response.model) {
    const named = (message: AssistantMessage) =>
      previous?.provider === response.provider
        ? message.model
        : `${message.provider}/${message.model}`
    change.model = {
      from: named(previous),
      to: named(response),
      fromRef: `${previous.provider}/${previous.model}`,
      toRef: `${response.provider}/${response.model}`,
      by: fellBack ? 'fallback' : 'pick',
      ...(reason ? { reason } : {}),
      onRetry: previous.stopReason === 'error',
    }
  }
  if (thinking && thinking.from !== thinking.to) change.thinking = thinking
  return change.model || change.thinking ? change : undefined
}
