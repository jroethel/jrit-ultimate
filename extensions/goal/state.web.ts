import type { ConversationId } from '@earendil-works/pi-durable'
import { openQuestion } from '../../lib/message-state.shared.ts'
import type { Underway } from '../../lib/underway.shared.ts'
import type { Message } from '../messages/refs.ts'
import type { Goal } from './refs.ts'

export type GoalState =
  | { is: 'you'; words: string; message?: number }
  | { is: 'working'; running: ConversationId[] }
  | { is: 'quiet'; idle: boolean }

export function goalState(
  goal: Goal,
  facts: {
    conversation: ConversationId | undefined
    messages: readonly Message[]
    underway: (id: ConversationId) => Underway | undefined
    parked: ReadonlySet<ConversationId>
  },
): GoalState {
  if (goal.waiting) return { is: 'you', words: goal.waiting.reason }
  const active = goal.tasks.flatMap(({ child, status }) =>
    child === undefined || status === 'done' || status === 'canceled' ? [] : [child],
  )
  const asked = facts.messages.find(
    (message) => openQuestion(message) && active.some((child) => child === message.from),
  )
  if (asked)
    return { is: 'you', words: asked.questions?.[0]?.text ?? asked.text, message: asked.id }
  const runs = (id: ConversationId) => !facts.parked.has(id) && facts.underway(id) !== undefined
  const running = active.filter(runs)
  if (running.length) return { is: 'working', running }
  const involved = [facts.conversation, ...goal.tasks.map(({ child }) => child)]
  return {
    is: 'quiet',
    idle: !involved.some((id) => id !== undefined && runs(id)),
  }
}
