import { arr, bool, int, obj, opt, str } from '@earendil-works/pi-schema'
import {
  defineDoc,
  defineExtension,
  defineTool,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, EntryId, EntryRecord, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import { strEnum } from '../../lib/schema.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { Published } from '../artifacts/api.ts'
import { TodoMoved } from '../todo-move/api.ts'
import { Thread } from '../conversations/api.ts'
import { Standing } from '../subagents/api.ts'
import { SubmissionLanded } from '../workspaces/api.ts'
import type { LandedData } from '../workspaces/api.ts'
import { KINDS } from './kinds.shared.ts'
import { HELPERS, chainFrom } from './chain.shared.ts'
import type { Known } from './chain.shared.ts'
import { EXCERPT_CHARS, QUOTES, REPLIES, originLines, quotes as quoting } from './origin.shared.ts'
import { DoneDoc, MessageAction, ReadAction, SettingsAction } from './refs.ts'
import type { Item, Link, Note, Origin, Quote, Reply, Step, Verbosity } from './refs.ts'

export const LIMIT = 1000
const TITLE_CHARS = 200
const GIST_CHARS = 300
const TEXT_CHARS = 20_000
const NOTE_CHARS = 4000
const STEPS = 40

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

function steps(value: unknown): Step[] {
  if (!Array.isArray(value)) throw new Error('chain must be a list of steps')
  if (value.length > STEPS) throw new Error(`chain must have at most ${STEPS} steps`)
  return value.map((step: Step) => {
    if (step.machine !== undefined && step.project === undefined)
      throw new Error('A step with a machine needs its project too')
    if (step.entry !== undefined && step.conversation === undefined)
      throw new Error('A step with an entry needs its conversation too')
    return {
      ...step,
      role: line(step.role, 'step role', 60),
      ...(step.title !== undefined && {
        title: line(step.title, 'step title', TITLE_CHARS),
      }),
    }
  })
}

function plainText(entry: EntryRecord | undefined) {
  const content = entry?.model?.[0]?.role === 'user' ? entry.model[0].content : undefined
  return typeof content === 'string'
    ? content
    : (content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
}

const ANSWERED = /^The user answered #\d+'s questions \(message \d+\):\n/

function textOf(entry: EntryRecord) {
  const data = (entry.data ?? {}) as {
    from?: unknown
    text?: unknown
    via?: unknown
    device?: unknown
    dismissed?: unknown
  }
  if (entry.kind === 'pi.user' && typeof data.device === 'string') return plainText(entry)
  if (
    entry.kind === 'board.message' &&
    data.from === 'user' &&
    data.via === undefined &&
    !data.dismissed &&
    typeof data.text === 'string'
  )
    return data.text
  if (entry.kind === 'board.answered' && data.via === undefined && ANSWERED.test(plainText(entry)))
    return plainText(entry).replace(ANSWERED, '')
  return undefined
}

export async function userMessage(tx: Tx, conversation: unknown, entry: unknown) {
  const record = await tx.entry(entry as EntryId)
  const text = record && record.conversationId === conversation ? textOf(record) : undefined
  if (!record || text === undefined)
    throw new Error(
      `Entry ${String(entry)} is not one of the user's own messages in #${String(conversation)} (a message he typed, his message to an agent or his card answer; never a prompt an agent wrote); find his message with ultimate.search() and pass its conversation and entry`,
    )
  return { text, at: record.model?.[0]?.timestamp ?? 0 }
}

async function origin(tx: Tx, value: { quotes?: unknown; replies?: unknown }): Promise<Origin> {
  const given = value.quotes
  if (!Array.isArray(given) || !given.length || given.length > QUOTES)
    throw new Error(`origin.quotes must hold 1 to ${QUOTES} quotes`)
  const checked: Quote[] = []
  for (const quote of given as Quote[]) {
    const excerpt = line(quote.excerpt, 'excerpt', EXCERPT_CHARS)
    if (quote.project !== undefined) {
      checked.push({ ...quote, excerpt })
      continue
    }
    const { text, at } = await userMessage(tx, quote.conversation, quote.entry)
    if (!quoting(text, excerpt))
      throw new Error(
        `The excerpt is not in entry ${quote.entry} word for word; quote his exact words from it, at most ${EXCERPT_CHARS} characters, never a summary`,
      )
    checked.push({ conversation: quote.conversation, entry: quote.entry, excerpt, at })
  }
  const replies = (value.replies ?? []) as Reply[]
  if (!Array.isArray(replies) || replies.length > REPLIES)
    throw new Error(`origin.replies must hold at most ${REPLIES} replies`)
  const kept: Reply[] = []
  for (const reply of replies) {
    const { at } = await userMessage(tx, reply.conversation, reply.entry)
    kept.push({ conversation: reply.conversation, entry: reply.entry, at })
  }
  return { quotes: checked, ...(kept.length && { replies: kept }) }
}

async function prefilled(tx: Tx, branch: ConversationId): Promise<Origin | undefined> {
  const conversation = await tx.conversation(branch)
  if (!conversation) return undefined
  const after = conversation.parent?.at
  const first = (
    await tx.scanEntries(
      {
        conversationId: branch,
        order: 'ascending',
        ...(after !== undefined && { minEntryId: (after + 1) as EntryId }),
      },
      10,
    )
  ).items.find((entry) => entry.input && entry.conversationId === branch)
  const lines = originLines(plainText(first))
  const found: Quote[] = []
  for (const pointer of lines) {
    const record = await tx.entry(pointer.entry as EntryId)
    const text =
      record && record.conversationId === pointer.conversation ? textOf(record)?.trim() : undefined
    if (record && text)
      found.push({
        conversation: pointer.conversation as ConversationId,
        entry: pointer.entry,
        excerpt: text.slice(0, EXCERPT_CHARS).trim(),
        at: record.model?.[0]?.timestamp ?? 0,
      })
  }
  return found.length ? { quotes: found } : undefined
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
  chain?: Step[]
  origin?: { quotes?: unknown; replies?: unknown }
  note?: { text: string; conversation?: ConversationId }
}

export async function update(tx: Tx, id: unknown, change: Change, now = Date.now()) {
  const item = await find(tx, id)
  if (change.title !== undefined) item.title = line(change.title, 'title', TITLE_CHARS)
  if (change.gist !== undefined) item.gist = line(change.gist, 'gist', GIST_CHARS)
  if (change.text !== undefined) item.text = line(change.text, 'text', TEXT_CHARS)
  if (change.links !== undefined) item.links = links(change.links)
  if (change.chain !== undefined) item.chain = steps(change.chain)
  if (change.origin !== undefined) item.origin = await origin(tx, change.origin)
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

async function lineageIn(tx: Tx, metadata: ExtensionHost['metadata'], id: ConversationId) {
  const known: Known[] = []
  const add = async (conversation: ConversationId, owned: boolean) => {
    const record = await tx.conversation(conversation)
    if (!record) return undefined
    const { title, label } = await tx.doc(metadata, conversation)
    const up = record.owner?.conversationId ?? record.parent?.conversationId
    known.push({
      id: conversation,
      ...(up !== undefined && { up }),
      ...(owned && { owned }),
      ...(title && { title }),
      ...(label && { label }),
    })
    return up
  }
  const seen = new Set<ConversationId>()
  for (
    let at: ConversationId | undefined = id;
    at !== undefined && !seen.has(at);
    at = await add(at, false)
  )
    seen.add(at)
  const helpers = await tx.scanConversations({ ownerConversationId: id }, HELPERS)
  for (const helper of helpers.items) await add(helper.id, true)
  return chainFrom(id, known)
}

export async function landed(
  tx: Tx,
  data: LandedData,
  metadata: ExtensionHost['metadata'],
  now = Date.now(),
) {
  const divergence = data.divergence.trim()
  const chain = await lineageIn(tx, metadata, data.conversationId)
  const from = await prefilled(tx, data.conversationId)
  return file(
    tx,
    {
      kind: 'landed',
      title: data.title || data.feature || data.sha.slice(0, 7),
      ...(firstLine(data.summary) && { gist: firstLine(data.summary) }),
      ...(data.feature && { feature: data.feature }),
      conversation: data.conversationId,
      ...(from && { origin: from }),
      landing: {
        base: data.base,
        sha: data.sha,
        commits: data.commitCount,
        subjects: data.commits.map((commit) => commit.subject),
        ...(data.pushed && { pushed: data.pushed }),
      },
      ...(chain.length > 0 && {
        chain: [
          ...chain,
          {
            conversation: data.lander,
            role: 'landed',
            title: `${data.commitCount} commits ${data.sha.slice(0, 7)}`,
            at: now,
          },
        ],
      }),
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

const verbosity = (value: unknown): Verbosity => (value === 'verbose' ? 'verbose' : 'concise')

export const actions = {
  read: implementAction(ReadAction, (args, { host }) =>
    host
      .harness()
      .commit(
        (tx) => markRead(tx, args && typeof args === 'object' ? (args as object) : {}),
        context,
      ),
  ),
  message: implementAction(MessageAction, (args, { host }) => {
    const { conversation, entry } = (args ?? {}) as { conversation?: unknown; entry?: unknown }
    return host.harness().commit((tx) => userMessage(tx, conversation, entry), context)
  }),
  settings: implementAction(SettingsAction, async (args, { host }) => {
    const path = userSettingsPath(host.userHome)
    const lineage = (args as { lineage?: unknown } | null)?.lineage
    if (lineage !== undefined && lineage !== 'concise' && lineage !== 'verbose')
      throw new Error('lineage must be "concise" or "verbose"')
    if (lineage !== undefined)
      await updateSettings(path, (settings) => {
        const done = settings.done
        settings.done = {
          ...(done && typeof done === 'object' && !Array.isArray(done) ? done : {}),
          lineage,
        }
      })
    const done = (await readSettings(path)).done as { lineage?: unknown } | undefined
    return { lineage: verbosity(done?.lineage) }
  }),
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

const source = obj({
  quotes: arr(
    obj({
      conversation: int({ minimum: 1 }),
      entry: int({ minimum: 1 }),
      excerpt: str({ maxLength: EXCERPT_CHARS }),
      project: opt(str({ maxLength: 100 })),
      machine: opt(str({ maxLength: 100 })),
      at: opt(int({ minimum: 0 })),
    }),
  ),
  replies: opt(arr(obj({ conversation: int({ minimum: 1 }), entry: int({ minimum: 1 }) }))),
})

const step = obj({
  project: opt(str({ maxLength: 100 })),
  machine: opt(str({ maxLength: 100 })),
  conversation: opt(int({ minimum: 1 })),
  entry: opt(int({ minimum: 1 })),
  role: str({ maxLength: 60 }),
  title: opt(str({ maxLength: TITLE_CHARS })),
  message: opt(int({ minimum: 1 })),
  key: opt(str({ maxLength: 100 })),
  nested: opt(bool()),
  at: opt(int({ minimum: 0 })),
})

export async function moved(
  tx: Tx,
  data: { from: number; text: string; project: string; machine?: string; id: number; url: string },
  now = Date.now(),
) {
  const where = `${data.project}${data.machine ? ` on ${data.machine}` : ''}`
  return file(
    tx,
    {
      kind: 'moved',
      title: `To-do #${data.from} → ${where} #${data.id}`,
      gist: data.text.slice(0, GIST_CHARS),
      links: [{ label: `${data.project} #${data.id}`, url: `${data.url}/?inbox=todo:${data.id}` }],
    },
    now,
  )
}

export default function doneExtension(host: ExtensionHost) {
  host.react(
    'landed',
    [SubmissionLanded],
    async (tx, { data }) => void (await landed(tx, data, host.metadata)),
    { from: 'now' },
  )
  host.react('published', [Published], async (tx, { data }) => void (await published(tx, data)), {
    from: 'now',
  })
  host.react('moved', [TodoMoved], async (tx, { data }) => void (await moved(tx, data)), {
    from: 'now',
  })
  return defineExtension({
    name: 'done',
    tools: [
      defineTool({
        name: 'done',
        deferred: true,
        description: `The project's Done tab, the user's record of what got done: add {kind, title, gist, text?, links?, conversation?, feature?, chain?, origin?}, update {id, title?, gist?, text?, links?, chain?, origin?, note?}, list. Landings and published pages file themselves; file the rest when you report it (an assessment's verdict, a decision taken, a settings or memory change, work closed without building), and update a landing's gist with what it means for the user. kind is one of ${KINDS.join(', ')}. gist is one line on what it means for the user. A link is {label?, url? (http/https), conversation?, path?}. note {text, conversation?} attaches what a branch added (its report's detail) to the row it belongs to; a branch never gets a row of its own. chain is the row's lineage, oldest step first, stored whole and shown beside the row: landings fill theirs; give it for a row whose work crossed into another project, from both sides' records, so it survives the other side going offline or pruning its messages. A step is {role, title?, conversation?, entry? (the step's entry in that conversation, which its link opens at: the user's message for a you step, the message call that sent a message), project? and machine? (absent for this project here), message? and key? (a cross-project message's number in that project's log and its shared key), nested? (a helper of the step before), at?}; update's chain replaces the stored one. origin is the user's own message the row came from, the one with the substance, never a later "go" or bare pick (a card answer counts when its note carries the substance): {quotes: [{conversation, entry, excerpt, project?, machine?}] (1 to 4; excerpt his exact words for this row's part, at most 200 characters; a quote from another project gives project and is stored unchecked), replies?: [{conversation, entry}] (his later replies about it, at most 20, shown only in verbose lineage)}; update's origin replaces the stored one and leaves the chain alone. A landing whose branch prompt has \`Origin: #<conversation>/<entry>\` lines gets them as its origin with the message's first 200 characters; narrow the excerpt with update.`,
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
          chain: opt(arr(step)),
          origin: opt(source),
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
                ...(args.chain !== undefined && { chain: steps(args.chain) }),
                ...(args.origin !== undefined && { origin: await origin(tx, args.origin) }),
              })
              return `Filed ${item.id} (${item.kind}): ${item.title}`
            }
            if (args.action === 'update') {
              const item = await update(tx, args.id, {
                title: args.title,
                gist: args.gist,
                text: args.text,
                links: args.links as Link[] | undefined,
                chain: args.chain as Step[] | undefined,
                origin: args.origin,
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
