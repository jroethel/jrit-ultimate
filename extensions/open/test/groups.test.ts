import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { groupsOf } from '../groups.web.ts'
import type { Facts } from '../groups.web.ts'
import type { Message } from '../../messages/refs.ts'

const id = (n: number) => n as ConversationId
const branch = (n: number, title: string, inputAt = 100) => ({
  id: id(n),
  title,
  label: 'coordinator',
  branchOf: { conversationId: id(1) },
  inputAt,
})
const message = (n: number, fields: Partial<Message>): Message => ({
  id: n,
  from: id(1),
  to: 'user',
  text: `message ${n}`,
  at: n,
  reply: false,
  state: 'delivered',
  ...fields,
})
const facts = (fields: Partial<Facts>): Facts => ({
  conversations: [],
  hidden: new Set(),
  overview: {},
  underway: () => undefined,
  parked: new Set(),
  messages: [],
  waiting: [],
  queue: [],
  landed: [],
  timers: [],
  ...fields,
})
const shape = (input: Facts) =>
  Object.fromEntries(
    groupsOf(input, 1_000_000).map((group) => [
      group.id,
      group.rows.map((row) => [row.key, row.state?.text, row.state?.guess ? 'guess' : 'exact']),
    ]),
  )

it('groups branches by who they wait on: a card beats work, a guess only for idle ones', () => {
  const card = message(7, { from: id(10), reply: true, text: '**Pick a name**\nmore' })
  const result = shape(
    facts({
      conversations: [
        branch(10, 'asks'),
        branch(11, 'works'),
        branch(12, 'queued'),
        branch(13, 'idle'),
        branch(14, 'landed', 100),
        branch(15, 'concluded'),
        { id: id(20), title: 'helper', parentConversationId: id(11), ownerTaskId: 3 },
      ],
      hidden: new Set([15]),
      underway: (n) => (n === 11 || n === 20 || n === 10 ? 'self' : undefined),
      messages: [card, message(8, { from: id(13), to: id(1) })],
      waiting: [{ key: 'message:7', at: 7, message: card }],
      queue: [{ conversationId: id(12) }],
      landed: [{ conversationId: id(14), outcome: 'landed', at: 200 }],
    }),
  )
  expect(result).toEqual({
    you: [['branch:10', 'card 7 waits on you', 'exact']],
    working: [['branch:11', 'working', 'exact']],
    elsewhere: [
      ['branch:12', 'in the lander queue', 'exact'],
      ['branch:13', '#1 to weigh in', 'guess'],
    ],
    ultimate: [],
    parked: [],
  })
  const working = groupsOf(
    facts({
      conversations: [
        branch(11, 'works'),
        { id: id(20), title: 'helper', parentConversationId: id(11), ownerTaskId: 3 },
      ],
      underway: () => 'self',
    }),
    0,
  ).find((group) => group.id === 'working')!
  expect(working.rows[0].helpers).toEqual([{ id: 20, title: 'helper' }])
})

it('splits to-dos by owner and parks the ones marked parked, and waits on a silent project', () => {
  const todo = (n: number, owner: 'user' | 'ultimate', text: string) => ({
    key: `todo:${n}`,
    at: n,
    own: { id: n, kind: 'todo' as const, text, owner, at: n },
  })
  const result = shape(
    facts({
      waiting: [
        todo(1, 'user', 'install pandoc'),
        todo(2, 'ultimate', 'telemetry health'),
        todo(3, 'ultimate', 'Retract: PARKED 12-13 by the user'),
      ],
      messages: [
        message(30, {
          from: id(1),
          to: 'remote',
          remote: { project: 'deploy-kit', machine: 'm', key: 'a' },
        }),
        message(31, {
          from: id(1),
          to: 'remote',
          remote: { project: 'notes', machine: 'm', key: 'b' },
        }),
        message(32, {
          from: 'remote',
          to: id(1),
          remote: { project: 'notes', machine: 'm', key: 'c' },
        }),
      ],
    }),
  )
  expect(result).toEqual({
    you: [['todo:1', undefined, 'exact']],
    working: [],
    elsewhere: [['remote:deploy-kit', 'deploy-kit’s answer', 'guess']],
    ultimate: [['todo:2', undefined, 'exact']],
    parked: [['todo:3', 'parked', 'guess']],
  })
})

it('shows a timer once: not beside its branch row, and not for a concluded branch', () => {
  const card = message(9, { from: id(40), reply: true })
  const timer = (n: number) => ({ name: `timer ${n}`, nextAt: 2_000_000, subscribers: [n] })
  const result = shape(
    facts({
      conversations: [branch(40, 'asks'), branch(41, 'concluded'), branch(42, 'waits')],
      hidden: new Set([41]),
      messages: [card],
      waiting: [{ key: 'message:9', at: 9, message: card }],
      timers: [timer(40), timer(41), timer(42)],
    }),
  )
  expect(result.you).toEqual([['branch:40', 'card 9 waits on you', 'exact']])
  expect(result.elsewhere).toEqual([['branch:42', 'timer “timer 42”', 'exact']])
})
