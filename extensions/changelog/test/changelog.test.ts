import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { temp } from '../../../test/helpers.ts'
import {
  ENTRIES,
  FOLDER,
  PLACES,
  idOf,
  namesLanding,
  parseEntries,
  problemsOf,
  readEntries,
} from '../entries.ts'
import type { Entry } from '../entries.ts'
import { actions, selfContained } from '../server.ts'

const root = resolve(import.meta.dirname, '../../..')
const entry = (name: string): Entry => ({
  date: '2026-12-28',
  by: 'fork',
  about: 'screen',
  at: ['inbox'],
  name,
  text: 'it works.',
  checked: true,
})

async function setup() {
  const [ultimateRoot, userHome] = [await temp(), await temp()]
  await mkdir(join(ultimateRoot, FOLDER), { recursive: true })
  const write = (entries: Entry[]) =>
    writeFile(
      join(ultimateRoot, ENTRIES),
      entries.map((each) => `${JSON.stringify(each)}\n`).join(''),
    )
  const host = { ultimateRoot, userHome } as Parameters<typeof actions.unread>[1]['host']
  const unread = async () => (await actions.unread(null, { host })).ids
  const see = (ids: string[], source: string) => actions.seen({ ids }, { host, by: { source } })
  return { write, unread, see }
}

it('keeps every published entry valid, and its places on the map', async () => {
  const entries = await readEntries(root)
  expect(entries.flatMap(problemsOf)).toEqual([])
  expect(new Set(entries.map(idOf)).size).toBe(entries.length)
  const script = await readFile(join(root, FOLDER, 'changelog.js'), 'utf8')
  for (const place of PLACES) expect(script).toMatch(new RegExp(`^  ${place}: \\[`, 'm'))
})

it('starts at zero, counts a new entry, and lets only a person clear it', async () => {
  const { write, unread, see } = await setup()
  await write([entry('Old')])
  expect(await unread()).toEqual([])
  await write([entry('Old'), entry('Fresh')])
  const ids = await unread()
  expect(ids).toEqual([idOf(entry('Fresh'))])
  expect(await see(ids, 'agent')).toEqual({ seen: 0 })
  expect(await unread()).toEqual(ids)
  expect(await see(ids, 'person')).toEqual({ seen: 1 })
  expect(await unread()).toEqual([])
})

it('names the line of a broken entry instead of showing an empty changelog', () => {
  const text = `${JSON.stringify(entry('Old'))}\noops\n`
  expect(() => parseEntries(text)).toThrow(/entries\.txt line 2 is not one JSON object/)
})

it('counts a landing as covered when a later entry names its abbreviated commit', () => {
  const sha = '4a905409a0000000000000000000000000000000'
  expect(namesLanding([entry('Old'), { ...entry('Late'), commit: '4a905409a' }], sha)).toBe(true)
  expect(namesLanding([entry('Old'), { ...entry('Other'), commit: '3ca100ba9' }], sha)).toBe(false)
})

it('embeds entries so that their text cannot end the script or load anything', async () => {
  const text = '</script><script>alert(1)</script> $& $`'
  const html = await selfContained(join(root, FOLDER), { entries: [{ text }] }, ['card.png'])
  expect(html).not.toContain('<script>alert(1)')
  expect(html).not.toMatch(/<link|<script src/)
  expect(html).toContain("default-src 'none'")
  const json = /globalThis\.CHANGELOG = (.*?)<\/script>/s.exec(html)![1]
  const data = JSON.parse(json) as { entries: { text: string }[]; images: Record<string, string> }
  expect(data.entries[0].text).toBe(text)
  expect(data.images['card.png']).toMatch(/^data:image\/png;base64,/)
})
