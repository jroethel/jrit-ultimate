import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import type { Goal } from '../goal/refs.ts'
import { GoalsAction } from './refs.ts'
import type { GoalSummary, GoalsOf } from './refs.ts'

export default { name: 'open-board' }

export const pollActions = ['goals']

export const actions = {
  goals: implementAction(GoalsAction, async (_args, { host }) => {
    const token = host.doc('goal')
    if (!token)
      throw new Error('Goals are off: turn the goal extension on in Settings › Extensions')
    const docs = await Promise.all(
      host.conversations().map(async ({ id }) => ({
        conversation: id,
        doc: (await host.harness().snapshot(token, id, context)) as { goals: Goal[] } | undefined,
      })),
    )
    return docs
      .filter(({ doc }) => doc?.goals.length)
      .map(({ conversation, doc }): GoalsOf => ({
        conversation,
        goals: doc!.goals.map(summaryOf),
      }))
  }),
}

export function summaryOf(goal: Partial<Goal> & Omit<Goal, 'criteria' | 'tasks' | 'decisions'>) {
  const { criteria = [], tasks = [], decisions = [], ...rest } = goal
  return { ...rest, criteria, tasks, decisions: decisions.length } satisfies GoalSummary
}
