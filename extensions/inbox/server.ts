import { int, obj, opt, str } from '@earendil-works/pi-schema'
import { Concluded, ConversationsApi, Thread } from '../conversations/api.ts'
import { strEnum } from '../../lib/schema.ts'
import {
  defineDoc,
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  InboxDoc as QueuedInputs,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, JsonObject, SubmissionId, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import {
  clearV2MigrationMarker,
  formatV2MigrationTodo,
  V2_MIGRATION_DOC_KIND,
  type V2MigrationSummary,
} from '../../lib/v2-migration.ts'
import { NoticeEvent } from '../../shared/events.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Standing } from '../subagents/api.ts'
import { RunFailed } from './api.ts'
import { AddAction, InboxDoc, DoneAction } from './refs.ts'
import type { Item } from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export const DONE_LIMIT = 50
const TODO_CHARS = 300
const KEY_CHARS = 200
export const KEY_LIMIT = 500

export const Inbox = defineDoc<{ next: number; items: Item[] }>({
  kind: InboxDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 2,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ next: 1, items: [] }),
  migrate: (value) => ({
    next: value.next as number,
    items: (value.items as JsonObject[]).map((item) => ({ kind: 'todo', ...item }) as Item),
  }),
})
export const V2MigrationRecorded = defineDoc<{
  recorded?: true
  summary?: V2MigrationSummary
}>({
  kind: V2_MIGRATION_DOC_KIND,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
type SentItem = Pick<Item, 'id' | 'text' | 'owner'>
const LastOpenListCommittedWithInput = defineDoc<{
  sent?: SentItem[]
  headOrWritePlacingIt?: number
}>({
  kind: 'todos.seen',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
const OldestFirstIdempotencyReceipts = defineDoc<{ keys: { key: string; item: Item }[] }>({
  kind: 'inbox.keys',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ keys: [] }),
})
export const docs = [Inbox, V2MigrationRecorded, OldestFirstIdempotencyReceipts]

const OWNERS = ['user', 'ultimate'] as const

export const reloadOnSettings = true

async function todoChars(host: Pick<ExtensionHost, 'userHome' | 'projectSettings'>) {
  const setting = (settings: JsonObject) => (settings.inbox as JsonObject | undefined)?.todoChars
  const value =
    setting(await host.projectSettings()) ??
    setting(await readSettings(userSettingsPath(host.userHome))) ??
    TODO_CHARS
  if (!Number.isSafeInteger(value) || (value as number) < 1)
    throw new Error(
      `Invalid inbox.todoChars ${JSON.stringify(value)}: expected a whole number ≥ 1, such as 500`,
    )
  return value as number
}

const checkedText = (text: unknown, chars: number): string => {
  if (typeof text !== 'string' || !text.trim()) throw new Error('text must be nonempty')
  if (text.trim().length > chars)
    throw new Error(
      `text must be at most ${chars} characters; inbox.todoChars in settings raises it`,
    )
  return text.trim()
}

export async function add(
  tx: Tx,
  text: unknown,
  owner: unknown,
  key?: unknown,
  chars = TODO_CHARS,
): Promise<Item> {
  if (key !== undefined && key !== null) {
    if (typeof key !== 'string' || !key || key.length > KEY_CHARS)
      throw new Error(`key must be a nonempty string of at most ${KEY_CHARS} characters`)
    const receipts = await tx.doc(OldestFirstIdempotencyReceipts, ROOT_CONVERSATION_ID)
    const known = receipts.keys.find((receipt) => receipt.key === key)
    if (known) {
      const current = (await tx.doc(Inbox, ROOT_CONVERSATION_ID)).items.find(
        (item) => item.id === known.item.id,
      )
      return copyBeyondTransaction(current ?? known.item)
    }
    const item = await add(tx, text, owner, undefined, chars)
    receipts.keys.push({ key, item: copyBeyondTransaction(item) })
    receipts.keys.splice(0, receipts.keys.length - KEY_LIMIT)
    return item
  }
  const trimmed = checkedText(text, chars)
  if (!OWNERS.includes(owner as Item['owner']))
    throw new Error("owner must be 'user' or 'ultimate'")
  return append(tx, { kind: 'todo', text: trimmed, owner: owner as Item['owner'] })
}

export async function append(
  tx: Tx,
  item: Pick<Item, 'kind' | 'text' | 'owner' | 'conversation'>,
): Promise<Item> {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const added: Item = { ...item, id: inbox.next++, at: Date.now() }
  inbox.items.push(added)
  return copyBeyondTransaction(added)
}

const copyBeyondTransaction = (item: Item): Item => ({ ...item })

export async function notice(tx: Tx, text: string) {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const sameNoticeStillOpen = inbox.items.some(
    (item) => item.kind === 'notice' && item.done === undefined && item.text === text,
  )
  if (!sameNoticeStillOpen) await append(tx, { kind: 'notice', text, owner: 'user' })
}

export async function mark(tx: Tx, id: unknown) {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const item = inbox.items.find((candidate) => candidate.id === id)
  if (!item) throw new Error(`No inbox item ${String(id)}`)
  item.done ??= Date.now()
  const olderDoneIds = new Set(
    inbox.items
      .filter((candidate) => candidate.done !== undefined)
      .toSorted((a, b) => b.done! - a.done!)
      .slice(DONE_LIMIT)
      .map((candidate) => candidate.id),
  )
  inbox.items = inbox.items.filter((candidate) => !olderDoneIds.has(candidate.id))
  return copyBeyondTransaction(item)
}

export async function update(tx: Tx, id: unknown, text: unknown, chars = TODO_CHARS) {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const item = inbox.items.find((candidate) => candidate.id === id && candidate.kind === 'todo')
  if (!item) throw new Error(`No to-do ${String(id)}`)
  if (item.done !== undefined) throw new Error(`To-do ${item.id} is already done`)
  item.text = checkedText(text, chars)
  return copyBeyondTransaction(item)
}

async function closeFailuresOfConcluded(tx: Tx, concluded: Set<ConversationId>) {
  const open = (await tx.doc(Inbox, ROOT_CONVERSATION_ID)).items
    .filter((item) => item.kind === 'failure' && item.done === undefined)
    .map(copyBeyondTransaction)
  for (const { id, conversation } of open) {
    let at = conversation
    while (at !== undefined && !concluded.has(at))
      at = (await tx.conversation(at))?.owner?.conversationId
    if (at !== undefined) await mark(tx, id)
  }
}

const openTodos = ({ items }: { items: readonly Item[] }): SentItem[] =>
  items
    .filter((item) => item.kind === 'todo' && item.done === undefined)
    .map(({ id, text, owner }) => ({ id, text, owner }))

const line = (item: SentItem) => `- ${item.id}: ${item.text}`
export function listText(open: readonly SentItem[]) {
  if (!open.length) return undefined
  const mine = open.filter((item) => item.owner === 'ultimate')
  const theirs = open.filter((item) => item.owner === 'user')
  return [
    ...(mine.length ? ['Yours:', ...mine.map(line)] : []),
    ...(theirs.length ? ["The user's:", ...theirs.map(line)] : []),
  ].join('\n')
}

function changesText(sent: readonly SentItem[], open: readonly SentItem[]) {
  const before = new Map(sent.map((item) => [item.id, item.text]))
  const now = new Set(open.map((item) => item.id))
  const groups = {
    Added: open.filter((item) => !before.has(item.id)),
    Changed: open.filter((item) => before.has(item.id) && before.get(item.id) !== item.text),
    Closed: sent.filter((item) => !now.has(item.id)),
  }
  const lines = Object.entries(groups).flatMap(([name, items]) =>
    items.map((item) => `- ${name} ${item.id} (${item.owner}): ${item.text}`),
  )
  if (!lines.length) return undefined
  return `To-do changes only, the rest is as you last heard it (${open.length} open; todo list shows all):\n${lines.join('\n')}`
}

export async function noteFor(tx: Tx, conversationId: ConversationId, now: number) {
  const open = openTodos(await tx.doc(Inbox, ROOT_CONVERSATION_ID))
  const seen = await tx.doc(LastOpenListCommittedWithInput, conversationId)
  const head = (await tx.latestHeadMarker(conversationId))?.id
  const headMovesBeforeInput = (await tx.doc(QueuedInputs, conversationId)).items.findLast(
    (item) => item.mode === 'write' && item.entry.head !== undefined,
  )?.id
  const sentAt = seen.headOrWritePlacingIt
  const cutSinceSent =
    headMovesBeforeInput !== undefined ||
    sentAt === undefined ||
    ((head ?? 0) !== sentAt && (await tx.submission(sentAt as SubmissionId))?.entry !== head)
  const sent = seen.sent ?? []
  if (!open.length && !sent.length) return undefined
  const list = listText(open)
  const content =
    list === undefined
      ? 'No to-dos are open.'
      : seen.sent && !cutSinceSent
        ? changesText(sent, open)
        : `Open to-dos (todo tool: done when finished):\n${list}`
  if (content === undefined) return undefined
  Object.assign(seen, { sent: open, headOrWritePlacingIt: headMovesBeforeInput ?? head ?? 0 })
  return {
    entries: [
      {
        kind: 'todos.note',
        data: { open: open.length },
        model: [{ role: 'user' as const, content, timestamp: now }],
      },
    ],
  }
}

const field = (args: unknown, name: string) =>
  args && typeof args === 'object' ? (args as Record<string, unknown>)[name] : undefined

export const actions = {
  add: implementAction(AddAction, async (args, { host }) => {
    const chars = await todoChars(host)
    return host
      .harness()
      .commit(
        (tx) => add(tx, field(args, 'text'), field(args, 'owner'), field(args, 'key'), chars),
        context,
      )
  }),
  done: implementAction(DoneAction, (args, { host }) =>
    host.harness().commit((tx) => mark(tx, field(args, 'id')), context),
  ),
}

const callerIsUltimate = async (tx: Tx, id: ConversationId) =>
  (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate ===
  ((await tx.doc(Thread, id)).root ?? id)

export default async function inboxExtension(host: ExtensionHost) {
  const chars = await todoChars(host)
  host.onOpen(async () => {
    const summary = host.v2Migration()
    if (!summary) return
    await host.harness().commit(async (tx) => {
      const state = await tx.doc(V2MigrationRecorded, ROOT_CONVERSATION_ID)
      if (state.recorded) return
      await add(tx, formatV2MigrationTodo(summary), 'ultimate', undefined, chars)
      state.recorded = true
      state.summary = summary
    }, context)
    await clearV2MigrationMarker(host.home)
  })
  const closeConcluded = async (tx: Tx) =>
    closeFailuresOfConcluded(tx, await host.need(ConversationsApi).concludedIn(tx))
  host.react('notices', [NoticeEvent], (tx, { data }) => notice(tx, data.message), {
    from: 'now',
  })
  host.react('failures', [RunFailed], async (tx, { data }) => {
    await append(tx, {
      kind: 'failure',
      text: data.text,
      owner: data.owner,
      conversation: data.conversation,
    })
    await closeConcluded(tx)
  })
  host.react('concluded', [Concluded], closeConcluded, { from: 'now' })
  host.onOpen(async () => {
    const inbox = await host.harness().snapshot(Inbox, ROOT_CONVERSATION_ID, context)
    if (inbox) await host.harness().commit(closeConcluded, context)
  })
  return defineExtension({
    name: 'inbox',
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.10.0 — patched transactional beforeInput hook.
        beforeInput: async function cachePreservingInputNote(_input, { tx, conversationId }) {
          return (await callerIsUltimate(tx, conversationId))
            ? noteFor(tx, conversationId, Date.now())
            : undefined
        },
      }),
    ],
    tools: [
      defineTool({
        name: 'todo',
        deferred: true,
        description: `The project's to-dos on the inbox, owned by you ('ultimate') or the user ('user'): add {text, owner}, done {id}, update {id, text} for an open one, list. text is one line of at most ${chars} characters; keep detail elsewhere. Keep open loops here, not in codemode store; the user sees and ticks them on the Inbox beside their open questions, so never add a to-do for a question. Other projects read the inbox with ultimate.doc('todos', 1, {project}) and ask you to add through message {to: 'project:<name>'}.`,
        parameters: obj({
          action: strEnum(['add', 'done', 'list', 'update']),
          text: opt(str()),
          owner: opt(strEnum(['user', 'ultimate'])),
          id: opt(int({ minimum: 1 })),
        }),
        execute: async function executeOnceWithoutReplay(args, api, ctx) {
          const text = await api.commit(async (tx) => {
            if (!(await callerIsUltimate(tx, api.conversationId)))
              throw new Error(
                'Only @ultimate keeps the to-dos; ask @ultimate to add one (message, reply: false).',
              )
            if (args.action === 'add') {
              const todo = await add(tx, args.text, args.owner, undefined, chars)
              return `Added ${todo.id} for ${todo.owner}: ${todo.text}`
            }
            if (args.action === 'done') {
              const todo = await mark(tx, args.id)
              return `Done ${todo.id}: ${todo.text}`
            }
            if (args.action === 'update') {
              const todo = await update(tx, args.id, args.text, chars)
              return `Updated ${todo.id}: ${todo.text}`
            }
            return (
              listText(openTodos(await tx.doc(Inbox, ROOT_CONVERSATION_ID))) ?? 'No open to-dos.'
            )
          }, ctx)
          return { output: [{ type: 'text', text }] }
        },
      }),
    ],
  })
}
