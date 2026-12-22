import type { ConversationId } from '@earendil-works/pi-durable'
import type { Item } from '../done/refs.ts'
import type { Task } from '../goal/refs.ts'
import type { WorkspaceIndex } from '../workspaces/types.ts'
import type { Conversation } from './groups.web.ts'
import type { GoalSummary, GoalsOf } from './refs.ts'

export type GoalCard = {
  key: string
  conversation: ConversationId
  goal: GoalSummary
  concluded: boolean
  landed?: boolean
  partOf?: { conversation: ConversationId; goal: number }
  tasks: { task: Task; goals: GoalCard[] }[]
}

export type Goals = { open: GoalCard[]; finished: GoalCard[]; branchWork: GoalCard[] }

export type GoalFacts = {
  concluded: ReadonlySet<number>
  own: ReadonlySet<number>
  landed: ReadonlySet<number> | undefined
}

export const ownOf = (conversations: readonly Conversation[]): ReadonlySet<number> =>
  new Set(
    conversations
      .filter((c) => c.parentConversationId === undefined && (!c.branchOf || c.label === 'thread'))
      .map((c) => c.id),
  )

export function landedOf(
  workspaces: Readonly<Pick<WorkspaceIndex, 'items'>> | null | undefined,
  done: { readonly items: readonly Pick<Item, 'kind' | 'conversation'>[] } | null | undefined,
): ReadonlySet<number> | undefined {
  if (workspaces === undefined || done === undefined) return undefined
  const landed = new Set<number>()
  for (const [id, item] of Object.entries(workspaces?.items ?? {}))
    if (item.landed) landed.add(Number(id))
  for (const row of done?.items ?? [])
    if (row.kind === 'landed' && row.conversation !== undefined) landed.add(row.conversation)
  return landed
}

type Link = { conversation: ConversationId; goal: GoalSummary; task: Task }

export function goalsOf(all: readonly GoalsOf[], facts: GoalFacts): Goals {
  const goalsIn = new Map(all.map(({ conversation, goals }) => [conversation, goals]))
  const links = new Map<ConversationId, Link>()
  for (const { conversation, goals } of all)
    for (const goal of goals)
      for (const task of goal.tasks)
        if (task.child !== undefined && (!links.has(task.child) || !goal.ended))
          links.set(task.child, { conversation, goal, task })
  const inLoop = (id: ConversationId) => {
    const seen = new Set<ConversationId>()
    let at = links.get(id)?.conversation
    while (at !== undefined && at !== id && !seen.has(at)) {
      seen.add(at)
      at = links.get(at)?.conversation
    }
    return at === id
  }
  for (const id of [...links.keys()].filter(inLoop)) links.delete(id)

  const nested = (conversation: ConversationId, goal: GoalSummary) => {
    const link = links.get(conversation)
    return link !== undefined && (goal.ended !== undefined || !link.goal.ended)
  }

  const card = (conversation: ConversationId, goal: GoalSummary): GoalCard => {
    const link = links.get(conversation)
    return {
      key: `goal:${conversation}:${goal.id}`,
      conversation,
      goal,
      concluded: facts.concluded.has(conversation),
      ...(facts.landed && { landed: facts.landed.has(conversation) }),
      ...(link && { partOf: { conversation: link.conversation, goal: link.goal.id } }),
      tasks: goal.tasks.map((task) => {
        const child = task.child
        return {
          task,
          goals:
            child !== undefined && links.get(child)?.task === task
              ? (goalsIn.get(child) ?? [])
                  .filter((each) => nested(child, each))
                  .map((each) => card(child, each))
              : [],
        }
      }),
    }
  }

  const alone = all.flatMap(({ conversation, goals }) =>
    goals.filter((goal) => !nested(conversation, goal)).map((goal) => card(conversation, goal)),
  )
  const ended = alone
    .filter(({ goal }) => goal.ended)
    .toSorted((a, b) => b.goal.ended!.at - a.goal.ended!.at)
  return {
    open: alone
      .filter(({ goal }) => !goal.ended)
      .toSorted(
        (a, b) => Number(a.concluded) - Number(b.concluded) || b.goal.startedAt - a.goal.startedAt,
      ),
    finished: ended.filter(({ conversation }) => facts.own.has(conversation)),
    branchWork: ended.filter(({ conversation }) => !facts.own.has(conversation)),
  }
}
