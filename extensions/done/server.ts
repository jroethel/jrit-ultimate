import { arr, int, obj, opt, str } from '@earendil-works/pi-schema'
import {
  defineDoc,
  defineExtension,
  defineTool,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { strEnum } from '../../lib/schema.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { Published } from '../artifacts/api.ts'
import { Thread } from '../conversations/api.ts'
import { Standing } from '../subagents/api.ts'
import { SubmissionLanded } from '../workspaces/api.ts'
import type { LandedData } from '../workspaces/api.ts'
import { KINDS } from './kinds.shared.ts'
import { DoneDoc, ReadAction } from './refs.ts'
import type { Item, Link, Note } from './refs.ts'

export const LIMIT = 1000
const TITLE_CHARS = 200
const GIST_CHARS = 300
const TEXT_CHARS = 20_000
const NOTE_CHARS = 4000

export const Done = defineDoc<{ next: number; items: Item[] }>({
  kind: DoneDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ next: 1, items: [] }),
})
export const docs = [Done]

const doc = (tx: Tx) => tx.doc(Done, ROOT_CONVERSATION_ID)
const copy = (item: Item): Item => JSON.parse(JSON.stringify(item))

function line(value: unknown, name: string, chars: number) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must be nonempty`)
  const trimmed = value.trim()
  if (trimmed.length > chars) throw new Error(`${name} must be at most ${chars} characters`)
  return trimmed
}

function links(value: unknown): Link[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('links must be a list')
  return value.map((link: Link) => {
    if (link.url !== undefined && !/^https?:\/\//.test(link.url))
      throw new Error(`Link ${link.url} must start with http:// or https://`)
    if (link.url === undefined && link.conversation === undefined && link.path === undefined)
      throw new Error('A link needs a url, a conversation or a path')
    return { ...link }
  })
}

export type Filing = Omit<Item, 'id' | 'at' | 'read' | 'notes' | 'links'> & {
  links?: Link[]
  notes?: Note[]
}

export async function file(tx: Tx, filing: Filing, now = Date.now()): Promise<Item> {
  const done = await doc(tx)
  const item: Item = {
    ...filing,
    id: done.next++,
    links: filing.links ?? [],
    notes: filing.notes ?? [],
    at: now,
    read: false,
  }
  done.items.push(item)
  if (done.items.length > LIMIT) {
    const dropped = new Set(
      done.items
        .toSorted((a, b) => a.at - b.at || a.id - b.id)
        .slice(0, done.items.length - LIMIT)
        .map((old) => old.id),
    )
    done.items = done.items.filter((old) => !dropped.has(old.id))
  }
  return copy(item)
}

async function find(tx: Tx, id: unknown) {
  const item = (await doc(tx)).items.find((candidate) => candidate.id === id)
  if (!item) throw new Error(`No Done row ${String(id)}; list shows the rows`)
  return item
}

export type Change = {
  title?: string
  gist?: string
  text?: string
  links?: Link[]
  note?: { text: string; conversation?: ConversationId }
}

export async function update(tx: Tx, id: unknown, change: Change, now = Date.now()) {
  const item = await find(tx, id)
  if (change.title !== undefined) item.title = line(change.title, 'title', TITLE_CHARS)
  if (change.gist !== undefined) item.gist = line(change.gist, 'gist', GIST_CHARS)
  if (change.text !== undefined) item.text = line(change.text, 'text', TEXT_CHARS)
  if (change.links !== undefined) item.links = links(change.links)
  if (change.note)
    item.notes.push({
      text: line(change.note.text, 'note', NOTE_CHARS),
      ...(change.note.conversation !== undefined && {
        conversation: change.note.conversation,
      }),
      at: now,
    })
  return copy(item)
}

export async function markRead(tx: Tx, args: { id?: unknown; all?: unknown }) {
  const done = await doc(tx)
  const marked = args.all === true ? done.items : [await find(tx, args.id)]
  const unread = marked.filter((item) => !item.read)
  for (const item of unread) item.read = true
  return { read: unread.length }
}

const firstLine = (text: string | undefined) => text?.trim().split('\n')[0]?.slice(0, GIST_CHARS)

export async function landed(tx: Tx, data: LandedData, now = Date.now()) {
  const divergence = data.divergence.trim()
  return file(
    tx,
    {
      kind: 'landed',
      title: data.title || data.feature || data.sha.slice(0, 7),
      ...(firstLine(data.summary) && { gist: firstLine(data.summary) }),
      ...(data.feature && { feature: data.feature }),
      conversation: data.conversationId,
      landing: {
        base: data.base,
        sha: data.sha,
        commits: data.commitCount,
        subjects: data.commits.map((commit) => commit.subject),
        ...(data.pushed && { pushed: data.pushed }),
      },
      notes:
        divergence && !/^none\.?$/i.test(divergence)
          ? [{ conversation: data.conversationId, text: divergence, at: now }]
          : [],
    },
    now,
  )
}

export async function published(
  tx: Tx,
  data: {
    slug: string
    title: string
    desktop: string
    tailnet?: string
    conversation: ConversationId
  },
  now = Date.now(),
) {
  const page: Link = {
    label: 'page',
    url: data.desktop,
    ...(data.tailnet && { tailnet: data.tailnet }),
  }
  const known = (await doc(tx)).items.find(
    (item) => item.kind === 'artefact' && item.slug === data.slug,
  )
  if (!known)
    return file(
      tx,
      {
        kind: 'artefact',
        title: data.title,
        slug: data.slug,
        conversation: data.conversation,
        links: [page],
      },
      now,
    )
  known.title = data.title
  known.conversation = data.conversation
  known.links = [page, ...known.links.filter((link) => link.label !== 'page')]
  known.at = now
  known.read = false
  return copy(known)
}

const listLine = (item: Item) =>
  `- ${item.id} ${item.kind}${item.read ? '' : ' (unread)'}: ${item.title}${item.gist ? ` — ${item.gist}` : ''}`

export const actions = {
  read: implementAction(ReadAction, (args, { host }) =>
    host
      .harness()
      .commit(
        (tx) => markRead(tx, args && typeof args === 'object' ? (args as object) : {}),
        context,
      ),
  ),
}

const callerIsUltimate = async (tx: Tx, id: ConversationId) =>
  (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate ===
  ((await tx.doc(Thread, id)).root ?? id)

const link = obj({
  label: opt(str({ maxLength: 60 })),
  url: opt(str()),
  conversation: opt(int({ minimum: 1 })),
  path: opt(str()),
})

export default function doneExtension(host: ExtensionHost) {
  host.react('landed', [SubmissionLanded], async (tx, { data }) => void (await landed(tx, data)), {
    from: 'now',
  })
  host.react('published', [Published], async (tx, { data }) => void (await published(tx, data)), {
    from: 'now',
  })
  return defineExtension({
    name: 'done',
    tools: [
      defineTool({
        name: 'done',
        deferred: true,
        description: `The project's Done tab, the user's record of what got done: add {kind, title, gist, text?, links?, conversation?, feature?}, update {id, title?, gist?, text?, links?, note?}, list. Landings and published pages file themselves; file the rest when you report it (an assessment's verdict, a decision taken, a settings or memory change, work closed without building), and update a landing's gist with what it means for the user. kind is one of ${KINDS.join(', ')}. gist is one line on what it means for the user. A link is {label?, url? (http/https), conversation?, path?}. note {text, conversation?} attaches what a branch added (its report's detail) to the row it belongs to; a branch never gets a row of its own.`,
        parameters: obj({
          action: strEnum(['add', 'update', 'list']),
          id: opt(int({ minimum: 1 })),
          kind: opt(strEnum(KINDS)),
          title: opt(str({ maxLength: TITLE_CHARS })),
          gist: opt(str({ maxLength: GIST_CHARS })),
          text: opt(str({ maxLength: TEXT_CHARS })),
          feature: opt(str({ maxLength: 60 })),
          conversation: opt(int({ minimum: 1 })),
          links: opt(arr(link)),
          note: opt(
            obj({
              text: str({ maxLength: NOTE_CHARS }),
              conversation: opt(int({ minimum: 1 })),
            }),
          ),
        }),
        execute: async function executeOnceWithoutReplay(args, api, ctx) {
          const text = await api.commit(async (tx) => {
            if (!(await callerIsUltimate(tx, api.conversationId)))
              throw new Error(
                'Only @ultimate files to Done; put what you add in your report, and @ultimate attaches it to its row.',
              )
            if (args.action === 'add') {
              if (!args.kind) throw new Error(`add needs a kind: ${KINDS.join(', ')}`)
              const item = await file(tx, {
                kind: args.kind,
                title: line(args.title, 'title', TITLE_CHARS),
                ...(args.gist !== undefined && {
                  gist: line(args.gist, 'gist', GIST_CHARS),
                }),
                ...(args.text !== undefined && {
                  text: line(args.text, 'text', TEXT_CHARS),
                }),
                ...(args.feature && { feature: args.feature }),
                ...(args.conversation !== undefined && {
                  conversation: args.conversation as ConversationId,
                }),
                links: links(args.links),
              })
              return `Filed ${item.id} (${item.kind}): ${item.title}`
            }
            if (args.action === 'update') {
              const item = await update(tx, args.id, {
                title: args.title,
                gist: args.gist,
                text: args.text,
                links: args.links as Link[] | undefined,
                note: args.note as Change['note'],
              })
              return `Updated ${item.id}: ${item.title}${args.note ? ` (${item.notes.length} notes)` : ''}`
            }
            const items = (await doc(tx)).items.toSorted((a, b) => b.at - a.at).slice(0, 30)
            return items.length ? items.map(listLine).join('\n') : 'Done is empty.'
          }, ctx)
          return { output: [{ type: 'text', text }] }
        },
      }),
    ],
  })
}
