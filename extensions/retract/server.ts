import { defineExtension } from '@earendil-works/pi-durable'
import type { JsonObject } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionAction } from '../../server/actions.ts'
import { GetAction, SetAction } from './refs.ts'
import type { RetractSettings } from './refs.ts'

export const reloadOnSettings = true

export default function retract() {
  return defineExtension({ name: 'retract' })
}

type Duration = Exclude<keyof RetractSettings, 'confirm'>
const limits: Record<Duration, { fallback: number; max: number }> = {
  sendDelayMs: { fallback: 0, max: 10_000 },
  windowMs: { fallback: 5_000, max: 60_000 },
}
const durations = Object.keys(limits) as Duration[]
const fields: (keyof RetractSettings)[] = [...durations, 'confirm']
const valid = (field: Duration, value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= limits[field].max

function stored(settings: JsonObject): JsonObject {
  const value = settings.retract ?? {}
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('"retract" in ~/.ultimate/settings.json must be an object')
  return value
}

const usable = (value: JsonObject): RetractSettings => ({
  ...(Object.fromEntries(
    durations.map((field) => [
      field,
      valid(field, value[field]) ? value[field] : limits[field].fallback,
    ]),
  ) as Record<Duration, number>),
  confirm: value.confirm !== false,
})

export const actions: Record<string, ExtensionAction> = {
  get: implementAction(GetAction, async (_args, { host }) =>
    usable(stored(await readSettings(userSettingsPath(host.userHome)))),
  ),
  set: implementAction(SetAction, async (args, { host }) => {
    const input = args && typeof args === 'object' && !Array.isArray(args) ? args : undefined
    const given = Object.keys(input ?? {})
    if (!input || !given.length || given.some((field) => !fields.includes(field as never)))
      throw new Error(`set takes one or both of ${fields.join(', ')}`)
    for (const field of durations)
      if (field in input && !valid(field, input[field]))
        throw new Error(`${field} must be whole milliseconds from 0 to ${limits[field].max}`)
    if ('confirm' in input && typeof input.confirm !== 'boolean')
      throw new Error('confirm must be true or false')
    let next: JsonObject = {}
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      next = { ...stored(settings), ...(input as JsonObject) }
      settings.retract = next
    })
    return usable(next)
  }),
}
