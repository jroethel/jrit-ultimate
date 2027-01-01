/** Published pages: the event a publish emits and the actions that list, move, keep and delete pages. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineEvent } from '../../shared/events.ts'
import { actionRef } from '../../shared/extension-api.ts'

/** `local` stays on this machine, `global` syncs to the user's other machines, `project` lives in the project's repo. */
export type Scope = 'local' | 'global' | 'project'

/**
 * Where a reference points: the page stored in `scope` as `slug`, in the project whose origin is `repo`
 * (`github.com/owner/name`, or `local/<key>` without a GitHub origin), or on one machine for a local page. `machineId`
 * is random; `machine`, its hostname, is left out of a reference committed to a project.
 */
export type Ref =
  | { scope: 'project'; repo: string; slug: string }
  | { scope: 'local'; machineId: string; machine?: string; slug: string }
  | { scope: 'global'; slug: string }

/**
 * A page or folder was published (or published again, replacing it) as `slug` with `title` by `conversation`; `desktop`
 * is its loopback link, `tailnet` its link for the user's other devices when the tailnet mapping works; `scope` is
 * absent on pages published before scopes, which are local.
 */
export const Published = defineEvent<{
  slug: string
  title: string
  desktop: string
  tailnet?: string
  conversation: ConversationId
  scope?: Scope
}>('artifacts.published')

/**
 * One published page: `scope` is where its one copy exists, `available` every scope that lists and serves it (its own
 * and each scope holding a reference to it), `addresses` its address in each of them; `path` is its address where it
 * exists (`/<slug>/`, `/_global/<slug>/`, `/_project/<key>/<slug>/`), `desktop` and `tailnet` its links; `published`
 * and `updated` are epoch ms, absent on pages published before they were recorded; `folder` is where its files are;
 * `source` is the file or folder it was published from, and `onDisk`, set only on the machine that published it, says
 * whether that source still matches. `unavailable` says why a reference found here points at a copy this machine does
 * not have (its project is not checked out, it is local to another machine); such a page has no files. `kept` marks a
 * page that exists in `local` and never expires; `expires` is when any other such page moves to the trash. `walled` marks
 * a page that came from another machine: it is served so that it reads no other page and keeps nothing in the browser.
 */
export type ArtifactPage = {
  slug: string
  title: string
  scope: Scope
  available: Scope[]
  addresses: Partial<Record<Scope, string>>
  unavailable?: string
  pages: string[]
  path: string
  folder: string
  desktop?: string
  tailnet?: string
  published?: number
  updated?: number
  project?: string
  repo?: string
  conversation?: number
  machine?: string
  source?: string
  onDisk?: 'same' | 'changed' | 'missing'
  kept?: boolean
  expires?: number
  walled?: boolean
}

/** When and why a page went, and until when the trash holds its files; after that only its record is left. */
export type Gone = { at: number; why: 'deleted' | 'expired'; until: number }

/** A deleted or expired page: `id` names this copy, restorable until `gone.until`. */
export type TrashedPage = Pick<ArtifactPage, 'slug' | 'title' | 'path'> & {
  id: string
  scope: 'local' | 'global'
  gone: Gone
}

/**
 * Every page in every scope this machine serves, newest first; every deleted or expired page; and after how many days
 * without a publish a local page expires (`null`: never).
 */
export const ListAction = actionRef<
  null,
  { pages: ArtifactPage[]; trash: TrashedPage[]; expireDays: number | null }
>('artifacts', 'list')

/** Marks the local page `slug` as kept, so it never expires, or takes the mark off. */
export const KeepAction = actionRef<{ slug: string; keep: boolean }, null>('artifacts', 'keep')

/**
 * Moves the copy of a local or global page to the trash and returns its `id` there; its source file is never touched.
 * References to it stay: they are not listed and their addresses say the page is gone, until it is restored.
 */
export const DeleteAction = actionRef<{ slug: string; scope: 'local' | 'global' }, { id: string }>(
  'artifacts',
  'delete',
)

/** Puts the page `id` from the trash back at its address; its days start again. */
export const RestoreAction = actionRef<{ id: string; scope: 'local' | 'global' }, null>(
  'artifacts',
  'restore',
)

/**
 * Moves the copy of the page at `path` to `to`; its old place keeps a reference, so every address it had keeps working.
 * A write into a project checkout is committed there on its current branch (never pushed). Returns its new `path`.
 */
export const MoveAction = actionRef<{ path: string; to: Scope }, { path: string }>(
  'artifacts',
  'move',
)

/**
 * Makes the page at `path` available in exactly the scopes `in`, which include the one it exists in: an added scope gets
 * a reference, a removed one a redirect to where the page exists. Project writes are committed as in `MoveAction`.
 */
export const AvailableAction = actionRef<{ path: string; in: Scope[] }, { path: string }>(
  'artifacts',
  'available',
)

/** Publishes the page at `path` again from its recorded source; only on the machine that published it. */
export const RefreshAction = actionRef<{ path: string }, { path: string }>('artifacts', 'refresh')
