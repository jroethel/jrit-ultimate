/** Published pages: the event a publish emits and the actions that list and move pages. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineEvent } from '../../shared/events.ts'
import { actionRef } from '../../shared/extension-api.ts'

/** `local` stays on this machine, `global` syncs to the user's other machines, `project` lives in the project's repo. */
export type Scope = 'local' | 'global' | 'project'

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
 * One published page: `path` is its address on this machine's pages server (`/<slug>/`, `/_global/<slug>/`,
 * `/_project/<key>/<slug>/`), `desktop` and `tailnet` its links; `published` and `updated` are epoch ms, absent on
 * pages published before they were recorded; `folder` is where its files are; `source` is the file or folder it was
 * published from, and `onDisk`, set only on the machine that published it, says whether that source still matches.
 */
export type ArtifactPage = {
  slug: string
  title: string
  scope: Scope
  pages: string[]
  path: string
  folder: string
  desktop?: string
  tailnet?: string
  published?: number
  updated?: number
  project?: string
  conversation?: number
  machine?: string
  source?: string
  onDisk?: 'same' | 'changed' | 'missing'
}

/** Every page in every scope this machine serves, newest first. */
export const ListAction = actionRef<null, { pages: ArtifactPage[] }>('artifacts', 'list')

/**
 * Moves a page between `local` and `global`, leaving a redirect at its old address; a project page moves only by
 * publishing it again from a branch.
 */
export const MoveAction = actionRef<
  { slug: string; from: 'local' | 'global'; to: 'local' | 'global' },
  { path: string }
>('artifacts', 'move')

/** Publishes the page at `path` again from its recorded source; only on the machine that published it. */
export const RefreshAction = actionRef<{ path: string }, { path: string }>('artifacts', 'refresh')
