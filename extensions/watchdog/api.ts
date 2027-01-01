/** Watchdog: the failed runs it reported, newest first, for other extensions to summarize, and a point that lets one extension recover a failed run. */
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'
import type { Failure } from './refs.ts'

/** A reported failure and when its run failed (epoch ms). */
export type ReportedFailure = Failure & { at: number }

export interface WatchdogService {
  /** The last 20 reported failures whose run failed at or after `since` (epoch ms), newest first. */
  failures(since: number): Promise<ReportedFailure[]>
}
/** Reported failures; `want` it, since watchdog is optional. */
export const WatchdogApi = defineApi<WatchdogService>()('watchdog')

/**
 * A provider that counts as out until `until` (epoch ms): the reset its usage limit names or, when a run only got errors
 * from it for six minutes and none named a reset, 30 minutes after that run failed.
 */
export type ProviderOut = { provider: string; until: number }

export interface RecoverService {
  /**
   * Called inside the commit that handles a failed run of conversation `id` with `error`, before watchdog decides to
   * retry or report. Return true after changing the conversation so that a new run can succeed, such as moving it to
   * another model; watchdog then continues the run at once, or restarts it from its input when it had only read. `out` is
   * the provider the run failed on, when it counts as out; one input gets that without a named reset at most once, so
   * two failing providers never pass a run back and forth.
   */
  recover(tx: Tx, id: ConversationId, error: string, out?: ProviderOut): Promise<boolean>
}
/** Recovery of a failed run; one extension implements it, and watchdog `want`s it. */
export const Recover = defineApi<RecoverService>()('watchdog.recover')
