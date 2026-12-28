import type { ConversationId, EntryId, SubmissionId, Tx } from '@earendil-works/pi-durable'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { Messages } from './api.ts'

export const AskAnswers = defineDoc<{
  answers: Record<number, string>
  cards?: Record<number, SubmissionId>
}>({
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
  const text = message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
  return text === CLAUDE_CODE_EMPTY_ANSWER ? '' : text
}

const CLAUDE_CODE_EMPTY_ANSWER = '(no content)'

export async function linkFullAnswer(tx: Tx, conversationId: ConversationId, answer: EntryId) {
  const { cards } = await tx.doc(AskAnswers, conversationId)
  if (!cards) return
  const { messages } = await tx.doc(Messages, ROOT_CONVERSATION_ID)
  for (const [id, input] of Object.entries(cards)) {
    const submission = await tx.submission(input)
    if (submission?.type !== 'input' || submission.status === 'placed') continue
    if (submission.status === 'done' && submission.answer === answer) {
      const card = messages.find((m) => m.id === Number(id))
      if (card && (await answerText(tx, conversationId, answer)).trim()) card.full = answer
    }
    delete cards[Number(id)]
  }
}
