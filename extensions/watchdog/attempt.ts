import type { ConversationId, Cursor, EntryId, EntryRecord, Tx } from '@earendil-works/pi-durable'
import { onlyReads } from './read-only.ts'

const isAttempt = (entry: EntryRecord) =>
  !!entry.model?.some((message) => message.role === 'assistant' || message.role === 'toolResult')

export async function attemptSince(
  tx: Tx,
  id: ConversationId,
  start: EntryId,
  provider: string | undefined,
) {
  const hidden: EntryId[] = []
  let onlyRead = true
  let failing: { from: number; to: number } | undefined
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanEntries(
      { conversationId: id, minEntryId: start, order: 'ascending' },
      200,
      cursor,
    )
    for (const entry of page.items) {
      if (isAttempt(entry)) hidden.push(entry.id)
      for (const message of entry.model ?? []) {
        if (message.role !== 'assistant') continue
        if (message.stopReason === 'aborted') continue
        if (message.stopReason === 'error') {
          failing =
            message.provider === provider
              ? { from: failing?.from ?? message.timestamp, to: message.timestamp }
              : undefined
          continue
        }
        failing = undefined
        onlyRead &&= onlyReads(message)
      }
    }
    cursor = page.next
  } while (cursor)
  return { hidden, onlyRead, failing }
}
