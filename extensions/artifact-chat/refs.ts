/** Talking about a published page: who can get it, sending it, and what was sent. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

/** A running project, on this machine without `machine`; without `project`, this one. */
export type Place = { project?: string; machine?: string }

/**
 * Who can read what an agent there commits: `none` has no GitHub repository, `internal` is open to an organisation,
 * and `unknown` means GitHub did not say, which is never the same as private.
 */
export type Reach = 'public' | 'private' | 'internal' | 'none' | 'unknown'

/** An open conversation a page can go to: a standing agent (`title` is its `@name`) or a branch. */
export type Recipient = {
  id: ConversationId
  title: string
  kind: 'agent' | 'branch'
  busy: boolean
}

/** Who can get a page in one project; `warn` when it comes from another project and may become public there. */
export type Recipients = { recipients: Recipient[]; reach: Reach; warn: boolean }

/** `{ path, project?, machine? }` → the agents and open branches there that the page at `path` can be sent to. */
export const RecipientsAction = actionRef<{ path: string } & Place, Recipients>(
  'artifact-chat',
  'recipients',
)

/**
 * `{ path }` → what a side chat in this project is told about the page: `title`, and `text`, the reference its first
 * message ends with.
 */
export const ReferenceAction = actionRef<{ path: string }, { title: string; text: string }>(
  'artifact-chat',
  'reference',
)

/**
 * `{ path, conversation, text, project?, machine? }` → `{ unlisted? }`: sends `text` with a reference to the page to that
 * conversation as the user's own message, and records it. A busy agent reads it after its current run. Only a
 * person's page may call it. Refused when the conversation has ended, or cannot reach the page. `unlisted` says why a
 * message that did go out is not in the page's list.
 */
export const SendAction = actionRef<
  { path: string; conversation: ConversationId; text: string } & Place,
  { unlisted?: string }
>('artifact-chat', 'send')

/** `{ path, thread, text }` → null: records that thread `thread` of this project, opened with `text`, is about the page. */
export const StartedAction = actionRef<
  { path: string; thread: ConversationId; text: string },
  null
>('artifact-chat', 'started')

/** One side chat or sent message about the page at `path`: the conversation it is in, and the user's words, cut. */
export type Sent = {
  path: string
  kind: 'side-chat' | 'message'
  conversation: ConversationId
  to: string
  text: string
  at: number
} & Place

/** What was sent from this project about published pages, oldest first, on conversation 1. */
export const SentDoc = docRef<{ sent: Sent[] }>('artifact-chat.sent')
