import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { temp } from '../../../test/helpers.ts'
import { parts } from '../parts.shared.ts'
import { actions } from '../server.ts'

const root = join(import.meta.dirname, '../../..')
const named = parts.filter((part) => part.file)
const files = [
  'extensions/automations/entry.solid.tsx',
  'extensions/conversations/ui.solid.tsx',
  'extensions/done/artifacts.solid.tsx',
  'extensions/done/board.solid.tsx',
  'extensions/done/lineage.solid.tsx',
  'extensions/done/list.solid.tsx',
  'extensions/done/reading.solid.tsx',
  'extensions/inbox/list.solid.tsx',
  'extensions/inbox/reading.solid.tsx',
  'extensions/lineage/rows.solid.tsx',
  'extensions/messages/bubble.solid.tsx',
  'extensions/messages/message-input.solid.tsx',
  'extensions/open-board/surface.solid.tsx',
  'extensions/projects/rail.solid.tsx',
  'extensions/sidebar/rows.solid.tsx',
  'extensions/sidebar/section.solid.tsx',
  'extensions/workspaces/landing.solid.tsx',
  'web/src/app/card.solid.tsx',
  'web/src/app/composer.solid.tsx',
  'web/src/app/empty-state.solid.tsx',
  'web/src/app/header.solid.tsx',
  'web/src/app/palette.solid.tsx',
  'web/src/app/prompt-box.solid.tsx',
  'web/src/app/shell.solid.tsx',
  'web/src/app/titlebar.solid.tsx',
  'web/src/app/transcript-folds.solid.tsx',
  'web/src/app/transcript.solid.tsx',
  'web/src/components/ai/message.solid.tsx',
  'web/src/components/ai/tool.solid.tsx',
  'web/src/components/file-chip.solid.tsx',
  'web/src/components/markdown/markdown.solid.tsx',
  'web/src/index.css',
]

const tokens = (id: string) =>
  /^[a-z][\w-]*$/.test(id)
    ? [`"${id}"`]
    : [...id.matchAll(/\.([a-z][\w-]+)|\[([\w-]+)(?:="([^"]+)")?\]|([a-z]+)$/g)].flatMap(
        ([, ...found]) => found.filter(Boolean),
      )
const missing = (source: string, id: string) =>
  tokens(id).filter((token) => !source.includes(token))

it('notices a label its file no longer has, as turn-header was', async () => {
  const header = await readFile(join(root, 'web/src/app/header.solid.tsx'), 'utf8')
  expect(missing(header, 'conversation-header')).toEqual([])
  expect(missing(header, 'turn-header')).toEqual(['"turn-header"'])
})

it('finds every id in the file the dictionary names', async () => {
  for (const { key, id, file } of named)
    expect({ key, missing: missing(await readFile(join(root, file!), 'utf8'), id!) }).toEqual({
      key,
      missing: [],
    })
})

it('names every file the ids live in, so a change to one selects this test', () => {
  expect(new Set(named.map((part) => part.file))).toEqual(new Set(files))
})

it('gives every part its own key and name, and every edge the parts it belongs to', () => {
  const keys = parts.map((part) => part.key)
  expect(new Set(keys).size).toBe(keys.length)
  expect(new Set(parts.map((part) => part.name.toLowerCase())).size).toBe(keys.length)
  expect(parts.flatMap((part) => part.of ?? []).filter((key) => !keys.includes(key))).toEqual([])
})

async function home(settings: object) {
  const userHome = await temp()
  const path = join(userHome, '.ultimate/settings.json')
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(path, JSON.stringify(settings))
  const uiChanged = vi.fn<(tx: object, change: object) => void>()
  const harness = () => ({ commit: (write: (tx: object) => unknown) => write({}) })
  return {
    ctx: { host: { userHome, harness }, uiChanged } as never,
    uiChanged,
    stored: async () => JSON.parse(await readFile(path, 'utf8')),
  }
}

it('keeps his names in user settings, records the change, and drops one set back to ours', async () => {
  const { ctx, stored, uiChanged } = await home({ theme: 'dark', parts: { 'gone-part': 'Old' } })
  expect(await actions.rename({ key: 'side-border', name: '  Left   stripe ' }, ctx)).toEqual({
    'gone-part': 'Old',
    'side-border': 'Left stripe',
  })
  expect(await stored()).toEqual({
    theme: 'dark',
    parts: { 'gone-part': 'Old', 'side-border': 'Left stripe' },
  })
  expect(uiChanged).toHaveBeenCalledExactlyOnceWith(
    {},
    { key: 'parts.side-border', value: 'Left stripe', previous: 'Side border' },
  )
  await actions.rename({ key: 'side-border', name: '' }, ctx)
  expect(await actions.names(null, ctx)).toEqual({ 'gone-part': 'Old' })
})

it('refuses to go back to our name once he gave it to another part', async () => {
  const { ctx, stored } = await home({ parts: { card: 'Box', quote: 'Card' } })
  await expect(actions.rename({ key: 'card', name: '' }, ctx)).rejects.toThrow('already')
  expect(await stored()).toEqual({ parts: { card: 'Box', quote: 'Card' } })
})

it('refuses a name another part has, an unknown part and unreadable names, writing nothing', async () => {
  const { ctx, stored, uiChanged } = await home({ parts: { card: 'Box' } })
  await expect(actions.rename({ key: 'quote', name: 'box' }, ctx)).rejects.toThrow('already')
  await expect(actions.rename({ key: 'nope', name: 'x' }, ctx)).rejects.toThrow('key must be')
  expect(await stored()).toEqual({ parts: { card: 'Box' } })
  const broken = await home({ parts: 'Box' })
  await expect(actions.rename({ key: 'card', name: 'x' }, broken.ctx)).rejects.toThrow('object')
  expect(await broken.stored()).toEqual({ parts: 'Box' })
  expect(uiChanged).not.toHaveBeenCalled()
})
