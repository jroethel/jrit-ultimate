import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { goalsOf, landedOf, ownOf } from '../goals.web.ts'
import type { GoalCard } from '../goals.web.ts'
import { summaryOf } from '../server.ts'
import type { GoalSummary } from '../refs.ts'

const id = (n: number) => n as ConversationId
const goal = (n: number, fields: Partial<GoalSummary>): GoalSummary => ({
  id: n,
  text: `goal ${n}`,
  startedAt: n,
  criteria: [],
  tasks: [],
  decisions: 0,
  ...fields,
})

const facts = (concluded: number[] = []) => ({
  concluded: new Set(concluded),
  own: new Set([1]),
  landed: new Set<number>(),
})
const met = (at: number) => ({ at, by: 'agent', outcome: 'met' }) as const
const closed = (at: number) => ({ at, by: 'agent', outcome: 'concluded' }) as const
const keysIn = (card: GoalCard): string[] => [
  card.key,
  ...card.tasks.flatMap((task) => task.goals.flatMap(keysIn)),
]

it('lists an open goal with its criteria, and nests a branch goal its parent task links', () => {
  const parent = goal(2, {
    criteria: [
      { text: 'a', status: 'met' },
      { text: 'b', status: 'open' },
      { text: 'c', status: 'blocked', tries: 3 },
    ],
    tasks: [
      { title: 'families', status: 'in_progress', child: id(10) },
      { title: 'done one', status: 'done', child: id(11) },
    ],
  })
  const { open, finished } = goalsOf(
    [
      {
        conversation: id(1),
        goals: [goal(1, { ended: { at: 50, by: 'agent', outcome: 'met' } }), parent],
      },
      { conversation: id(10), goals: [goal(1, { startedAt: 90 })] },
      { conversation: id(20), goals: [goal(1, { startedAt: 80 })] },
    ],
    facts(),
  )
  expect(open.map((card) => card.key)).toEqual(['goal:20:1', 'goal:1:2'])
  const root = open[1]
  expect(root.goal.criteria.map((item) => item.status)).toEqual(['met', 'open', 'blocked'])
  expect(root.tasks.map((task) => task.goals.map((card) => card.key))).toEqual([['goal:10:1'], []])
  expect(root.tasks[0].goals[0].partOf).toEqual({ conversation: 1, goal: 2 })
  expect(finished.map((card) => card.key)).toEqual(['goal:1:1'])
})

it('keeps an open branch goal on its own when the parent goal that linked it has ended', () => {
  const { open } = goalsOf(
    [
      {
        conversation: id(1),
        goals: [
          goal(1, {
            tasks: [{ title: 'x', status: 'done', child: id(10) }],
            ended: { at: 50, by: 'agent', outcome: 'met' },
          }),
        ],
      },
      { conversation: id(10), goals: [goal(1, {})] },
    ],
    facts([10]),
  )
  expect(open.map((card) => [card.key, card.concluded, card.partOf])).toEqual([
    ['goal:10:1', true, { conversation: 1, goal: 1 }],
  ])
})

it('reads a goal stored before tasks or decisions existed as one with empty lists', () => {
  const old = { id: 1, text: 'old', startedAt: 1, criteria: [], decisions: [] }
  const bare = {
    id: 2,
    text: 'bare',
    startedAt: 2,
    ended: { at: 5, by: 'agent', outcome: 'met' },
  } as const
  const goals = [old, bare].map(summaryOf)
  expect(goals.map(({ tasks, decisions }) => ({ tasks, decisions }))).toEqual([
    { tasks: [], decisions: 0 },
    { tasks: [], decisions: 0 },
  ])
  const { open, finished } = goalsOf([{ conversation: id(1), goals }], facts())
  expect([...open, ...finished].map((card) => card.key)).toEqual(['goal:1:1', 'goal:1:2'])
})

it('puts every ended goal in one place: under its phase, in Finished or in Branch work', () => {
  const all = [
    {
      conversation: id(1),
      goals: [
        goal(1, { ended: met(50), tasks: [{ title: 'old', status: 'done', child: id(10) }] }),
        goal(2, { tasks: [{ title: 'now', status: 'in_progress', child: id(11) }] }),
      ],
    },
    { conversation: id(10), goals: [goal(1, { ended: met(40) })] },
    {
      conversation: id(11),
      goals: [
        goal(1, { ended: closed(60) }),
        goal(2, { ended: met(70), tasks: [{ title: 'sub', status: 'done', child: id(12) }] }),
      ],
    },
    { conversation: id(12), goals: [goal(1, { ended: met(65) })] },
    { conversation: id(20), goals: [goal(1, { ended: met(30) })] },
    {
      conversation: id(30),
      goals: [goal(1, { ended: met(20), tasks: [{ title: 'a', status: 'done', child: id(31) }] })],
    },
    {
      conversation: id(31),
      goals: [goal(1, { ended: met(10), tasks: [{ title: 'b', status: 'done', child: id(30) }] })],
    },
  ]
  const { open, finished, branchWork } = goalsOf(all, facts())
  expect(open.map(keysIn)).toEqual([['goal:1:2', 'goal:11:1', 'goal:11:2', 'goal:12:1']])
  expect(finished.map(keysIn)).toEqual([['goal:1:1', 'goal:10:1']])
  expect(branchWork.map(keysIn)).toEqual([['goal:20:1'], ['goal:30:1'], ['goal:31:1']])
  const every = all.flatMap(({ conversation, goals }) =>
    goals.map((each) => `goal:${conversation}:${each.id}`),
  )
  expect([...open, ...finished, ...branchWork].flatMap(keysIn).toSorted()).toEqual(every.toSorted())
})

it('counts conversations nobody started and threads as the user’s own, not branches or subagents', () => {
  const branchOf = { conversationId: id(1) }
  expect([
    ...ownOf([
      { id: id(1), label: 'agent' },
      { id: id(2) },
      { id: id(3), label: 'thread', branchOf },
      { id: id(4), label: 'coordinator', branchOf },
      { id: id(5), label: 'worker', parentConversationId: id(1) },
    ]),
  ]).toEqual([1, 2, 3])
})

it('knows a landing from the worktree index or a Done row, and nothing until both are read', () => {
  const item = { path: '', branch: '', base: '', source: '', target: '', state: 'removed' } as const
  const workspaces = { items: { 10: { ...item, landed: 'abc' }, 11: item, 12: item } }
  const done = {
    items: [
      { kind: 'landed', conversation: id(11) },
      { kind: 'artefact', conversation: id(12) },
    ],
  } as const
  expect(landedOf(workspaces, undefined)).toBeUndefined()
  expect([...landedOf(workspaces, null)!]).toEqual([10])
  const landed = landedOf(workspaces, done)!
  const { branchWork } = goalsOf(
    [10, 11, 12].map((n) => ({ conversation: id(n), goals: [goal(1, { ended: closed(n) })] })),
    { ...facts(), landed },
  )
  expect(branchWork.map((card) => [card.conversation, card.landed])).toEqual([
    [12, false],
    [11, true],
    [10, true],
  ])
})
