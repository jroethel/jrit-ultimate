import { join, resolve } from 'node:path'
import type { JsonObject } from '@earendil-works/pi-durable'
import { mergeFamilies, parseFamilies } from './families.shared.ts'
import type { Families } from './families.shared.ts'
import { readJson, updateJson } from './json-file.ts'
import { decisionRoot, projectSettings } from './project-setup.ts'
import { readSettings, updateSettings, userSettingsPath } from './settings.ts'

export const familiesPath = (userHome: string) => join(userHome, '.ultimate/model-families.json')

type Stored = { recent?: unknown; projects?: Record<string, unknown>; off?: unknown }
type Layer = ReturnType<typeof parseFamilies>
type FamilySetIn = 'user' | 'recent' | 'team' | 'project'

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export function projectKey(projectRoot: string) {
  try {
    return decisionRoot(projectRoot)
  } catch {
    return resolve(projectRoot)
  }
}

async function readStored(path: string): Promise<Stored> {
  const value = await readJson<unknown>(path, {})
  if (!isObject(value)) throw new Error(`${path} must be a JSON object`)
  return value
}

function offList(value: unknown = [], where: string, errors: string[]): string[] {
  if (Array.isArray(value) && value.every((each) => typeof each === 'string')) return value
  errors.push(`${where} must list "provider/model" entries. No model is off until it is fixed.`)
  return []
}

export async function setModelOff(userHome: string, model: string, off: boolean) {
  await updateSettings(userSettingsPath(userHome), (settings) => {
    const errors: string[] = []
    const current = offList(settings.modelsOff, userSettingsPath(userHome) + ': modelsOff', errors)
    if (errors.length) throw new Error(`${errors[0]} Fix the file, then switch again.`)
    const next = off ? [...new Set([...current, model])] : current.filter((each) => each !== model)
    if (next.length) settings.modelsOff = next
    else delete settings.modelsOff
  })
}

export type FamilyLayers = {
  user: Layer
  base: Layer
  from: 'project' | 'recent' | 'builtin'
  project: Layer
  off: string[]
  errors: string[]
}

export async function readFamilyLayers(
  userHome: string,
  projectRoot: string,
  settings?: JsonObject,
): Promise<FamilyLayers> {
  const errors: string[] = []
  const parseLayerOrReportEmpty = (value: unknown, where: string) => {
    try {
      return parseFamilies(value)
    } catch (error) {
      errors.push(
        `${where}: ${error instanceof Error ? error.message : String(error)}. None of its families apply until it is fixed.`,
      )
      return parseFamilies(undefined)
    }
  }
  const stored = await readStored(familiesPath(userHome)).catch((error: unknown): Stored => {
    errors.push(String(error))
    return {}
  })
  const user = await readSettings(userSettingsPath(userHome)).catch(
    (error: unknown): JsonObject => {
      errors.push(`${userSettingsPath(userHome)}: ${String(error)}`)
      return {}
    },
  )
  const own = isObject(stored.projects) ? stored.projects[projectKey(projectRoot)] : undefined
  const from = own !== undefined ? 'project' : stored.recent !== undefined ? 'recent' : 'builtin'
  const off = offList(stored.off, `${familiesPath(userHome)}: off`, errors)
  const modelsOff = offList(user.modelsOff, `${userSettingsPath(userHome)}: modelsOff`, errors)
  return {
    user: parseLayerOrReportEmpty(user.modelFamilies, 'user settings: modelFamilies'),
    base: parseLayerOrReportEmpty(own ?? stored.recent, `${familiesPath(userHome)} (${from})`),
    from,
    project: parseLayerOrReportEmpty(
      (settings ?? (await projectSettings(projectRoot, userHome))).modelFamilies,
      'project settings: modelFamilies',
    ),
    off: [...new Set([...modelsOff, ...off])],
    errors,
  }
}

export const mergeLayers = ({ user, base, from, project }: FamilyLayers) =>
  from === 'project' ? mergeFamilies(user, project, base) : mergeFamilies(user, base, project)

export function familySetIn({ user, base, from, project }: FamilyLayers, name: string) {
  const order: [FamilySetIn, Layer][] =
    from === 'project'
      ? [
          ['user', user],
          ['team', project],
          ['project', base],
        ]
      : [
          ['user', user],
          ['recent', base],
          ['team', project],
        ]
  return order.filter(([, layer]) => Object.hasOwn(layer.families, name)).map(([where]) => where)
}

export function withoutOff(config: Families, off: readonly string[]): Families {
  const families = Object.entries(config.families).map(([name, spec]) => {
    const order = spec.order?.filter((entry) => !off.includes(entry.model))
    if (!order || order.length === spec.order?.length) return [name, spec] as const
    const { model: _model, thinking: _thinking, order: _order, ...rest } = spec
    if (!order.length) return [name, { ...rest, off: true as const }] as const
    const familyThinking = spec.order?.[0].thinking === undefined ? spec.thinking : undefined
    const thinking = order[0].thinking ?? familyThinking
    return [
      name,
      { ...rest, model: order[0].model, ...(thinking ? { thinking } : {}), order },
    ] as const
  })
  return { ...config, families: Object.fromEntries(families) }
}

export async function readFamilies(
  userHome: string,
  projectRoot: string,
  settings?: JsonObject,
): Promise<Families> {
  const layers = await readFamilyLayers(userHome, projectRoot, settings)
  return withoutOff(mergeLayers(layers), layers.off)
}

export async function writeFamilies(
  userHome: string,
  projectRoot: string,
  value: JsonObject,
  { startRecent = true } = {},
) {
  parseFamilies(value)
  await updateJson(familiesPath(userHome), readStored, (stored) => {
    if (startRecent) stored.recent ??= value
    stored.projects = {
      ...(isObject(stored.projects) ? stored.projects : {}),
      [projectKey(projectRoot)]: value,
    }
  })
}
