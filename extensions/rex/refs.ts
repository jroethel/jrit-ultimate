/** Rex in the browser: the terminal sessions of the Rex server on this machine, one screen, and typing into it. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** One Rex session: its id (`session:<uuid>`) and its label. */
export type RexSession = { id: string; label: string }

/** `setup` when the `rex` CLI is missing or its server does not answer, with what to do. */
export type RexSessions =
  | { status: 'ok'; sessions: RexSession[] }
  | { status: 'setup'; reason: string }

/** A session's screen as text with SGR colour sequences, its last lines when there is scrollback. */
export type RexScreen = { vt: string }

/** No arguments → the sessions, in Rex's order. */
export const SessionsAction = actionRef<null, RexSessions>('rex', 'sessions')

/** `{ session }` (an id from `sessions`) → the screen of its focused terminal. */
export const ScreenAction = actionRef<{ session: string }, RexScreen>('rex', 'screen')

/**
 * Types into a session's focused terminal: `text` exactly as given, or `keys` in Rex's key syntax (`enter`, `ctrl+c`,
 * `shift+tab`). User-only: an agent types with `rex send` in bash, where the transcript shows it.
 */
export const SendAction = actionRef<{ session: string; text?: string; keys?: string[] }, null>(
  'rex',
  'send',
)
