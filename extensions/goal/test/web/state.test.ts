import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import type { Underway } from '../../../../lib/underway.shared.ts'
import type { Message } from '../../../messages/refs.ts'
import type { Goal, Task } from '../../refs.ts'
import { goalState } from '../../state.web.ts'

const id = (value: number) => value as ConversationId
const task = (child: number, status: Task['status'] = 'in_progress'): Task => ({
  title: `Task ${child}`,
  status,
  child: id(child),
})
const question = (from: number): Message => ({
  id: 9,
  from: id(from),
  to: 'user',
  text: 'An intro',
  at: 1,
  reply: true,
  state: 'delivered',
  questions: [{ text: 'Which file?', kind: 'text' }],
})
const state = (
  tasks: Task[],
  underway: Record<number, Underway> = {},
  more: { messages?: Message[]; parked?: number[]; waiting?: Goal['waiting'] } = {},
) =>
  goalState(
    {
      id: 1,
      text: 'Ship it',
      startedAt: 0,
      criteria: [],
      decisions: [],
      tasks,
      waiting: more.waiting,
    },
    {
      conversation: id(1),
      messages: more.messages ?? [],
      underway: (conversation) => underway[conversation],
      parked: new Set((more.parked ?? []).map(id)),
    },
  )

it('is loud for a linked task that runs, and quiet while only the conversation itself is busy', () => {
  expect(state([task(2), task(3)], { 2: 'self', 3: 'below' })).toEqual({
    is: 'working',
    running: [2, 3],
  })
  expect(state([task(2)], { 1: 'self' })).toEqual({ is: 'quiet', idle: false })
  expect(state([task(2, 'done')], { 1: 'self', 2: 'self' })).toEqual({ is: 'quiet', idle: false })
  expect(state([task(2)], { 2: 'background' }).is).toBe('working')
})

it('says nothing runs only when neither the conversation nor any linked task has work', () => {
  expect(state([task(2)])).toEqual({ is: 'quiet', idle: true })
  expect(state([task(2)], { 2: 'self' }, { parked: [2] })).toEqual({ is: 'quiet', idle: true })
  expect(state([task(2, 'done')], { 2: 'background' })).toEqual({ is: 'quiet', idle: false })
})

it('waits on the user for a pause or a linked task’s question, not for another conversation’s', () => {
  expect(state([], {}, { waiting: { reason: 'the export file', at: 1 } })).toEqual({
    is: 'you',
    words: 'the export file',
  })
  expect(state([task(2), task(3)], { 3: 'self' }, { messages: [question(2)] })).toEqual({
    is: 'you',
    words: 'Which file?',
    message: 9,
  })
  expect(state([task(2)], {}, { messages: [question(1)] }).is).toBe('quiet')
})
