import type { ConversationId, EntryId, Tx } from '@earendil-works/pi-durable'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { Messages } from './api.ts'

export const AskAnswers = defineDoc<{ answers: Record<number, string> }>({
  kind: 'board.ask-answers',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ answers: {} }),
})

export async function answerText(tx: Tx, conversationId: ConversationId, answer: EntryId) {
  const asked = (await tx.doc(AskAnswers, conversationId)).answers[answer]
  if (asked !== undefined) return asked
  const message = (await tx.entry(answer))?.model?.[0]
  if (message?.role !== 'assistant') return ''
  return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
}

export async function linkFullAnswer(
  tx: Tx,
  conversationId: ConversationId,
  run: { first: EntryId; answer: EntryId },
) {
  if (!(await answerText(tx, conversationId, run.answer)).trim()) return
  for (const m of (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages)
    if (m.from === conversationId && m.asked !== undefined && m.asked >= run.first)
      m.full = run.answer
}
