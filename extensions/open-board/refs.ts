/** Open in the browser: the goals of every conversation, for the Goals group. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'
import type { Goal } from '../goal/refs.ts'

/** A goal as the Goals group reads it: without its decisions, which it only counts. */
export type GoalSummary = Omit<Goal, 'decisions'> & { decisions: number }

/** One conversation's goals, oldest first. */
export type GoalsOf = { conversation: ConversationId; goals: GoalSummary[] }

/** No arguments → every conversation that has kept a goal, with its goals. Fails while the goal extension is off. */
export const GoalsAction = actionRef<null, GoalsOf[]>('open-board', 'goals')
