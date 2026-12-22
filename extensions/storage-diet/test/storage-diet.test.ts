import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { createTestExtensionHost, removeTemp, temp } from '../../../test/helpers.ts'
import { prune } from '../server.ts'

const homes: string[] = []
const DAY = 864e5
const NOW = Date.UTC(2026, 0, 31)
const image = { type: 'image', data: 'A'.repeat(4096), mimeType: 'image/png' }
const text = { type: 'text', text: 'PNG: /home/screenshots/1.png' }
afterEach(async () => {
  for (const home of homes.splice(0)) await removeTemp(home)
})

async function project(settings: unknown = {}) {
  const home = await temp('ultimate-storage-diet-')
  homes.push(home)
  await mkdir(join(home, '.ultimate'), { recursive: true })
  await writeFile(join(home, '.ultimate/settings.json'), JSON.stringify(settings))
  const db = new DatabaseSync(':memory:')
  db.exec(
    'CREATE TABLE conversations (id INTEGER PRIMARY KEY, owner_conversation_id INTEGER); CREATE TABLE entries (id INTEGER PRIMARY KEY, conversation_id INTEGER, record TEXT)',
  )
  let next = 100
  const conversation = (id: number, owner?: number) =>
    db.prepare('INSERT INTO conversations VALUES (?, ?)').run(id, owner ?? null)
  const entry = (conversationId: number, kind: string, role: string, content: unknown[]) => {
    const id = next++
    const record = JSON.stringify({
      model: [{ role, content }],
      kind,
      id,
      conversationId,
    })
    db.prepare('INSERT INTO entries VALUES (?, ?, ?)').run(id, conversationId, record)
    return id
  }
  const stored = (id: number) =>
    JSON.parse(db.prepare('SELECT record FROM entries WHERE id = ?').get(id)!.record as string)
      .model[0].content
  const host = createTestExtensionHost({
    userHome: home,
    uiState: async () => ({ 'ext.conversations.concluded': [2, 4] }),
    eventLog: {
      recent: async () =>
        [
          { conversations: [4, 5], at: NOW - 30 * DAY },
          { conversations: [2, 3], at: NOW - 8 * DAY },
          { conversations: [4], at: NOW - DAY },
        ].map(({ conversations, at }) => ({
          at: new Date(at).toISOString(),
          data: { conversations, by: 'user' },
        })),
    },
    sql: async (statements: [string, SQLInputValue[]][]) =>
      statements.map(([query, params]) => db.prepare(query).all(...params)),
  })
  return { host, conversation, entry, stored }
}

it('replaces only tool-result images of long-concluded conversations and their children, and a dry run changes nothing', async () => {
  const { host, conversation, entry, stored } = await project()
  for (const id of [1, 2, 4, 5]) conversation(id)
  conversation(3, 2)
  const open = entry(1, 'pi.tool-result', 'toolResult', [image])
  const old = entry(2, 'pi.tool-result', 'toolResult', [image, text])
  const pasted = entry(2, 'pi.user', 'user', [image])
  const forwarded = entry(2, 'board.message', 'user', [image])
  const child = entry(3, 'pi.tool-result', 'toolResult', [image, image])
  const recent = entry(4, 'pi.tool-result', 'toolResult', [image])
  const reopened = entry(5, 'pi.tool-result', 'toolResult', [image])
  const expected = {
    days: 7,
    images: 3,
    bytes: 3 * 4096,
    conversations: [
      { id: 2, images: 1, bytes: 4096 },
      { id: 3, images: 2, bytes: 2 * 4096 },
    ],
  }

  expect(await prune(host, false, NOW)).toEqual({
    ...expected,
    applied: false,
  })
  expect(stored(old)).toEqual([image, text])

  expect(await prune(host, true, NOW)).toEqual({ ...expected, applied: true })
  const line = {
    type: 'text',
    text: '\n[image removed 2026-01-31: image/png, 3 KB]\n',
  }
  expect(stored(old)).toEqual([line, text])
  expect(stored(child)).toEqual([line, line])
  for (const kept of [open, pasted, forwarded, recent, reopened])
    expect(stored(kept)).toEqual([image])
  expect((await prune(host, true, NOW)).images).toBe(0)
})

it('takes the period from storageDiet.days and names the fix for an invalid one', async () => {
  const { host, conversation, entry } = await project({
    storageDiet: { days: 1 },
  })
  conversation(4)
  entry(4, 'pi.tool-result', 'toolResult', [image])
  expect((await prune(host, false, NOW)).conversations).toEqual([{ id: 4, images: 1, bytes: 4096 }])
  const invalid = await project({ storageDiet: { days: 'week' } })
  await expect(prune(invalid.host, false, NOW)).rejects.toThrow('expected { "days": <number ≥ 0> }')
})
