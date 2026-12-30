import type { ConversationId } from '@earendil-works/pi-durable'
import { openQuestion } from '../../lib/message-state.shared.ts'
import type { OverviewState } from '../conversations/types.ts'
import type { Item as DoneItem } from '../done/refs.ts'
import type { Item as InboxItem } from '../inbox/refs.ts'
import type { Message } from '../messages/refs.ts'
import type { Absence } from './refs.ts'

export type Group = 'needs' | 'stopped' | 'landed' | 'done'
export type Row = {
  key: string
  group: Group
  title: string
  detail?: string
  at: number
  conversation?: ConversationId
  message?: number
  done?: number
}

const REASON_CHARS = 160
const FIRST_ROWS = 6
const FIRST_OF_EACH_GROUP = 2

export function firstRows(rows: readonly Row[]) {
  const wouldHideOnlyOne = rows.length <= FIRST_ROWS + 1
  if (wouldHideOnlyOne) return rows
  const ofEach = rows.filter(
    (row, index) =>
      rows.slice(0, index).filter((before) => before.group === row.group).length <
      FIRST_OF_EACH_GROUP,
  )
  const others = rows.filter((row) => !ofEach.includes(row))
  const first = [...ofEach, ...others.slice(0, Math.max(0, FIRST_ROWS - ofEach.length))]
  return rows.filter((row) => first.includes(row))
}

export function stoppedParts(text: string) {
  const [, title, raw] = /^#\d+ "(.*?)" failed: (.*)$/s.exec(text) ?? []
  if (raw === undefined) return { title: text }
  const said = /"message":\s*"((?:[^"\\]|\\.)*)"/.exec(raw)?.[1]
  const reason = (said ?? raw).replace(/\s+/g, ' ').trim()
  return {
    title,
    reason: reason.length > REASON_CHARS ? `${reason.slice(0, REASON_CHARS).trimEnd()}…` : reason,
  }
}

export function awayRows(facts: {
  absences: readonly Absence[]
  messages: readonly Message[]
  inbox: readonly InboxItem[]
  overview: OverviewState['conversations']
  done: readonly DoneItem[]
}) {
  const duringOne = ({ at }: { at: number }) =>
    facts.absences.some(({ from, to }) => at >= from && at <= to)
  const questions = facts.messages.filter(openQuestion)
  const stillStopped = ({ conversation }: InboxItem) => {
    const run = conversation === undefined ? undefined : facts.overview[conversation]?.runState
    return run === undefined || run === 'error'
  }
  const stopped = facts.inbox
    .filter((item) => item.kind === 'failure' && item.done === undefined)
    .filter((item) => duringOne(item) && stillStopped(item))
    .filter(
      (item, index, items) =>
        item.conversation === undefined ||
        index === items.findLastIndex((other) => other.conversation === item.conversation),
    )
  const filed = facts.done.filter(duringOne).toSorted((a, b) => b.at - a.at)
  if (!questions.some(duringOne) && !stopped.length && !filed.length) return []
  const doneRow = (group: Group) => (item: DoneItem) => ({
    key: `done:${item.id}`,
    group,
    title: item.title,
    detail: item.gist,
    at: item.at,
    conversation: item.conversation,
    done: item.id,
  })
  return [
    ...questions.map((message): Row => {
      const more = (message.questions?.length ?? 1) - 1
      const title = message.questions?.[0]?.text ?? message.text.split('\n')[0].replaceAll('**', '')
      return {
        key: `message:${message.id}`,
        group: 'needs',
        title: more > 0 ? `${title} +${more} more` : title,
        at: message.at,
        conversation: typeof message.from === 'number' ? message.from : undefined,
        message: message.id,
      }
    }),
    ...stopped.map((item): Row => {
      const { title, reason } = stoppedParts(item.text)
      return {
        key: `failure:${item.id}`,
        group: 'stopped',
        title: reason === undefined ? title : `${title} stopped`,
        detail: reason,
        at: item.at,
        conversation: item.conversation,
      }
    }),
    ...filed.filter((item) => item.kind === 'landed').map(doneRow('landed')),
    ...filed.filter((item) => item.kind !== 'landed').map(doneRow('done')),
  ]
}
