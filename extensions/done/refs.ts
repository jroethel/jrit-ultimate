/** Done in the browser: the project's record of what got done, its kinds, links and branch notes. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

/**
 * landed, assessment, artefact (a published page), decision, settings (or memory), closed (without building), moved (a
 * to-do the user moved to another project).
 */
export type Kind =
  | 'landed'
  | 'assessment'
  | 'artefact'
  | 'decision'
  | 'settings'
  | 'closed'
  | 'moved'

/**
 * A link on a row: an `http(s)` `url` (with the page's `tailnet` address when it has one), a `conversation`, or a file
 * `path`; `label` names it, else the UI does.
 */
export type Link = {
  label?: string
  url?: string
  tailnet?: string
  conversation?: ConversationId
  path?: string
}

/** What a branch added to a row: shown as collapsible more detail inside it, never as a row of its own. */
export type Note = { conversation?: ConversationId; text: string; at: number }

/**
 * One step in a row's lineage, oldest first: who asked or did what on the way to the row. `project` and `machine` are
 * absent for this project on this machine. `role` names the step (`you`, `@ultimate`, `coordinator`, `reviewer`,
 * `message`, `answer`, `landed`); `message` and `key` identify a cross-project message by its number in that project's
 * log and the key both sides share; `entry` is the step's own entry in `conversation` (the user's message for `you`, a
 * sent message's tool call), which its link opens at; `nested` marks a helper of the step before it (a branch's
 * reviewer); `at` is epoch ms.
 */
export type Step = {
  project?: string
  machine?: string
  conversation?: ConversationId
  entry?: number
  role: string
  title?: string
  message?: number
  key?: string
  nested?: boolean
  at?: number
}

/**
 * A span of the user's own message a row came from: `excerpt` is his exact words (at most 200 characters), `at`
 * the message's time. `project` and `machine` are absent for this project here; a quote from another project is
 * stored as given, unchecked. Two spans of one message are two quotes with the same `entry`.
 */
export type Quote = {
  conversation: ConversationId
  entry: number
  excerpt: string
  at?: number
  project?: string
  machine?: string
}

/** One of his later replies about the row (a "go", a card answer), in this project. */
export type Reply = { conversation: ConversationId; entry: number; at: number }

/** Where a row came from: up to 4 `quotes` of his messages, and up to 20 later `replies`. */
export type Origin = { quotes: Quote[]; replies?: Reply[] }

/**
 * One row. `gist` is one line on what it means for the user, `text` the full Markdown. A landing carries its range
 * (`base`, `sha`, `commits` count, the first ten `subjects`); an artefact its `slug`. `at` is epoch ms (a re-published
 * page's latest publish).
 */
export type Item = {
  id: number
  kind: Kind
  title: string
  gist?: string
  text?: string
  feature?: string
  links: Link[]
  notes: Note[]
  conversation?: ConversationId
  at: number
  read: boolean
  slug?: string
  /** Its stored lineage; absent on rows filed before chains, and where nobody recorded one. */
  chain?: Step[]
  /** The user's message it came from; absent where nobody recorded one. */
  origin?: Origin
  landing?: {
    base: string
    sha: string
    commits: number
    subjects: string[]
    pushed?: string
  }
}

/** `{ next, items }` on conversation 1, oldest first, capped at the newest 1000 by `at`. */
export const DoneDoc = docRef<{ next: number; items: Item[] }>('done')

/** `{ id }` → the row, marked read; `{ all: true }` → how many rows it marked read. */
export const ReadAction = actionRef<{ id?: number; all?: boolean }, { read: number }>(
  'done',
  'read',
)

/** How much of his later talk the lineage rail shows: `concise` hides his replies, `verbose` lists them closed. */
export type Verbosity = 'concise' | 'verbose'

/**
 * Done's own settings, `done` in the user settings (`~/.ultimate/settings.json`): `lineage` (default `concise`). `{}`
 * reads them; a field sets it.
 */
export const SettingsAction = actionRef<{ lineage?: Verbosity }, { lineage: Verbosity }>(
  'done',
  'settings',
)

/** `{ conversation, entry }` → the whole text of one of his messages in this project, read live and never stored. */
export const MessageAction = actionRef<
  { conversation: number; entry: number },
  { text: string; at: number }
>('done', 'message')
