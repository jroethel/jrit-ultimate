import { LiveDoc } from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { SCAN_PAGE } from '../../lib/images.ts'
import { isUltimate } from './questions.ts'
import { directUserInput } from './route.ts'

const POINTS_ABOVE_THE_CARD =
  /\babove\b(?!\s+(?:\d|it\b|all\b|(?:the|an?|its|this|that|these|those|my|your|our|their|each|every|any)\s+(?!cards?\b|questions?\b)))/i

export async function refuseCardWithoutAnswer(
  tx: Tx,
  conversationId: ConversationId,
  card: { text: string; questions: readonly { text: string }[] },
) {
  const newest = await tx.scanEntries({ conversationId, order: 'descending' }, SCAN_PAGE)
  const caller = newest.items
    .map((entry) => entry.model?.[0])
    .find((message) => message?.role === 'assistant')
  if (caller?.content.some((part) => part.type === 'text' && part.text.trim())) return
  if ([card, ...card.questions].some(({ text }) => POINTS_ABOVE_THE_CARD.test(text)))
    throw new Error(
      'No card was made: it points at something "above", but your message has no text. Write that text first, then call ask again in the same message; or put it in the card and drop "above".',
    )
  if ((await isUltimate(tx, conversationId)) || (await startedByTheUser(tx, conversationId)))
    throw new Error(
      'No card was made: the message that calls ask has no text, and text from earlier in the run does not count. Write the answer or the report as text in this same message, then call ask again.',
    )
}

async function startedByTheUser(tx: Tx, conversationId: ConversationId) {
  const first = (await tx.doc(LiveDoc, conversationId)).run?.first
  if (first === undefined) return false
  const { items } = await tx.scanEntries(
    { conversationId, minEntryId: first, order: 'ascending' },
    SCAN_PAGE,
  )
  const answered = items.findIndex((entry) => entry.model?.[0]?.role === 'assistant')
  return items.slice(0, answered).some(directUserInput)
}
