import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionAction } from '../../server/actions.ts'
import { nameOf, partOf, parts, usableNames } from './parts.shared.ts'
import { NamesAction, RenameAction } from './refs.ts'

const NAME_CHARS = 40

export default defineExtension({ name: 'parts' })

export const actions: Record<string, ExtensionAction> = {
  names: implementAction(NamesAction, async (_args, { host }) =>
    usableNames((await readSettings(userSettingsPath(host.userHome))).parts),
  ),
  rename: implementAction(RenameAction, async (args, ctx) => {
    const input = args as { key?: unknown; name?: unknown } | null
    const part = typeof input?.key === 'string' ? partOf(input.key) : undefined
    if (!part) throw new Error('key must be the key of a part in extensions/parts/parts.json')
    if (typeof input?.name !== 'string') throw new Error('name must be text')
    const name = input.name.replace(/\s+/g, ' ').trim() || part.name
    if (name.length > NAME_CHARS) throw new Error(`At most ${NAME_CHARS} characters`)
    let names = {}
    let previous = part.name
    await updateSettings(userSettingsPath(ctx.host.userHome), (settings) => {
      const stored = settings.parts ?? {}
      if (typeof stored !== 'object' || Array.isArray(stored))
        throw new Error('"parts" in ~/.ultimate/settings.json must be an object: fix it there')
      const current = usableNames(stored)
      const taken = parts.find(
        (other) => other !== part && nameOf(other, current).toLowerCase() === name.toLowerCase(),
      )
      if (taken)
        throw new Error(`“${name}” already names another part (${taken.key}): pick a different one`)
      previous = nameOf(part, current)
      const next = { ...stored }
      if (name !== part.name) next[part.key] = name
      else delete next[part.key]
      settings.parts = next
      names = usableNames(next)
    })
    const change = { key: `parts.${part.key}`, value: name, previous }
    await ctx.host.harness().commit((tx) => ctx.uiChanged(tx, change), BACKGROUND_CONTEXT)
    return names
  }),
}
