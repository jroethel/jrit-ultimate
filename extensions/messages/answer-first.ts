import { LiveDoc } from '@earendil-works/pi-durable'
import type { ConversationId, EntryRecord, Tx } from '@earendil-works/pi-durable'
import { SCAN_PAGE } from '../../lib/images.ts'
import { directUserInput } from './route.ts'

const POINTS_ABOVE_THE_CARD =
  /\babove\b(?!\s+(?:\d|it\b|all\b|(?:the|an?|its|this|that|these|those|my|your|our|their|each|every|any)\s+(?!cards?\b|questions?\b)))/i

export async function refuseCardWithoutAnswer(
  tx: Tx,
  conversationId: ConversationId,
  card: { text: string; questions: readonly { text: string }[] },
) {
  const first = (await tx.doc(LiveDoc, conversationId)).run?.first
  if (first === undefined) return
  const wroteText: boolean[] = []
  let startedByTheUser = false
  let cursor: Parameters<Tx['scanEntries']>[2]
  do {
    const page = await tx.scanEntries(
      { conversationId, minEntryId: first, order: 'ascending' },
      SCAN_PAGE,
      cursor,
    )
    for (const entry of page.items as EntryRecord[]) {
      const message = entry.model?.[0]
      if (message?.role === 'assistant')
        wroteText.push(message.content.some((part) => part.type === 'text' && part.text.trim()))
      else if (!wroteText.length) startedByTheUser ||= directUserInput(entry)
    }
    cursor = page.next
  } while (cursor !== undefined)
  const pointsAbove = [card, ...card.questions].some(({ text }) => POINTS_ABOVE_THE_CARD.test(text))
  if (pointsAbove && !wroteText.at(-1))
    throw new Error(
      'No card was made: it points at something "above", but your message has no text. Write that text first, then call ask again in the same message; or put it in the card and drop "above".',
    )
  if (startedByTheUser && !wroteText.includes(true))
    throw new Error(
      'No card was made: the user wrote to you and this run has no answer yet. Write your answer to them as text first, then call ask again in the same message.',
    )
}
