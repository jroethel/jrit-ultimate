/** What the harness does to agents by itself: the hooks, their settings and their use. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

export type ControlId = 'checklist' | 'memoryLookup' | 'wakeNote' | 'compactionNudge' | 'keepWarm'
export type Values = { on?: boolean; text?: string; percent?: number }
/** One of the user's own hooks. */
export type Control = {
  id: ControlId
  value: Values
  builtIn: Values
  /** The layer in force: the built-in setting, `~/.ultimate/settings.json` or this project's `.ultimate/settings.json`. */
  from: 'default' | 'user' | 'project'
  /** A setting that cannot be used, and what happens instead. */
  problem?: string
  /** Why it does nothing at the moment although it is on. */
  idle?: string
  /** This project's automation was changed in the Automations tab and differs from the setting. */
  changedInAutomations?: boolean
  /** Epoch ms of the last recorded use; null when none is recorded. */
  lastUsed: number | null
}
/** How often the memory lookup added a memory: activity, not proof that it helps. */
export type LookupUse = {
  now?: { since: number; messages: number; withMemory: number }
  before?: { at: string; messages: number; withMemory: number; source: string }
}
/** Everything else, as a `hooks.json` describes it. */
export type Described = {
  name: string
  does: string
  when: string
  who: string
  group: 'notes' | 'failures' | 'reports' | 'alone' | 'prompt' | 'safety'
  /** The command that opens the place where it is changed. */
  open?: string
  /** Why it has no switch. */
  reason?: string
  /** The entry kind it writes, which dates its last use. */
  entry?: string
  /** The built-in automation it is. */
  automation?: string
  /** The user's own hook it belongs to, shown at the top instead of in the list. */
  control?: ControlId
  /** Its places in code: file in the extension's folder → how many. */
  code: Record<string, number>
}
export type Listed = Omit<Described, 'code' | 'entry' | 'automation' | 'control'> & {
  extensions: string[]
  on: boolean
  lastUsed: number | null
}
/** Code that can act on an agent and that no `hooks.json` accounts for. */
export type Undescribed = { extension: string; file: string; places: number }
export type HooksView = {
  controls: Control[]
  lookup: LookupUse
  listed: Listed[]
  undescribed: Undescribed[]
  /** Files the section reads that cannot be used, each with its reason. */
  unreadable: string[]
  /** Whether this project's own settings are in use, so a hook can be set for it alone. */
  projectSettings: boolean
}

/** No arguments → everything the section shows. */
export const ViewAction = actionRef<null, HooksView>('hooks', 'view')
/** `{ id, value }` → `{ ok }`: change fields of a hook in the layer in force; a null field goes back to the default. */
export const SetAction = actionRef<
  { id: ControlId; value: { on?: boolean; text?: string | null; percent?: number } },
  { ok: true }
>('hooks', 'set')
/** `{ id, scope }` → `{ ok }`: `project` keeps a copy of the hook's setting for this project; `user` drops that copy. */
export const ScopeAction = actionRef<{ id: ControlId; scope: 'user' | 'project' }, { ok: true }>(
  'hooks',
  'scope',
)
