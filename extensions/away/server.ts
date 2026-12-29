import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineDoc, defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { AwayDoc, GotItAction, HereAction } from './refs.ts'
import type { AwayState } from './refs.ts'

const AWAY_MINUTES = 45
const ABSENCES = 20

export const Away = defineDoc<AwayState>({
  kind: AwayDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ absences: [] }),
})
export const docs = [Away]

export function here(state: AwayState, now: number, limitMs: number) {
  const { seen } = state
  if (seen !== undefined && now - seen >= limitMs) {
    const acknowledged = state.gotIt !== undefined
    state.absences = [...(acknowledged ? [] : state.absences), { from: seen, to: now }].slice(
      -ABSENCES,
    )
    delete state.gotIt
  }
  state.seen = Math.max(seen ?? 0, now)
}

export function gotIt(state: AwayState, to: number, now: number) {
  const later = state.absences.filter((absence) => absence.to > to)
  if (later.length) state.absences = later
  else state.gotIt ??= now
}

async function awayAfterMs(host: Pick<ExtensionHost, 'userHome'>) {
  const { away } = await readSettings(userSettingsPath(host.userHome))
  const minutes = (away as { minutes?: unknown } | undefined)?.minutes ?? AWAY_MINUTES
  if (typeof minutes !== 'number' || !(minutes >= 1))
    throw new Error(
      `Invalid away.minutes ${JSON.stringify(minutes)} in ~/.ultimate/settings.json: expected a number of at least 1, such as ${AWAY_MINUTES}`,
    )
  return minutes * 60_000
}

export const actions = {
  here: implementAction(HereAction, async (_args, { host, by }) => {
    if (by.source !== 'person') return null
    const limit = await awayAfterMs(host)
    await host
      .harness()
      .commit(
        async (tx) => here(await tx.doc(Away, ROOT_CONVERSATION_ID), Date.now(), limit),
        context,
      )
    return null
  }),
  gotIt: implementAction(GotItAction, async (args, ctx) => {
    const to = args && typeof args === 'object' && !Array.isArray(args) ? args.to : undefined
    if (typeof to !== 'number' || !Number.isFinite(to))
      throw new Error('Expected { to }, the end of the newest absence shown, in epoch ms')
    await ctx.host.harness().commit(async (tx) => {
      gotIt(await tx.doc(Away, ROOT_CONVERSATION_ID), to, Date.now())
      await ctx.uiChanged(tx, { key: 'ext.away.gotIt', value: to })
    }, context)
    return null
  }),
}

export const reloadOnSettings = true

export default async function awayExtension(host: ExtensionHost) {
  await awayAfterMs(host)
  return defineExtension({ name: 'away' })
}
