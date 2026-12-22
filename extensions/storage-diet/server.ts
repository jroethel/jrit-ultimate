import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Concluded } from '../conversations/api.ts'
import { PruneAction, type PruneReport } from './refs.ts'

type Host = Pick<ExtensionHost, 'eventLog' | 'sql' | 'uiState' | 'userHome'>
type Block = { type: string; data?: string; mimeType?: string; text?: string }
type Stored = {
  kind?: string
  model?: { role?: string; content?: Block[] | string }[]
}

export function days(setting: unknown): number {
  if (setting === undefined) return 7
  const value =
    setting !== null && typeof setting === 'object' && !Array.isArray(setting)
      ? ((setting as { days?: unknown }).days ?? 7)
      : undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new Error(
      `Invalid storageDiet ${JSON.stringify(setting)} in ~/.ultimate/settings.json: expected { "days": <number ≥ 0> }, such as { "days": 7 }`,
    )
  return value
}

export function withoutToolImages(record: string, date: string) {
  const entry = JSON.parse(record) as Stored
  let images = 0
  let bytes = 0
  if (entry.kind !== 'pi.tool-result') return { images, bytes, record }
  for (const message of entry.model ?? []) {
    if (message.role !== 'toolResult' || !Array.isArray(message.content)) continue
    message.content = message.content.map((block) => {
      if (block.type !== 'image' || typeof block.data !== 'string') return block
      images++
      bytes += block.data.length
      return {
        type: 'text',
        text: `\n[image removed ${date}: ${block.mimeType ?? 'image'}, ${Math.round((block.data.length * 3) / 4 / 1024)} KB]\n`,
      }
    })
  }
  return { images, bytes, record: images ? JSON.stringify(entry) : record }
}

export async function prune(host: Host, apply: boolean, now = Date.now()): Promise<PruneReport> {
  const period = days((await readSettings(userSettingsPath(host.userHome))).storageDiet)
  const ui = await host.uiState(BACKGROUND_CONTEXT)
  const concluded = ui['ext.conversations.concluded']
  const events = await host.eventLog.recent({
    events: [Concluded],
    order: 'ascending',
    limit: Infinity,
  })
  const lastConcludedAt = new Map<number, number>(
    events.flatMap(({ at, data }) =>
      data.conversations.map((id): [number, number] => [id, Date.parse(at)]),
    ),
  )
  const old = new Set(
    (Array.isArray(concluded) ? concluded : []).filter((id): id is number => {
      const concludedAt = typeof id === 'number' ? lastConcludedAt.get(id) : undefined
      return concludedAt !== undefined && now - concludedAt >= period * 864e5
    }),
  )
  const [conversations] = await host.sql([
    ['SELECT id, owner_conversation_id AS owner FROM conversations', []],
  ])
  const owners = new Map(conversations.map((row) => [row.id as number, row.owner as number | null]))
  const inOldTree = (id: number) => {
    for (let here: number | null | undefined = id; here != null; here = owners.get(here))
      if (old.has(here)) return true
    return false
  }
  const date = new Date(now).toISOString().slice(0, 10)
  const report: PruneReport = {
    days: period,
    applied: apply,
    images: 0,
    bytes: 0,
    conversations: [],
  }
  for (const id of owners.keys()) {
    if (!inOldTree(id)) continue
    const [ids] = await host.sql([
      [`SELECT id FROM entries WHERE conversation_id = ? AND record LIKE '%"type":"image"%'`, [id]],
    ])
    const found = { id, images: 0, bytes: 0 }
    for (const { id: entry } of ids) {
      const [rows] = await host.sql([['SELECT record FROM entries WHERE id = ?', [entry]]])
      const pruned = withoutToolImages(rows[0].record as string, date)
      if (!pruned.images) continue
      found.images += pruned.images
      found.bytes += pruned.bytes
      if (apply)
        await host.sql([['UPDATE entries SET record = ? WHERE id = ?', [pruned.record, entry]]])
    }
    if (!found.images) continue
    report.conversations.push(found)
    report.images += found.images
    report.bytes += found.bytes
  }
  return report
}

export default function storageDiet() {
  return { name: 'storage-diet' }
}

export const actions = {
  prune: implementAction(PruneAction, (args, { host }) => {
    const apply =
      args !== null && typeof args === 'object' && !Array.isArray(args) && args.apply === true
    return prune(host, apply)
  }),
}
