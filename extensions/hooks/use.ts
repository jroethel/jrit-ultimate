import type { ExtensionHost } from '../../server/extensions.ts'

const ENTRIES_PER_READ = 4000
const TIMES = `coalesce(json_extract(record, '$.model[0].timestamp'), json_extract(record, '$.data.at')) AS at`

type Newest = { through: number; ids: Map<string, number>; reading?: Promise<void> }
const time = (at: unknown) => {
  const ms = typeof at === 'string' ? Date.parse(at) : at
  return typeof ms === 'number' && Number.isFinite(ms) ? ms : null
}

export function entryTimes(host: Pick<ExtensionHost, 'sql' | 'resource'>) {
  const newest = host.resource('hooks.newest-entries', (): Newest => ({
    through: 0,
    ids: new Map(),
  }))
  const readNew = async () => {
    const [[top]] = await host.sql([['SELECT max(id) AS id FROM entries', []]])
    const last = Number(top?.id ?? 0)
    while (newest.through < last) {
      const upTo = Math.min(newest.through + ENTRIES_PER_READ, last)
      const [rows] = await host.sql([
        [
          `SELECT substr(record, 10, instr(substr(record, 10), '"') - 1) AS kind, max(id) AS id FROM entries
           WHERE id > ? AND id <= ? AND substr(record, 1, 9) = '{"kind":"' GROUP BY kind`,
          [newest.through, upTo],
        ],
      ])
      for (const row of rows) newest.ids.set(String(row.kind), Number(row.id))
      newest.through = upTo
    }
  }
  return {
    async last(kinds: readonly string[]) {
      newest.reading ??= readNew().finally(() => {
        newest.reading = undefined
      })
      await newest.reading
      const known = kinds.filter((kind) => newest.ids.has(kind))
      const rows = await host.sql(
        known.map((kind) => [`SELECT ${TIMES} FROM entries WHERE id = ?`, [newest.ids.get(kind)!]]),
      )
      return new Map(known.map((kind, index) => [kind, time(rows[index][0]?.at)]))
    },
    async lastIn(conversation: number, kind: string) {
      const [rows] = await host.sql([
        [
          `SELECT ${TIMES} FROM entries WHERE conversation_id = ? AND substr(record, 1, ?) = ? ORDER BY id DESC LIMIT 1`,
          [conversation, kind.length + 10, `{"kind":"${kind}"`],
        ],
      ])
      return time(rows[0]?.at)
    },
  }
}
