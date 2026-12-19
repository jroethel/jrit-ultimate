import type { ConversationId } from '@earendil-works/pi-durable'
import { formatAgo, formatDuration } from '../../lib/format.shared.ts'
import type { Underway } from '../../lib/underway.shared.ts'
import type { Item as Todo } from '../inbox/refs.ts'
import type { Message } from '../messages/refs.ts'

export const SURFACE = 'open'

export type GroupId = 'you' | 'working' | 'elsewhere' | 'ultimate' | 'parked'

export const groupWord: Record<GroupId, string> = {
  you: 'You',
  working: 'Working',
  elsewhere: 'Waiting on something else',
  ultimate: 'To-dos',
  parked: 'Parked',
}

export const groupHint: Record<GroupId, string> = {
  you: 'Open cards and your to-dos',
  working: 'Branches running now, with their subagents',
  elsewhere: 'Another agent, project, time or the lander',
  ultimate: 'To-dos @ultimate keeps; nobody works on them now',
  parked: 'Marked parked or on hold',
}

export type State = { text: string; guess?: string }

export type Target = { conversation: ConversationId } | { inbox: string; todos?: true }

export type Row = {
  key: string
  title: string
  at: number
  tag: string
  target: Target
  state?: State
  feature?: string
  gist?: string
  conversation?: ConversationId
  helpers?: { id: ConversationId; title: string }[]
}

export type Group = { id: GroupId; rows: Row[] }

export type Conversation = {
  id: ConversationId
  title?: string
  label?: string
  branchOf?: { conversationId: ConversationId }
  parentConversationId?: ConversationId
  ownerTaskId?: number
  inputAt?: number
}

export type Waiting = {
  key: string
  at: number
  message?: Message
  item?: { key: string; at: number; conversation?: ConversationId; tag: string; title: string }
  own?: Todo
}

export type Facts = {
  conversations: readonly Conversation[]
  hidden: ReadonlySet<number>
  overview: Readonly<Record<string, { runState?: string; activity?: string; feature?: string }>>
  underway: (id: ConversationId) => Underway | undefined
  parked: ReadonlySet<number>
  messages: readonly Message[]
  waiting: readonly Waiting[]
  queue: readonly { conversationId: ConversationId }[]
  landed: readonly { conversationId?: ConversationId; outcome: string; at: number }[]
  timers: readonly { name: string; nextAt?: number; subscribers: readonly number[] }[]
}

const PARKED = /\b(?:PARKED|ON HOLD)\b/

const firstLine = (text: string) =>
  text
    .trimStart()
    .split('\n')[0]
    .replace(/^\*\*(.+?)\*\*[:.]?/, '$1')
    .trim()

const projectOf = (message: Message) => message.remote?.project ?? 'another project'

export function groupsOf(facts: Facts, now: number): Group[] {
  const groups: Record<GroupId, Row[]> = {
    you: [],
    working: [],
    elsewhere: [],
    ultimate: [],
    parked: [],
  }
  const byId = new Map(facts.conversations.map((c) => [c.id, c]))
  const titleOf = (id: ConversationId) => byId.get(id)?.title ?? `#${id}`
  const cards = new Map<ConversationId, Message[]>()

  for (const entry of facts.waiting) {
    if (entry.message) {
      const message = entry.message
      if (typeof message.from === 'number')
        cards.set(message.from, [...(cards.get(message.from) ?? []), message])
      const count = message.questions?.length ?? 0
      groups.you.push({
        key: entry.key,
        title: firstLine(message.text),
        at: message.at,
        tag: `card ${message.id}${count > 1 ? ` · ${count} questions` : ''}`,
        target: { inbox: entry.key },
        ...(typeof message.from === 'number' && { conversation: message.from }),
      })
    } else if (entry.item) {
      groups.you.push({
        key: entry.key,
        title: entry.item.title,
        at: entry.at,
        tag: entry.item.tag,
        target: { inbox: entry.key },
        ...(entry.item.conversation !== undefined && { conversation: entry.item.conversation }),
      })
    } else if (entry.own) {
      const todo = entry.own
      const parked = todo.kind === 'todo' && PARKED.test(todo.text)
      const row: Row = {
        key: entry.key,
        title: firstLine(todo.text),
        at: todo.at,
        tag: todo.kind === 'todo' ? `to-do ${todo.id}` : todo.kind,
        target: { inbox: entry.key, ...(todo.owner === 'ultimate' && { todos: true as const }) },
        ...(todo.conversation !== undefined && { conversation: todo.conversation }),
        ...(parked && { state: { text: 'parked', guess: 'its text says parked or on hold' } }),
      }
      groups[parked ? 'parked' : todo.owner === 'user' ? 'you' : 'ultimate'].push(row)
    }
  }

  const landedSince = (c: Conversation) =>
    facts.landed.some(
      (r) => r.conversationId === c.id && r.outcome === 'landed' && r.at >= (c.inputAt ?? 0),
    )
  const queued = new Set(facts.queue.map((q) => q.conversationId))
  const helpersOf = (id: ConversationId) =>
    facts.conversations
      .filter(
        (c) =>
          c.parentConversationId === id &&
          c.ownerTaskId !== undefined &&
          facts.underway(c.id) === 'self',
      )
      .map((c) => ({ id: c.id, title: c.title ?? c.label ?? `#${c.id}` }))
  const timerOf = (id: ConversationId) =>
    facts.timers.find((t) => t.nextAt !== undefined && t.subscribers.includes(id))

  const landed = new Set<number>()
  for (const c of facts.conversations) {
    if (!c.branchOf || c.label === 'thread' || facts.hidden.has(c.id)) continue
    if (!queued.has(c.id) && landedSince(c) && facts.underway(c.id) === undefined) {
      landed.add(c.id)
      continue
    }
    const row: Row = {
      key: `branch:${c.id}`,
      title: c.title ?? `#${c.id}`,
      at: c.inputAt ?? 0,
      tag: `#${c.id}`,
      target: { conversation: c.id },
      conversation: c.id,
      ...(facts.overview[c.id]?.feature && { feature: facts.overview[c.id].feature }),
    }
    const helpers = helpersOf(c.id)
    if (helpers.length) row.helpers = helpers
    const activity = facts.overview[c.id]?.activity
    const asked = cards.get(c.id)
    if (asked) {
      const card = asked.at(-1)!
      groups.you = groups.you.filter((r) => !asked.some((m) => r.key === `message:${m.id}`))
      groups.you.push({
        ...row,
        target: { inbox: `message:${card.id}` },
        state: {
          text: `card ${card.id} waits on you${asked.length > 1 ? ` (+${asked.length - 1} more)` : ''}`,
        },
      })
      continue
    }
    if (facts.parked.has(c.id)) {
      groups.parked.push({ ...row, state: { text: 'held by the pause' } })
      continue
    }
    if (queued.has(c.id)) {
      groups.elsewhere.push({ ...row, state: { text: 'in the lander queue' } })
      continue
    }
    const underway = facts.underway(c.id)
    if (underway) {
      groups.working.push({
        ...row,
        state: {
          text:
            underway === 'self'
              ? 'working'
              : underway === 'below'
                ? 'its subagents are working'
                : 'background work running',
        },
        ...(activity && { gist: activity }),
      })
      continue
    }
    const timer = timerOf(c.id)
    if (timer?.nextAt !== undefined) {
      groups.elsewhere.push({ ...row, state: { text: `timer “${timer.name}”` } })
      continue
    }
    const last = facts.messages.findLast((m) => m.from === c.id)
    const starter = c.branchOf.conversationId
    if (last?.report && last.state === 'sent') {
      groups.elsewhere.push({
        ...row,
        state: { text: `its report waits for ${titleOf(starter)} to be free` },
      })
      continue
    }
    const to = last?.to
    groups.elsewhere.push({
      ...row,
      state:
        to === 'remote'
          ? {
              text: `${projectOf(last!)}’s reply`,
              guess: `idle; its last message went to ${projectOf(last!)}`,
            }
          : {
              text: `${titleOf(typeof to === 'number' ? to : starter)} to weigh in`,
              guess: last
                ? `idle; its last word went to ${titleOf(typeof to === 'number' ? to : starter)} ${ago(last.at, now)}`
                : 'idle, and it has sent nothing yet',
            },
    })
  }

  const lastOut = new Map<string, Message>()
  const lastIn = new Map<string, number>()
  for (const m of facts.messages) {
    if (m.to === 'remote' && m.remote) lastOut.set(m.remote.project, m)
    if (m.from === 'remote' && m.remote) lastIn.set(m.remote.project, m.at)
  }
  for (const [project, out] of lastOut) {
    if ((lastIn.get(project) ?? 0) > out.at) continue
    const from = out.from
    if (typeof from !== 'number' || facts.hidden.has(from)) continue
    groups.elsewhere.push({
      key: `remote:${project}`,
      title: firstLine(out.text),
      at: out.at,
      tag: project,
      target: { conversation: from },
      conversation: from,
      state: {
        text: `${project}’s answer`,
        guess: `messages to other projects are one-way; nothing came back from ${project} since ${ago(out.at, now)}`,
      },
    })
  }

  const placed = new Set([
    ...landed,
    ...Object.values(groups).flatMap((rows) => rows.map((row) => row.conversation)),
  ])
  for (const timer of facts.timers) {
    if (timer.nextAt === undefined) continue
    const id = byId.get(timer.subscribers[0] as ConversationId)?.id
    if (id === undefined || facts.hidden.has(id) || placed.has(id)) continue
    groups.elsewhere.push({
      key: `timer:${timer.name}`,
      title: timer.name,
      at: timer.nextAt,
      tag: 'automation',
      target: { conversation: id },
      conversation: id,
      state: { text: `fires in ${formatDuration(Math.max(0, timer.nextAt - now))}` },
    })
  }

  const order: GroupId[] = ['you', 'working', 'elsewhere', 'ultimate', 'parked']
  return order.map((id) => ({ id, rows: groups[id].toSorted((a, b) => b.at - a.at) }))
}

const ago = (at: number, now: number) => formatAgo(at, now, { ago: true })
