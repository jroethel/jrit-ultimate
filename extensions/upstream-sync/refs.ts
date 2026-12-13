/** Upstream sync in the browser: its settings, last status and the actions behind the panel and Inbox item. */
import { actionRef } from '../../shared/extension-api.ts'

export type Freshness = 'latest' | 'quiet' | '24h' | '48h'
/** One check run in the scratch worktree; `timeout` in seconds, `retry` extra attempts. */
export type Check = { command: string; timeout: number; retry?: number }

/** The shared preferences, `upstreamSync` in the user settings (`~/.ultimate/settings.json`). */
export type Prefs = {
  autoMerge: boolean
  autoRestart: boolean
  freshness: Freshness
  timeZone: string
  /** Retries after a failed fetch before the sync is refused. */
  fetchRetries: number
  /** Seconds between fetch retries. */
  fetchRetryDelay: number
}

/**
 * This machine's `~/.ultimate/operations/upstream/host.json`: `enabled` (default true), `at` the daily time `HH:MM`
 * in `timeZone` (default `01:00`), `project` the project whose Ultimate runs the sync (default the clone).
 */
export type HostFile = { enabled?: boolean; at?: string; project?: string }

/** The sync's states, as `status.json` records them. */
export type State =
  | 'current'
  | 'pending'
  | 'skipped'
  | 'waiting'
  | 'retrying'
  | 'checking'
  | 'conflict'
  | 'failed'
  | 'merged'
  | 'refused'

/** The last check's result, `status.json` in the state folder. */
export type Status = {
  state: State
  checkedAt: string
  message: string
  mode: 'auto-merge' | 'ask'
  freshness: Freshness
  base?: string
  target?: string
  targetDate?: string
  count?: number
  layers?: string[]
  /** The `migrations/*.md` guides the range adds: such a range merges only on approve and never restarts the host by itself. */
  migrations?: string[]
  subjects?: string[]
  merge?: string
  conflicts?: string[]
  restart?: boolean
  log?: string
  /** In `checking`: the check running now, `install`, `check` or `test`. */
  step?: string
  /** In `retrying`: the state and message before the failed fetch, which the retry carries on from. */
  retryOf?: { state: State; message: string }
}

/** A message for @ultimate: `text` starts `upstream-sync <state>:`; `id` dedupes its submission. */
export type Message = { id: string; text: string }

/** Everything the panel shows. */
export type SyncState = Prefs & {
  /** The daily time on this machine, `HH:MM` in `timeZone`. */
  at: string
  /** host.json `enabled`: whether this machine syncs at all. */
  enabled: boolean
  /** host.json `project`, when set. */
  project?: string
  /** Why this process runs no passes (off on this machine, another project runs it, no upstream remote), if so. */
  inactive?: string
  status: Status | null
  /** In `conflict`: the scratch merge is resolved and committed, so approve can land it. */
  resolved: boolean
  /** Flags written by actions and not yet picked up by a pass. */
  queued: string[]
}

/** The shared preferences one `set` may change. */
export type Patch = Partial<
  Pick<Prefs, 'autoMerge' | 'autoRestart' | 'freshness' | 'fetchRetries' | 'fetchRetryDelay'>
>

/** No arguments → the settings, this machine's host.json values, the last status and the queued flags. */
export const StateAction = actionRef<null, SyncState>('upstream-sync', 'state')
/** Writes the given `upstreamSync` keys to the user settings; fetchRetries 0–24, fetchRetryDelay 60–86400 s. */
export const SetAction = actionRef<Patch, SyncState>('upstream-sync', 'set')
/** Writes this machine's host.json `enabled` and/or `at` (`HH:MM`). */
export const HostAction = actionRef<{ enabled?: boolean; at?: string }, SyncState>(
  'upstream-sync',
  'host',
)
/** Checks now instead of at the daily time; the next pass (within 30 s) picks it up. */
export const CheckAction = actionRef<null, SyncState>('upstream-sync', 'check')
/** Merges the pending range, or lands a resolved conflict, after the checks pass. */
export const ApproveAction = actionRef<null, SyncState>('upstream-sync', 'approve')
/** Skips the pending, conflicting or failed range; the next check reports only newer commits. */
export const SkipAction = actionRef<null, SyncState>('upstream-sync', 'skip')
