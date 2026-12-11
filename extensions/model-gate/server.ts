import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { LoadAction } from './refs.ts'

export const reloadOnSettings = true
export const pollActions = ['load']

type Host = Pick<ExtensionHost, 'userHome' | 'modelGate' | 'notice' | 'onClose' | 'resource'>

export function concurrency(value: unknown): Record<string, number> {
  if (value === undefined) return {}
  const valid =
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.values(value).every((max) => Number.isSafeInteger(max) && (max as number) >= 1)
  if (!valid)
    throw new Error(
      `Invalid modelConcurrency ${JSON.stringify(value)} in ~/.ultimate/settings.json: expected { "<provider>": <whole number ≥ 1> }, such as { "zai": 4 }; no provider is capped until it is fixed`,
    )
  return value as Record<string, number>
}

export default async function modelGate(host: Host) {
  const liveFacets = host.resource('model-gate.facets', () => new Set<symbol>())
  const facet = Symbol('model-gate')
  liveFacets.add(facet)
  host.onClose(async () => {
    liveFacets.delete(facet)
    if (!liveFacets.size) host.modelGate.capOnly({})
  })
  try {
    host.modelGate.capOnly(
      concurrency((await readSettings(userSettingsPath(host.userHome))).modelConcurrency),
    )
  } catch (error) {
    host.modelGate.capOnly({})
    host.notice(error instanceof Error ? error.message : String(error))
  }
  return defineExtension({ name: 'model-gate' })
}

export const actions = {
  load: implementAction(LoadAction, (_args, { host }) => host.modelGate.load()),
}
