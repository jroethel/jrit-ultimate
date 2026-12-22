/** Recall in the browser: which input is being checked. Browser-safe. */
import { docRef } from '../../shared/extension-api.ts'

export type RecallState = {
  pending?: number
  last?: number
  counted?: { since: number; messages: number; withMemory: number }
}
/**
 * Recall's bookkeeping on @ultimate's conversation: `pending`, the input entry being checked now (its bubble shimmers);
 * `last`, the newest input checked; `counted`, how many messages the lookup checked since `since` and how many got a memory.
 */
export const RecallDoc = docRef<RecallState>('recall.state')
