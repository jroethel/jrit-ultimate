import type { JsonValue } from '@earendil-works/chord/json'
import type { JsonObject } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../server/extensions.ts'
import { projectSettings } from './project-setup.ts'
import { readSettings, userSettingsPath } from './settings.ts'

const CHECKLIST = `Before you finish, check that the summary holds each of these:
1. Every question still without an answer, the user's or mine, on a card or in plain chat, and who has the next step.
2. Every promise I made that is still due, with its trigger.
3. The user's decisions that still bind, older ones included: the exact words, the condition or limit, and the reason.
4. What was rejected or corrected, and why.
5. Every branch not finished: #id, state, what it waits for.
6. The exact commands, paths, setting names with their file, ids and shas needed to go on.
Say plainly when something was never decided or not done. Drop what is finished and needs nothing more.`

const WAKE_NOTE =
  'Your context was just compacted. Read the summary above and your project memory, then check what is open: unanswered questions, running branches and to-dos. Tell the user in one or two lines that you are back and what is open.'

export const HOOK_TEXT_CHARS = 8000

export const hookDefaults = {
  checklist: { on: true, text: CHECKLIST },
  memoryLookup: { on: true },
  wakeNote: { text: WAKE_NOTE },
  compactionNudge: { on: true, percent: 40 },
  keepWarm: { on: true },
}
export type HookId = keyof typeof hookDefaults
export type HookValues = { on?: boolean; text?: string; percent?: number }
export type HookSetting<Id extends HookId = HookId> = {
  value: (typeof hookDefaults)[Id]
  from: 'default' | 'user' | 'project'
  problem?: string
}

export const isObject = (value: unknown): value is JsonObject =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const expected: Record<keyof HookValues, [string, (value: unknown) => boolean]> = {
  on: ['true or false', (value) => typeof value === 'boolean'],
  text: [
    `text of 1 to ${HOOK_TEXT_CHARS} characters`,
    (value) => typeof value === 'string' && !!value.trim() && value.length <= HOOK_TEXT_CHARS,
  ],
  percent: [
    'a whole number from 1 to 99',
    (value) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 99,
  ],
}

export function hookProblem(id: HookId, value: unknown) {
  if (!isObject(value)) return `hooks.${id} must be an object`
  for (const [field, given] of Object.entries(value)) {
    if (!Object.hasOwn(hookDefaults[id], field)) return `hooks.${id} has no "${field}"`
    const [wanted, accepts] = expected[field as keyof HookValues]
    if (!accepts(given)) return `hooks.${id}.${field} must be ${wanted}`
  }
  return undefined
}

type Host = Pick<ExtensionHost, 'userHome' | 'projectRoot'>

const sendsOrSpends: readonly HookId[] = ['memoryLookup', 'keepWarm']

export async function hookSetting<Id extends HookId>(host: Host, id: Id): Promise<HookSetting<Id>> {
  const builtIn = hookDefaults[id]
  const broken = (from: 'user' | 'project', why: string): HookSetting<Id> => {
    const staysOff = sendsOrSpends.includes(id)
    const file =
      from === 'user' ? '~/.ultimate/settings.json' : 'the project’s .ultimate/settings.json'
    return {
      value: staysOff ? { ...builtIn, on: false } : builtIn,
      from,
      problem: `${why}. Fix it in ${file}; until then ${staysOff ? 'this hook stays off' : 'the built-in setting is used'}`,
    }
  }
  const ownOf = (hooks: JsonValue | undefined): { own?: JsonObject; problem?: string } => {
    if (hooks === undefined) return {}
    if (!isObject(hooks)) return { problem: 'hooks must be an object' }
    const own = hooks[id]
    if (own === undefined) return {}
    const problem = hookProblem(id, own)
    return problem ? { problem } : { own: own as JsonObject }
  }
  let unreadable: string | undefined
  const projectFile = await projectSettings(host.projectRoot, host.userHome, (message) => {
    unreadable = message
  })
  if (unreadable) return broken('project', unreadable)
  const project = ownOf(projectFile.hooks)
  if (project.problem) return broken('project', project.problem)
  let userFile: JsonObject
  try {
    userFile = await readSettings(userSettingsPath(host.userHome))
  } catch (error) {
    return broken('user', String(error))
  }
  const user = ownOf(userFile.hooks)
  if (user.problem) return broken('user', user.problem)
  return {
    value: { ...builtIn, ...user.own, ...project.own },
    from: project.own ? 'project' : user.own ? 'user' : 'default',
  }
}

export async function hookInForce<Id extends HookId>(
  host: Host & Pick<ExtensionHost, 'notice'>,
  id: Id,
) {
  const setting = await hookSetting(host, id)
  if (setting.problem) host.notice(setting.problem)
  return setting
}
