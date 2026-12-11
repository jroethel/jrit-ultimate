/** Usage limits in the browser: the latest reading of each subscription's usage windows. Browser-safe. */
import { docRef } from '../../shared/extension-api.ts'

/** One usage window: its share used (0–100), its length (`seven_day`, `five_hour`, …) and when it resets (ms). */
export type Window = { name: string; used: number; resetsAt?: number; limited?: true }

/**
 * A subscription's latest reading (`at`, ms), with its plan when known. `error` names why the last refresh failed (a
 * fixed phrase or an HTTP status, never provider text); the windows are then those of the last good reading.
 */
export type Reading = { at: number; plan?: string; windows: Window[]; error?: string }

/** A window's share used (0–100) at a reading's time (ms). */
export type Sample = { at: number; used: number }

/** The last hour of a window's samples, at most one per 5 minutes; dropped when `resetsAt` changes. */
export type Ring = { resetsAt?: number; points: Sample[] }

/**
 * On conversation 1: the latest reading per provider (`claude-code`, `openai-codex`, `zai`), when Codex and Z.AI were
 * last asked (ms), and each provider's recent samples per window name (`samples`, absent in older documents).
 */
export type LimitsState = {
  readings: Record<string, Reading>
  codexAskedAt?: number
  zaiAskedAt?: number
  samples?: Record<string, Record<string, Ring>>
}

/** On conversation 1: the latest usage reading of each subscription. */
export const LimitsDoc = docRef<LimitsState>('limits.state')
