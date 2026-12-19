import type { ConversationId } from '@earendil-works/pi-durable'
import type { Task } from '../goal/refs.ts'
import type { GoalSummary, GoalsOf } from './refs.ts'

export type GoalCard = {
  key: string
  conversation: ConversationId
  goal: GoalSummary
  concluded: boolean
  partOf?: { conversation: ConversationId; goal: number }
  tasks: { task: Task; child?: GoalCard }[]
}

export type Goals = { open: GoalCard[]; finished: GoalCard[] }

export function goalsOf(all: readonly GoalsOf[], concluded: ReadonlySet<number>): Goals {
  const openOf = new Map<ConversationId, GoalSummary>()
  const partOf = new Map<ConversationId, { conversation: ConversationId; goal: number }>()
  for (const { conversation, goals } of all) {
    const open = goals.find((goal) => !goal.ended)
    if (open) openOf.set(conversation, open)
    for (const goal of goals)
      for (const task of goal.tasks)
        if (task.child !== undefined && (!partOf.has(task.child) || !goal.ended))
          partOf.set(task.child, { conversation, goal: goal.id })
  }
  const nested = (conversation: ConversationId) => {
    const parent = partOf.get(conversation)
    return parent !== undefined && openOf.get(parent.conversation)?.id === parent.goal
  }

  const card = (
    conversation: ConversationId,
    goal: GoalSummary,
    seen: ReadonlySet<number>,
  ): GoalCard => {
    const parent = partOf.get(conversation)
    return {
      key: `goal:${conversation}:${goal.id}`,
      conversation,
      goal,
      concluded: concluded.has(conversation),
      ...(parent && { partOf: parent }),
      tasks: goal.tasks.map((task) => {
        const id = task.child
        const child = id === undefined || goal.ended ? undefined : openOf.get(id)
        return child && !seen.has(id!) && partOf.get(id!)?.conversation === conversation
          ? { task, child: card(id!, child, new Set([...seen, id!])) }
          : { task }
      }),
    }
  }

  const open = [...openOf]
    .filter(([conversation]) => !nested(conversation))
    .map(([conversation, goal]) => card(conversation, goal, new Set([conversation])))
    .toSorted(
      (a, b) => Number(a.concluded) - Number(b.concluded) || b.goal.startedAt - a.goal.startedAt,
    )
  const finished = all
    .flatMap(({ conversation, goals }) =>
      goals
        .filter((goal) => goal.ended)
        .map((goal) => card(conversation, goal, new Set([conversation]))),
    )
    .toSorted((a, b) => b.goal.ended!.at - a.goal.ended!.at)
  return { open, finished }
}
