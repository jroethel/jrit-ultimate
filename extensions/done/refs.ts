/** Done in the browser: the project's record of what got done, its kinds, links and branch notes. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

/** landed, assessment, artefact (a published page), decision, settings (or memory), closed (without building). */
export type Kind = 'landed' | 'assessment' | 'artefact' | 'decision' | 'settings' | 'closed'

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
 * log and the key both sides share; `nested` marks a helper of the step before it (a branch's reviewer); `at` is epoch
 * ms.
 */
export type Step = {
  project?: string
  machine?: string
  conversation?: ConversationId
  role: string
  title?: string
  message?: number
  key?: string
  nested?: boolean
  at?: number
}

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
