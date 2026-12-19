import type { ConversationRecord, Cursor, EntryRecord, Page } from '@earendil-works/pi-durable'
import type { EntryQuery } from '@earendil-works/pi-durable'
import { offsetEntryId } from '../../lib/ids.shared.ts'

type Scan = (
  query: EntryQuery,
  limit: number,
  cursor?: Cursor,
) => Promise<Page<EntryRecord, Cursor>>

const ownRange = (record: ConversationRecord): EntryQuery => ({
  conversationId: record.id,
  order: 'ascending',
  ...(record.parent && { minEntryId: offsetEntryId(record.parent.at, 1) }),
})

const messages = (entry: EntryRecord) => entry.model ?? []

async function* ownEntries(scan: Scan, record: ConversationRecord, size = 100) {
  let cursor: Cursor | undefined
  do {
    const page = await scan(ownRange(record), size, cursor)
    yield* page.items
    cursor = page.next
  } while (cursor)
}

export async function startedAt(scan: Scan, record: ConversationRecord) {
  for await (const entry of ownEntries(scan, record, 5))
    for (const message of messages(entry)) return new Date(message.timestamp).toISOString()
  return undefined
}

export async function usageOf(scan: Scan, record: ConversationRecord) {
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  const models = new Map<string, { provider: string; model: string; turns: number }>()
  const intervals: [number, number][] = []
  let cost = 0
  for await (const entry of ownEntries(scan, record))
    for (const message of messages(entry)) {
      const duration = 'durationMs' in message ? (message.durationMs ?? 0) : 0
      if (message.role === 'toolResult')
        intervals.push([message.timestamp - duration, message.timestamp])
      else intervals.push([message.timestamp, message.timestamp + duration])
      if (message.role !== 'assistant') continue
      const { usage } = message
      cost += usage.cost.total
      tokens.input += usage.input
      tokens.output += usage.output
      tokens.cacheRead += usage.cacheRead
      tokens.cacheWrite += usage.cacheWrite
      tokens.total += usage.totalTokens
      const key = `${message.provider}/${message.model}`
      const seen = models.get(key) ?? { provider: message.provider, model: message.model, turns: 0 }
      seen.turns++
      models.set(key, seen)
    }
  intervals.sort((a, b) => a[0] - b[0])
  let working = 0
  let reached = -Infinity
  for (const [start, end] of intervals) {
    working += Math.max(0, end - Math.max(start, reached))
    reached = Math.max(reached, end)
  }
  const first = intervals[0]?.[0]
  const last = intervals.length ? reached : undefined
  return {
    conversation: record.id,
    cost: Number(cost.toFixed(4)),
    tokens,
    models: [...models.values()],
    ...(first !== undefined && { firstAt: new Date(first).toISOString() }),
    ...(last !== undefined && { lastAt: new Date(last).toISOString() }),
    workingSeconds: Math.round(working / 1000),
  }
}
