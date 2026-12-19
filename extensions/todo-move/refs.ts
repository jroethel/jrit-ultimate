/** To-do moves in the browser: the action that moves an Inbox to-do to another project, and the event it leaves. Browser-safe. */
import { defineEntry } from '@earendil-works/pi-durable'
import { defineEvent } from '../../shared/events.ts'
import { actionRef } from '../../shared/extension-api.ts'

/**
 * Where a to-do went: `project` (on `machine`, absent for this machine) holds it as to-do `id`. `started` says the
 * comment reached that project's @ultimate as the user's prompt; `startError` says why it did not.
 */
export type Moved = {
  project: string
  machine?: string
  id: number
  started: boolean
  startError?: string
}

/**
 * `{ id, project, machine?, comment? }` → `Moved`: adds open to-do `id` to `project`'s Inbox with the same text and
 * owner, ticks it here once that project confirmed, tells this @ultimate in a note, and with `comment` sends that
 * project's @ultimate `About newly moved to-do #N: <comment>` as the user's prompt. Only a person's page may call it;
 * an agent's call is refused. A retry adds nothing twice.
 */
export const MoveAction = actionRef<
  { id: number; project: string; machine?: string; comment?: string },
  Moved
>('todo-move', 'move')

/**
 * To-do `from` here, reading `text`, moved to `project` (on `machine`) as its to-do `id`; `url` is that instance's
 * address. Emitted in the commit that tells @ultimate, after that project confirmed the to-do.
 */
export const TodoMoved = defineEvent<{
  from: number
  text: string
  project: string
  machine?: string
  id: number
  url: string
}>('todo-move.moved')

/** The note @ultimate reads with its next input: which to-do left for which project, and under which id there. */
export const MovedEntry = defineEntry<{
  from: number
  project: string
  machine?: string
  id: number
}>('todo-move.note')
