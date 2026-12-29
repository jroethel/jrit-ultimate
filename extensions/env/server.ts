import { homedir } from 'node:os'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { readSecret, validName } from '../../lib/secrets.ts'
import { updateSettings, userEnv, userSettingsPath } from '../../lib/settings.ts'
import { GROUP_ORDER, checks, SECRET_NAMES, customRow, known } from './inventory.ts'
import { SetAction, ViewAction } from './refs.ts'
import type { EnvRow, EnvView } from './refs.ts'

export default defineExtension({ name: 'env' })

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const liveValue = (name: string, stored: Record<string, string>) => {
  const value = process.env[name] ?? null
  return {
    value,
    saved: stored[name] ?? null,
    from:
      value === null ? null : stored[name] === value ? ('settings' as const) : ('process' as const),
    set: value !== null,
  }
}

async function view(host: ExtensionHost): Promise<EnvView> {
  const stored = await userEnv(host.userHome)
  const rows: EnvRow[] = []
  for (const item of known) {
    if (item.group === 'secret') {
      const inSettings = stored[item.name] !== undefined
      const set =
        inSettings || !!(process.env[item.name] ?? (await readSecret(host.userHome, item.name)))
      rows.push({
        ...item,
        value: null,
        saved: null,
        from: null,
        set,
        ...(inSettings
          ? {
              problem: `${item.name} is saved in your env settings, a plain file. Remove it there and add it in the Secrets panel (⌘K → Secrets) instead.`,
            }
          : {}),
      })
      continue
    }
    rows.push({ ...item, ...liveValue(item.name, stored) })
  }
  for (const name of Object.keys(stored)) {
    if (known.some((item) => item.name === name) || SECRET_NAMES.includes(name)) continue
    rows.push({ ...customRow(name), ...liveValue(name, stored) })
  }
  rows.sort(
    (a, b) =>
      GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || a.name.localeCompare(b.name),
  )
  const path = userSettingsPath(host.userHome)
  return {
    rows,
    settingsPath: path.startsWith(`${homedir()}/`) ? path.replace(homedir(), '~') : path,
    preview: Boolean(process.env.ULTIMATE_INSTANCE_OWNER),
  }
}

export const actions = {
  view: implementAction(ViewAction, (_args, { host }) => view(host)),
  set: implementAction(SetAction, async (args, ctx) => {
    const input = isObject(args) ? args : undefined
    const name = input?.name
    const value = input?.value
    if (!validName(name))
      throw new Error(
        'name must look like an environment variable: capital letters, digits and underscores, starting with a letter',
      )
    if (value !== null && (typeof value !== 'string' || !value.trim()))
      throw new Error('value must be a non-empty string, or null to remove the name')
    const group =
      known.find((item) => item.name === name)?.group ??
      (SECRET_NAMES.includes(name) ? 'secret' : 'yours')
    if (group === 'secret')
      throw new Error(
        `${name} is a secret. Add it in the Secrets panel (⌘K → Secrets) instead, so it stays out of settings files.`,
      )
    if (group === 'harness')
      throw new Error(`${name} is set by Ultimate itself; it cannot be saved here.`)
    if (group === 'starts')
      throw new Error(
        `${name} is read where Ultimate starts, before these settings apply. Set it in the environment of the command that starts Ultimate.`,
      )
    const clean = value === null ? null : value.trim()
    const entry = known.find((item) => item.name === name)
    if (clean !== null && entry && checks[name] && !checks[name](clean))
      throw new Error(`${name} must be ${entry.expects}; got ${JSON.stringify(clean)}`)
    const path = userSettingsPath(ctx.host.userHome)
    const stored = await userEnv(ctx.host.userHome).catch((error: unknown) => {
      throw new Error(`env in ${path} is not applied: ${messageOf(error)}`)
    })
    const previous = stored[name] ?? null
    await updateSettings(path, (settings) => {
      const next = { ...stored }
      if (clean === null) delete next[name]
      else next[name] = clean
      if (Object.keys(next).length) settings.env = next
      else delete settings.env
    })
    await ctx.host
      .harness()
      .commit((tx) => ctx.uiChanged(tx, { key: `env.${name}`, value: clean, previous }), context)
    return { ok: true as const }
  }),
}
