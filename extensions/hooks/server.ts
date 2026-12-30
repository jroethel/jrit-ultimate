import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineDoc, defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { JsonObject } from '@earendil-works/pi-durable'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import { hookDefaults, hookProblem, hookSetting, isObject } from '../../lib/hook-settings.ts'
import type { HookId, HookSetting } from '../../lib/hook-settings.ts'
import { updateSettings, userSettingsPath } from '../../lib/settings.ts'
import { AutomationsApi } from '../automations/api.ts'
import { CompactionInstructions } from '../lineage/api.ts'
import { RecallDoc } from '../recall/api.ts'
import type { RecallState } from '../recall/api.ts'
import { Standing } from '../subagents/api.ts'
import { hookList } from './list.ts'
import { ScopeAction, SetAction, ViewAction } from './refs.ts'
import type { Control, HooksView, Listed, LookupUse, Values } from './refs.ts'
import { entryTimes } from './use.ts'

export const reloadOnSettings = true

const NUDGE = 'compaction-nudge'
const RUNS_IN: Partial<Record<HookId, string[]>> = {
  memoryLookup: ['recall', 'classify'],
  keepWarm: ['keep-warm'],
}

const AppliedNudge = defineDoc<{ setting?: string }>({
  kind: 'hooks.applied-nudge',
  checkpointWhen: () => true,
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

const automation = (host: ExtensionHost, id: string) =>
  host.harness().commit((tx) => host.need(AutomationsApi).read(tx, id), context)

async function inForce(host: ExtensionHost, id: HookId): Promise<Values> {
  const nudge = id === 'compactionNudge' ? await automation(host, NUDGE) : undefined
  return nudge?.condition
    ? { on: nudge.enabled, percent: nudge.condition.above }
    : (await hookSetting(host, id)).value
}

async function applyNudge(host: ExtensionHost, overAutomationsTab = false) {
  const { value, from, problem } = await hookSetting(host, 'compactionNudge')
  if (problem) return host.notice(problem)
  const setting = JSON.stringify([value.on, value.percent])
  await host.harness().commit(async (tx) => {
    const applied = await tx.doc(AppliedNudge, ROOT_CONVERSATION_ID)
    const neverSetByUser = from === 'default' && applied.setting === undefined
    if (neverSetByUser || (applied.setting === setting && !overAutomationsTab)) return
    await host.need(AutomationsApi).ensure(tx, {
      key: NUDGE,
      name: 'Compaction nudge',
      condition: { metric: 'context', of: '@ultimate', above: value.percent },
      subscribers: [],
      enabled: value.on,
    })
    applied.setting = setting
  }, context)
}

async function lookupBaseline(userHome: string): Promise<LookupUse['before']> {
  const path = join(userHome, '.ultimate/optimizer/harness-kpis.jsonl')
  const rows = ((await readFile(path, 'utf8').catch(ignoring(isMissing))) ?? '')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { kpi?: string; at: string; source: string; value: unknown })
  const row = rows.find(({ kpi }) => kpi === 'memory-lookup-rate')
  if (!row) return undefined
  const { below_20_percent: below, above_20_percent: above } = row.value as {
    below_20_percent: { messages: number; with_memory: number }
    above_20_percent: { messages: number; lookups_added: number }
  }
  return {
    at: row.at,
    source: row.source,
    messages: below.messages + above.messages,
    withMemory: below.with_memory + above.lookups_added,
  }
}

async function view(host: ExtensionHost): Promise<HooksView> {
  const harness = host.harness()
  const times = entryTimes(host)
  const list = await hookList(host)
  const ultimate = (await harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))?.ultimate
  const used = await times.last([
    'event.keep-warm.ping',
    ...list.listed.flatMap((item) => item.entry ?? []),
  ])
  const recall = host.doc(RecallDoc.kind)
  const counted =
    recall && ultimate !== undefined
      ? ((await harness.snapshot(recall, ultimate, context)) as RecallState | undefined)?.counted
      : undefined
  const inUltimate = (kind: string) =>
    ultimate === undefined ? null : times.lastIn(ultimate, kind)
  const lastUsed: Record<HookId, number | null> = {
    checklist:
      (ultimate !== undefined &&
        (await harness.snapshot(CompactionInstructions, ultimate, context))?.checklistAt) ||
      null,
    memoryLookup: await inUltimate('recall.memories'),
    wakeNote: await inUltimate('lineage.woken'),
    compactionNudge: (await automation(host, NUDGE))?.lastFireAt ?? null,
    keepWarm: used.get('event.keep-warm.ping') ?? null,
  }
  const off = new Set(host.extensions().flatMap((item) => (item.enabled ? [] : [item.name])))
  const control = async (id: HookId): Promise<Control> => {
    const { value, from, problem }: HookSetting = await hookSetting(host, id)
    const missing = RUNS_IN[id]?.filter((name) => off.has(name)) ?? []
    const setting: Values = value
    const now = await inForce(host, id)
    return {
      id,
      value: now,
      builtIn: hookDefaults[id],
      from,
      ...(problem ? { problem } : {}),
      ...(missing.length ? { idle: `The ${missing.join(' and ')} extension is off` } : {}),
      ...(now.on !== setting.on || now.percent !== setting.percent
        ? { changedInAutomations: true }
        : {}),
      lastUsed: lastUsed[id],
    }
  }
  const before = await lookupBaseline(host.userHome).catch((error: unknown) => {
    list.unreadable.push(`~/.ultimate/optimizer/harness-kpis.jsonl: ${String(error)}`)
    return undefined
  })
  const listed = new Map<string, Listed>()
  for (const item of list.listed) {
    if (item.control) continue
    const { code: _code, entry, automation: record, control: _control, extension, ...shown } = item
    const own = record === undefined ? undefined : await automation(host, record)
    const same = listed.get(item.name)
    if (same) {
      same.extensions.push(extension)
      same.on ||= item.on
    } else
      listed.set(item.name, {
        ...shown,
        extensions: [extension],
        on: item.on && (record === undefined || own?.enabled === true),
        lastUsed: own?.lastFireAt ?? (entry ? (used.get(entry) ?? null) : null),
      })
  }
  return {
    controls: await Promise.all((Object.keys(hookDefaults) as HookId[]).map(control)),
    lookup: { ...(counted ? { now: counted } : {}), ...(before ? { before } : {}) },
    listed: [...listed.values()],
    undescribed: list.undescribed,
    unreadable: list.unreadable,
    projectSettings: (await host.projectSetup()).decision === true,
  }
}

function known(id: unknown): HookId {
  if (typeof id !== 'string' || !Object.hasOwn(hookDefaults, id))
    throw new Error(`id must be one of ${Object.keys(hookDefaults).join(', ')}`)
  return id as HookId
}

async function write(
  ctx: ActionContext,
  id: HookId,
  layer: 'user' | 'project',
  change: (own: JsonObject) => JsonObject,
) {
  const { host } = ctx
  if (layer === 'project' && (await host.projectSetup()).decision !== true)
    throw new Error('This project’s own setup is not in use; choose it in Settings → Extensions')
  const before = await inForce(host, id)
  const path =
    layer === 'project'
      ? join(host.projectRoot, '.ultimate/settings.json')
      : userSettingsPath(host.userHome)
  await updateSettings(path, (settings) => {
    const { hooks: all = {} } = settings
    if (!isObject(all)) throw new Error(`hooks must be an object; fix it in ${path}`)
    const { [id]: stored = {}, ...others } = all
    if (!isObject(stored)) throw new Error(`hooks.${id} must be an object; fix it in ${path}`)
    const own = change(stored)
    const problem = hookProblem(id, own)
    if (problem) throw new Error(`${problem}; the file is unchanged: ${path}`)
    const hooks = Object.keys(own).length ? { ...others, [id]: own } : others
    if (Object.keys(hooks).length) settings.hooks = hooks
    else delete settings.hooks
  })
  if (id === 'compactionNudge') await applyNudge(host, true)
  const after = await inForce(host, id)
  await host.harness().commit(async (tx) => {
    for (const field of ['on', 'text', 'percent'] as const)
      if (after[field] !== before[field])
        await ctx.uiChanged(tx, {
          key: `hooks.${id}.${field}`,
          value: after[field],
          previous: before[field],
        })
  }, context)
  return { ok: true as const }
}

export const actions = {
  view: implementAction(ViewAction, (_args, { host }) => view(host)),
  set: implementAction(SetAction, async (args, ctx) => {
    const input = args as { id?: unknown; value?: unknown } | null
    const id = known(input?.id)
    const value = input?.value
    if (!isObject(value)) throw new Error('value must be an object of the fields to change')
    const { from } = await hookSetting(ctx.host, id)
    const shown = id === 'compactionNudge' ? await inForce(ctx.host, id) : {}
    const own = from === 'project' ? 'project' : 'user'
    const builtIn: Values = hookDefaults[id]
    return write(ctx, id, own, (stored) => {
      const next: Record<string, unknown> = { ...stored, ...shown, ...value }
      for (const field of ['on', 'text', 'percent'] as const) {
        if (next[field] !== null) continue
        if (own === 'project') next[field] = builtIn[field]
        else delete next[field]
      }
      return next as JsonObject
    })
  }),
  scope: implementAction(ScopeAction, async (args, ctx) => {
    const input = args as { id?: unknown; scope?: unknown } | null
    const id = known(input?.id)
    if (input?.scope !== 'user' && input?.scope !== 'project')
      throw new Error('scope must be user or project')
    const value = await inForce(ctx.host, id)
    return write(ctx, id, 'project', () =>
      input.scope === 'project' ? { ...(value as JsonObject) } : {},
    )
  }),
}

export default function hooksExtension(host: ExtensionHost) {
  host.need(AutomationsApi)
  host.onOpen(() => applyNudge(host))
  return defineExtension({ name: 'hooks' })
}
