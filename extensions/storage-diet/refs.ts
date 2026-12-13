/** Storage diet in the browser and in scripts: the prune of tool-result images in long-concluded conversations. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** What one prune found, and removed when `applied`: per conversation, the images in tool results and their base64 bytes. */
export type PruneReport = {
  days: number
  applied: boolean
  images: number
  bytes: number
  conversations: { id: number; images: number; bytes: number }[]
}

/**
 * `{ apply?: boolean }` → the report. Without `apply: true` it is a dry run that changes nothing. Applied, each image
 * in a tool result of a conversation concluded longer than the `storageDiet.days` setting becomes a text line; this
 * cannot be undone.
 */
export const PruneAction = actionRef<{ apply?: boolean }, PruneReport>('storage-diet', 'prune')
