/** To-do moves: the user sends an Inbox to-do to another project's Ultimate, optionally starting it there. */
export { MoveAction, MovedEntry, TodoMoved } from './refs.ts'
export type { Moved } from './refs.ts'

/** The move dialog lists the projects through Projects' list; without it the dialog says so and moves nothing. */
export const wants = ['projects']
