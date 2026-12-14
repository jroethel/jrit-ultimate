import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { chainFrom } from '../chain.shared.ts'
import { columnsOf } from '../items.web.ts'
import type { Item } from '../refs.ts'

const row = (id: number, kind: Item['kind'], feature?: string, read = false): Item => ({
  id,
  kind,
  title: `row ${id}`,
  links: [],
  notes: [],
  at: id,
  read,
  ...(feature && { feature }),
})

it('groups the board by type, by feature with one-offs and no feature last, or by read', () => {
  const items = [
    row(1, 'landed', 'quota'),
    row(2, 'decision', 'quota', true),
    row(3, 'landed', 'audit'),
    row(4, 'settings'),
  ]
  const shape = (grouping: 'kind' | 'feature' | 'read') =>
    columnsOf(items, grouping).map((column) => [column.label, column.items.map((item) => item.id)])
  expect(shape('kind')).toEqual([
    ['Landed', [1, 3]],
    ['Decisions', [2]],
    ['Settings & memory', [4]],
  ])
  expect(shape('feature')).toEqual([
    ['quota', [1, 2]],
    ['One-offs', [3]],
    ['No feature', [4]],
  ])
  expect(shape('read')).toEqual([
    ['Unread', [1, 3, 4]],
    ['Read', [2]],
  ])
})

it('derives a branch chain with its helpers, but lists no helpers under a root', () => {
  const id = (n: number) => n as ConversationId
  const known = [
    { id: id(1), title: '@ultimate' },
    { id: id(2), up: id(1), label: 'coordinator', title: 'Build it' },
    { id: id(3), up: id(2), owned: true, label: 'reviewer', title: 'Review it' },
    { id: id(4), up: id(1), owned: true, label: 'scout', title: 'Unrelated scout' },
  ]
  expect(chainFrom(id(2), known)).toEqual([
    { conversation: 1, role: '@ultimate' },
    { conversation: 2, role: 'coordinator', title: 'Build it' },
    { conversation: 3, role: 'reviewer', title: 'Review it', nested: true },
  ])
  expect(chainFrom(id(1), known)).toEqual([{ conversation: 1, role: '@ultimate' }])
  expect(chainFrom(id(9), known)).toEqual([])
})
