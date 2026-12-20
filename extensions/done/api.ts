/** Done: the project's record of what got done, filed by landings, published pages and @ultimate. */
export { DoneDoc, MessageAction, ReadAction } from './refs.ts'
export type { Item, Kind, Link, Note, Origin, Quote, Reply, Step } from './refs.ts'

/** The lineage rail links a step in another project through Projects' list (without it those steps read as offline); the Artifacts tab lists pages through artifacts' actions (without it the tab shows the action's error); a to-do moved with todo-move files a row (without it none is moved); a page opens on the canvas (without it the button is hidden). */
export const wants = ['projects', 'artifacts', 'todo-move', 'canvas']
