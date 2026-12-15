import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { chainFrom } from '../chain.shared.ts'
import { columnsOf, dayWord } from '../items.web.ts'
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
    columnsOf(items, grouping, 0).map((column) => [
      column.label,
      column.items.map((item) => item.id),
    ])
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

it('puts the one-row-each column first and rows without an origin last on the message board', () => {
  const said = (id: number, entry: number, at: number): Item => ({
    ...row(id, 'landed'),
    origin: {
      quotes: [{ conversation: 1 as ConversationId, entry, excerpt: `message ${entry}`, at }],
    },
  })
  const items = [
    said(1, 10, 100),
    said(2, 20, 200),
    said(3, 20, 200),
    row(4, 'landed'),
    said(5, 30, 300),
  ]
  expect(
    columnsOf(items, 'message', 0).map((column) => [
      column.label,
      column.items.map((item) => item.id),
    ]),
  ).toEqual([
    ['One row each', [5, 1]],
    ['You said: message 20', [2, 3]],
    ['Origin not recorded', [4]],
  ])
})

it('groups the board by day, newest first, labelled like the list', () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime()
  const items = [
    { ...row(1, 'landed'), at: at(14, 9) },
    { ...row(2, 'landed'), at: at(14, 8) },
    { ...row(3, 'decision'), at: at(13, 23) },
    { ...row(4, 'landed'), at: at(10, 12) },
    { ...row(5, 'landed'), at: at(10, 1) },
  ]
  const columns = columnsOf(items, 'time', at(14, 12))
  expect(columns.map((column) => column.items.map((item) => item.id))).toEqual([
    [1, 2],
    [3],
    [4, 5],
  ])
  expect(columns.map((column) => column.label)).toEqual([
    'Today',
    'Yesterday',
    dayWord(at(10, 12), at(14, 12)),
  ])
  expect(columns[2].label).toMatch(/\b10\b/)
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
