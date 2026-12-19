import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { goalsOf } from '../goals.web.ts'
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
    new Set(),
  )
  expect(open.map((card) => card.key)).toEqual(['goal:20:1', 'goal:1:2'])
  const root = open[1]
  expect(root.goal.criteria.map((item) => item.status)).toEqual(['met', 'open', 'blocked'])
  expect(root.tasks.map((task) => task.child?.key)).toEqual(['goal:10:1', undefined])
  expect(root.tasks[0].child?.partOf).toEqual({ conversation: 1, goal: 2 })
  expect(finished.map((card) => card.key)).toEqual(['goal:1:1'])
})

it('keeps a branch goal on its own when the parent goal that linked it has ended', () => {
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
    new Set([10]),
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
  const { open, finished } = goalsOf([{ conversation: id(1), goals }], new Set())
  expect([...open, ...finished].map((card) => card.key)).toEqual(['goal:1:1', 'goal:1:2'])
})
