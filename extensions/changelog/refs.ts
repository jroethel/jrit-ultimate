/** Changelog in the browser: the page, and which entries the user has not seen. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** `null` → the ids of the entries the user has not seen. */
export const UnreadAction = actionRef<null, { ids: string[] }>('changelog', 'unread')

/** `null` → the page as one self-contained document, and the ids of the entries marked New in it. */
export const PageAction = actionRef<null, { html: string; fresh: string[] }>('changelog', 'page')

/**
 * `{ ids }`, from `page` → how many it marked as seen, for every project on this machine. Only a person's call marks
 * any: an agent that opens the tab leaves the user's count alone.
 */
export const SeenAction = actionRef<{ ids: string[] }, { seen: number }>('changelog', 'seen')
