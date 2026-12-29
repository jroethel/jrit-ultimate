/** The environment variables Ultimate reads, their values and where they come from. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

export type EnvGroup = 'yours' | 'starts' | 'harness' | 'secret'
/** One environment variable: what it does, who reads it, and its value right now. */
export type EnvRow = {
  name: string
  /** What it does, in plain words. */
  does: string
  /** Who reads it, and when. */
  who: string
  /** What a saved value must be, for names whose reader refuses anything else. */
  expects?: string
  /** What is used when it is not set. */
  default: string
  group: EnvGroup
  /** The value the running process sees; null when not set. A secret never carries one. */
  value: string | null
  /** The value saved in the env settings for the next start; null when none is saved. */
  saved: string | null
  /** Where the running value came from. */
  from: 'settings' | 'process' | null
  /** Whether a value is set anywhere a reader would find it, for rows whose value never travels. */
  set: boolean
  /** What needs attention, e.g. a secret saved in the env settings. */
  problem?: string
}
/** Everything the section shows. */
export type EnvView = {
  rows: EnvRow[]
  /** The settings file the env block lives in, `~`-shortened. */
  settingsPath: string
  /** True while running as a preview, whose home is thrown away with it. */
  preview: boolean
}

/** No arguments → every row. */
export const ViewAction = actionRef<null, EnvView>('env', 'view')
/** `{ name, value }` → `{ ok }`: save a value in the env settings, or remove the name with null. */
export const SetAction = actionRef<{ name: string; value: string | null }, { ok: true }>(
  'env',
  'set',
)
