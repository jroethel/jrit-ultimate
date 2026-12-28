import type { ConversationId } from '@earendil-works/pi-durable'
import {
  api,
  events,
  plural,
  ROOT,
  touchKeyboard,
  uncoveredComposer,
  useConversations,
  useDocOf,
  useEnabled,
  useEvent,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import { openQuestion } from '../../lib/message-state.shared.ts'
import type { Underway } from '../../lib/underway.shared.ts'
import { ConcludeAction, hiddenConversationIds } from '../conversations/ui.solid.tsx'
import { OpenGoalAction } from '../goal/refs.ts'
import { ListAction } from '../instance/refs.ts'
import { MessagesDoc, useUnderway } from '../messages/ui.solid.tsx'
import { ConcludeDialog, useConclude } from '../sidebar/ui.solid.tsx'
import { useOpenThread } from './state.solid.tsx'

const END = 'threads:end'
type Ending = { source: ConversationId; thread: ConversationId; from: 'panel' | 'row' }

export const endThread = (ending: Ending) => events.emit(END, ending)

const stopping: Record<Underway, string> = {
  self: "It hasn't finished its answer. Ending stops it, with its subagents and background commands.",
  below: 'Its subagents are still working. Ending stops them, with its background commands.',
  background: 'It still runs work in the background. Ending stops it.',
}
const GOAL_CHARS = 120
const short = (text: string) =>
  text.length > GOAL_CHARS ? `${text.slice(0, GOAL_CHARS).trimEnd()}…` : text

export function EndDialog() {
  const underway = useUnderway()
  const conversations = useConversations()
  const goals = useEnabled('goal')
  const instances = useEnabled('instance')
  const { forget } = useOpenThread()
  const messages = useDocOf(() => ROOT, MessagesDoc)
  let ending: Ending | undefined
  let ended = false
  let opener: HTMLElement | null = null
  const focusTarget = () => {
    if (!ended) return opener
    const nextRow =
      ending?.from === 'row' &&
      document.querySelector<HTMLElement>(
        `[data-sidebar-threads="${ending.source}"] [data-sidebar-thread]:not([data-sidebar-thread="${ending.thread}"])`,
      )
    return nextRow || (touchKeyboard() ? null : (uncoveredComposer() ?? null))
  }
  const concluding = useConclude({
    words: { act: 'End thread', acting: 'Ending…', checks: 'open work' },
    stops: async (id) => {
      const tree = hiddenConversationIds(conversations(), [id])
      const previews = instances() ? await api.action(ListAction) : []
      const previewUp = previews.some((item) => item.running && tree.has(item.conversationId))
      const goal = goals() ? await api.action(OpenGoalAction, { id }) : null
      const work = underway(id)
      const questions = (messages()?.messages ?? []).filter(
        (message) => message.from === id && openQuestion(message),
      ).length
      return [
        ...(work ? [stopping[work]] : []),
        ...(previewUp ? ['A preview it started is running. Ending stops it.'] : []),
        ...(goal
          ? [
              `Its goal is still open: “${short(goal.text)}”. Ending the thread ends the goal too, and resuming the thread doesn't bring it back.`,
            ]
          : []),
        ...(questions
          ? [
              `It has ${plural(questions, 'open question')} for you. Ending closes what you haven't answered.`,
            ]
          : []),
      ]
    },
    conclude: async (id) => {
      const who = writerNow()
      const source = conversations().find((item) => item.id === id)?.forkOf?.conversationId
      await api.action(ConcludeAction, { ids: [id] })
      ended = true
      writingAs(who, () => source !== undefined && forget(source, id))
      focusTarget()?.focus()
    },
  })
  useEvent(END, (data) => {
    ending = data as Ending
    ended = false
    opener = document.activeElement as HTMLElement | null
    void concluding.request(ending.thread)
  })
  return <ConcludeDialog finalFocus={focusTarget} of={concluding} />
}
