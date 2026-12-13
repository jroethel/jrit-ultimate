/** Published pages: the event a publish emits, for extensions that list or announce them. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineEvent } from '../../shared/events.ts'

/**
 * A page or folder was published (or published again, replacing it) as `slug` with `title` by `conversation`; `desktop`
 * is its loopback link, `tailnet` its link for the user's other devices when the tailnet mapping works.
 */
export const Published = defineEvent<{
  slug: string
  title: string
  desktop: string
  tailnet?: string
  conversation: ConversationId
}>('artifacts.published')
