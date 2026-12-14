import type { ConversationId } from '@earendil-works/pi-durable'
import type { Step } from './refs.ts'

export const HELPERS = 40

export type Known = {
  id: ConversationId
  up?: ConversationId
  owned?: boolean
  label?: string
  title?: string
}

const step = (conversation: Known, nested = false): Step => ({
  conversation: conversation.id,
  role: conversation.title?.startsWith('@')
    ? conversation.title
    : (conversation.label ?? 'conversation'),
  ...(conversation.title && !conversation.title.startsWith('@') && { title: conversation.title }),
  ...(nested && { nested }),
})

export function chainFrom(id: ConversationId, known: readonly Known[]): Step[] {
  const byId = new Map(known.map((conversation) => [conversation.id, conversation]))
  const line: Known[] = []
  for (
    let at = byId.get(id);
    at && !line.includes(at);
    at = at.up === undefined ? undefined : byId.get(at.up)
  )
    line.unshift(at)
  if (!line.length) return []
  const helpers =
    line.length > 1
      ? known
          .filter((conversation) => conversation.owned && conversation.up === id)
          .slice(0, HELPERS)
      : []
  return [
    ...line.map((conversation) => step(conversation)),
    ...helpers.map((helper) => step(helper, true)),
  ]
}
