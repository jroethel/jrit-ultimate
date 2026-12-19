import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { filtered, filters, searched } from '../items.web.ts'
import type { Item } from '../refs.ts'

const row = (id: number, kind: Item['kind'], fields: Partial<Item>): Item => ({
  id,
  kind,
  title: `row ${id}`,
  links: [],
  notes: [],
  at: id,
  read: false,
  ...fields,
})

const items = [
  row(1, 'landed', { title: 'Lineage rail', gist: 'Board shows chains' }),
  row(2, 'decision', { text: 'We keep the **board** read-only', feature: 'done-board' }),
  row(3, 'landed', {
    origin: {
      quotes: [
        { conversation: 1 as ConversationId, entry: 7, excerpt: 'inbox needs a Search box' },
      ],
    },
  }),
  row(4, 'assessment', { feature: 'quota' }),
]
const ids = (rows: readonly Item[]) => rows.map((item) => item.id)

it('matches title, gist, text, feature and what he said, ignoring case, every word in any order', () => {
  expect(ids(searched(items, 'LINEAGE'))).toEqual([1])
  expect(ids(searched(items, 'chains'))).toEqual([1])
  expect(ids(searched(items, 'read-only'))).toEqual([2])
  expect(ids(searched(items, 'quota'))).toEqual([4])
  expect(ids(searched(items, 'search INBOX'))).toEqual([3])
  expect(ids(searched(items, 'board'))).toEqual([1, 2])
  expect(ids(searched(items, 'board rail'))).toEqual([1])
  expect(ids(searched(items, 'rail  board '))).toEqual([1])
  expect(ids(searched(items, 'board missing'))).toEqual([])
  expect(searched(items, '   ')).toBe(items)
})

it('applies with the type filter, and the type counts only count what the search shows', () => {
  const matching = searched(items, 'board')
  expect(ids(filtered(matching, 'landed'))).toEqual([1])
  expect(ids(filtered(matching, 'assessment'))).toEqual([])
  expect(
    Object.fromEntries(filters.map((value) => [value, filtered(matching, value).length])),
  ).toEqual({
    all: 2,
    landed: 1,
    assessment: 0,
    artefact: 0,
    decision: 1,
    settings: 0,
    closed: 0,
    moved: 0,
  })
})
