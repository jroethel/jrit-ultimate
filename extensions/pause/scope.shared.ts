import type { PauseDocState } from './refs.ts'

export const holdsHost = (doc: Pick<PauseDocState, 'paused' | 'manual' | 'held'>) =>
  doc.paused && (doc.manual === true || !doc.held?.length)
