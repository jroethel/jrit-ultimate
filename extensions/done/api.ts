/** Done: the project's record of what got done, filed by landings, published pages and @ultimate. */
export { DoneDoc, ReadAction } from './refs.ts'
export type { Item, Kind, Link, Note, Step } from './refs.ts'

/** The lineage rail links a step in another project through Projects' list; without it those steps read as offline. */
export const wants = ['projects']
