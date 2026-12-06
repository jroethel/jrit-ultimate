/** Retract's settings in the browser: how long a send waits, and how long its Retract row stays. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/**
 * Milliseconds a send waits before it reaches the server, and the Retract row stays after it went; `confirm`: whether
 * retracting from a message asks first with a preview (default true).
 */
export type RetractSettings = { sendDelayMs: number; windowMs: number; confirm: boolean }

/** No arguments → the settings, defaults filled in. */
export const GetAction = actionRef<null, RetractSettings>('retract', 'get')
/** Some of the settings → all of them after saving those to `~/.ultimate/settings.json`. */
export const SetAction = actionRef<Partial<RetractSettings>, RetractSettings>('retract', 'set')
