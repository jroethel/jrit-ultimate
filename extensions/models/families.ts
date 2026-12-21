import { clampThinkingLevel } from '@earendil-works/pi-ai'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { AgentDoc, configure } from '@earendil-works/pi-durable'
import type { JsonObject } from '@earendil-works/pi-durable'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ExtensionHost } from '../../server/extensions.ts'
import { agentDefinitions } from '../../lib/agents.ts'
import {
  agentUser,
  aliasProblem,
  BUILTIN_FAMILIES,
  DEFAULT_FAMILY,
  definitionRuns,
  FEATURES,
  IMAGE_FAMILY,
  isFamilyName,
  mergeFamilies,
  parseFamilies,
  RECOMMENDED_THINKING,
  refName,
  refOf,
} from '../../lib/families.shared.ts'
import type {
  Families,
  FamilyEntry,
  Feature,
  FamilySpec,
  ModelRef,
} from '../../lib/families.shared.ts'
import {
  familySetIn,
  mergeLayers,
  type FamilyLayers,
  readFamilyLayers,
  writeFamilies,
} from '../../lib/families-settings.ts'
import { useProjectSetup } from '../../lib/project-setup.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import type { FamiliesView, FamilyUser, SaveFamilies, SetFamilyOrder } from './refs.ts'
import { Family } from './api.ts'

const featurePinsInSettings: Record<
  Feature,
  { key: string; read: (settings: JsonObject) => unknown }
> = {
  summaries: { key: 'summaryModel', read: (settings) => settings.summaryModel },
  preview: {
    key: 'instance.model',
    read: (settings) => {
      const instance = settings.instance
      return instance && typeof instance === 'object' && !Array.isArray(instance)
        ? instance.model
        : undefined
    },
  },
}
const pinned = (value: unknown) =>
  value === undefined
    ? undefined
    : value === null
      ? 'off'
      : typeof value === 'string'
        ? value
        : JSON.stringify(value)

const piDefault = (host: Pick<ExtensionHost, 'settings'>) => {
  const provider = host.settings.getDefaultProvider()
  const modelId = host.settings.getDefaultModel()
  return {
    model: provider && modelId ? { provider, modelId } : undefined,
    thinking: host.settings.getDefaultThinkingLevel(),
  }
}

async function read(host: ExtensionHost) {
  const project = await host.projectSettings()
  const layers = await readFamilyLayers(host.userHome, host.projectRoot, project)
  const config = mergeLayers(layers)
  const { definitions } = await agentDefinitions(host)
  return { project, layers, config, definitions }
}

function modelLayer(layers: FamilyLayers, name: string) {
  const layer = {
    user: layers.user,
    recent: layers.base,
    project: layers.base,
    team: layers.project,
  }
  const modelIn = familySetIn(layers, name).findLast(
    (where) =>
      layer[where].families[name]?.model !== undefined ||
      layer[where].families[name]?.order !== undefined,
  )
  return modelIn ? { modelIn } : {}
}

export async function familiesView(host: ExtensionHost): Promise<FamiliesView> {
  const { project, layers, config, definitions } = await read(host)
  const user: JsonObject = await readSettings(userSettingsPath(host.userHome))
  const pi = piDefault(host)
  const own = layers.from === 'project' ? layers.base.families : {}
  const teamFieldNotOverridden = (name: string) =>
    Object.entries(layers.project.families[name] ?? {}).some(
      ([field, value]) =>
        value !== undefined && own[name]?.[field as keyof FamilySpec] === undefined,
    )
  const families = Object.entries(config.families).map(([name, spec]) => {
    const follows = name === DEFAULT_FAMILY && !spec.model && pi.model
    return {
      name,
      ...spec,
      ...(follows ? { follows: refName(pi.model!), followsThinking: pi.thinking } : {}),
      builtin: Object.hasOwn(BUILTIN_FAMILIES, name),
      setIn: familySetIn(layers, name),
      ...modelLayer(layers, name),
      ...(teamFieldNotOverridden(name) ? { project: true as const } : {}),
    }
  })
  const agents: FamilyUser[] = definitions.map((definition) => {
    const runs = definitionRuns(definition, config)
    const id = agentUser(definition.name)
    return {
      id,
      kind: 'agent',
      label: definition.name,
      description: definition.description,
      ...(runs.family ? { family: runs.family } : {}),
      natural: definition.family ?? DEFAULT_FAMILY,
      ...(definition.model
        ? {
            pinned: refName(definition.model),
            pinnedIn: definition.overlays?.at(-1) ?? definition.path,
          }
        : {}),
      source: definition.source,
    }
  })
  const features: FamilyUser[] = (Object.keys(FEATURES) as Feature[]).map((id) => {
    const { label, description, family } = FEATURES[id]
    const projectPin = pinned(featurePinsInSettings[id].read(project))
    const pin = projectPin ?? pinned(featurePinsInSettings[id].read(user))
    const assigned = config.assign[id] ?? family
    return {
      id,
      kind: 'feature',
      label,
      description,
      ...(pin
        ? {}
        : { family: Object.hasOwn(config.families, assigned) ? assigned : DEFAULT_FAMILY }),
      natural: family,
      ...(pin
        ? {
            pinned: pin,
            pinnedIn: `${projectPin ? 'project' : 'user'} settings: ${featurePinsInSettings[id].key}`,
          }
        : {}),
      ...(projectPin || Object.hasOwn(layers.project.assign, id) ? { project: true as const } : {}),
    }
  })
  return {
    families,
    users: [...agents, ...features],
    assign: layers.base.assign,
    from: layers.from,
    repo: repoTakesFamilies(host),
    errors: [
      ...layers.errors,
      ...Object.keys(config.families).flatMap((name) => aliasProblem(config.families, name) ?? []),
    ],
  }
}

function familyOverridesOnly(families: SaveFamilies['families'], defaults: Families['families']) {
  const saved: Record<string, FamilySpec> = {}
  for (const [name, spec] of Object.entries(families)) {
    const builtin = Object.hasOwn(defaults, name) ? defaults[name] : undefined
    const own: FamilySpec = {
      kind: spec.kind,
      ...(spec.order ? { order: spec.order } : { model: spec.model, thinking: spec.thinking }),
      color: spec.color,
      fast: spec.fast,
      aliases: spec.aliases?.length ? spec.aliases : undefined,
    }
    const changed = Object.fromEntries(
      Object.entries(own).filter(
        ([key, value]) =>
          value !== undefined &&
          (!builtin || JSON.stringify(builtin[key as keyof FamilySpec]) !== JSON.stringify(value)),
      ),
    )
    if (!builtin || Object.keys(changed).length) saved[name] = changed
  }
  return saved
}

const ownFamilies = <T extends { alias?: string }>(families: Record<string, T>) =>
  Object.fromEntries(Object.entries(families).filter(([, spec]) => !spec.alias))

const upstreamCarriers = (families: Record<string, Pick<FamilySpec, 'aliases'>>) =>
  new Map(
    Object.entries(families).flatMap(([name, spec]) =>
      (spec.aliases ?? [])
        .filter((alias) => Object.hasOwn(BUILTIN_FAMILIES, alias))
        .map((alias) => [alias, name] as const),
    ),
  )

function omitEmptySettings(value: { families: object; assign: object }): JsonObject {
  return Object.fromEntries(
    Object.entries(value).filter(([, part]) => Object.keys(part).length),
  ) as JsonObject
}

export async function setDefault(host: ExtensionHost, name: string) {
  const ref = refOf(name)
  const model = ref && host.modelRuntime.getModel(ref.provider, ref.modelId)
  if (
    !ref ||
    !model ||
    !(await host.models()).some(
      (item) => item.available && item.provider === ref.provider && item.id === ref.modelId,
    )
  )
    throw new Error(`Model ${name} is not available`)
  const thinkingLevel = clampThinkingLevel(model, RECOMMENDED_THINKING)
  const layers = await readFamilyLayers(
    host.userHome,
    host.projectRoot,
    await host.projectSettings(),
  )
  const effective = mergeLayers(layers).families
  const target = effective[DEFAULT_FAMILY].alias ?? DEFAULT_FAMILY
  const first = { model: name, thinking: thinkingLevel }
  const rest = (effective[target].order ?? []).filter((entry) => entry.model !== name)
  const families = familyOverridesOnly(
    {
      ...ownFamilies(effective),
      [target]: { ...effective[target], order: [first, ...rest] },
    },
    mergeFamilies(layers.user, layers.project).families,
  )
  const assign =
    layers.from === 'project'
      ? layers.base.assign
      : Object.fromEntries(
          Object.entries(layers.base.assign).filter(
            ([user]) => !Object.hasOwn(layers.project.assign, user),
          ),
        )
  await writeFamilies(host.userHome, host.projectRoot, omitEmptySettings({ families, assign }))
  return { model: ref, thinkingLevel }
}

export async function saveFamilies(host: ExtensionHost, args: SaveFamilies) {
  const layers = await readFamilyLayers(
    host.userHome,
    host.projectRoot,
    await host.projectSettings(),
  )
  const current = mergeLayers(layers).families
  const own = Object.fromEntries(
    Object.entries(args.families)
      .filter(([name]) => !current[name]?.alias)
      .map(([name, spec]) => [name, { ...spec, kind: spec.kind ?? current[name]?.kind }]),
  )
  const carried = upstreamCarriers(own)
  for (const [upstream, carrier] of upstreamCarriers(current))
    if (!carried.has(upstream) && !Object.hasOwn(own, upstream))
      throw new Error(
        Object.hasOwn(own, carrier)
          ? `${carrier} carries ${upstream}, a name upstream's agents and features need: give ${upstream} to another family before taking it off ${carrier}`
          : `${carrier} carries ${upstream}, a name upstream's agents and features need: it can't be removed; rename it or give ${upstream} to another family first`,
      )
  const problem = Object.keys(own).flatMap((name) =>
    (own[name].aliases ?? []).flatMap((alias) => aliasProblem(own, alias) ?? []),
  )[0]
  if (problem) throw new Error(problem)
  for (const [name, spec] of Object.entries(own))
    for (const entry of spec.order ?? (spec.model ? [{ model: spec.model }] : [])) {
      const ref = refOf(entry.model)!
      const image = host.modelRuntime.getModelOfType('image', ref.provider, ref.modelId)
      if (spec.kind && !image)
        throw new Error(`${name} is an image family: ${entry.model} is not an image model`)
      if (!spec.kind && image)
        throw new Error(
          `${entry.model} is an image model: put it in an image family such as ${IMAGE_FAMILY}`,
        )
    }
  const families = familyOverridesOnly(own, mergeFamilies(layers.user, layers.project).families)
  const value = { families, assign: args.assign }
  parseFamilies(value)
  for (const [where, layer] of [
    [`${userSettingsPath(host.userHome)} (modelFamilies.families)`, layers.user],
    ["the project's .ultimate/settings.json (modelFamilies.families)", layers.project],
  ] as const)
    for (const name of Object.keys(layer.families))
      if (!Object.hasOwn(own, name) && !Object.hasOwn(BUILTIN_FAMILIES, name))
        throw new Error(`The ${name} family is defined in ${where}: remove it there`)
  for (const user of Object.keys(args.assign))
    if (!Object.hasOwn(FEATURES, user))
      throw new Error(
        `${user}: only features are assigned here; an agent's family is its definition's`,
      )
  for (const name of Object.values(args.assign)) {
    if (!Object.hasOwn(current, name) && !Object.hasOwn(own, name))
      throw new Error(`Unknown family ${name}`)
    if ((own[name] ?? current[name]).kind)
      throw new Error(`${name} is an image family: a feature runs on a chat family`)
  }
  const before = mergeLayers(layers).families
  await writeFamilies(host.userHome, host.projectRoot, omitEmptySettings(value))
  await followFamilies(
    host,
    before,
    mergeLayers(
      await readFamilyLayers(host.userHome, host.projectRoot, await host.projectSettings()),
    ).families,
  )
  if (args.unpin.length)
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      for (const feature of args.unpin) {
        if (feature === 'summaries') delete settings.summaryModel
        if (feature === 'preview') {
          const instance = settings.instance
          if (instance && typeof instance === 'object' && !Array.isArray(instance)) {
            delete instance.model
            if (!Object.keys(instance).length) delete settings.instance
          }
        }
      }
    })
  return null
}

const orderText = (order: FamilyEntry[] | undefined) =>
  JSON.stringify(
    (order ?? []).map(({ model, thinking }) => (thinking ? { model, thinking } : { model })),
  )

export async function setFamilyOrder(
  host: ExtensionHost,
  { family, order, layer, expect }: SetFamilyOrder,
) {
  const layers = await readFamilyLayers(
    host.userHome,
    host.projectRoot,
    await host.projectSettings(),
  )
  const before = mergeLayers(layers).families
  const spec = before[family]
  if (!spec) throw new Error(`Unknown family ${family}`)
  if (spec.alias)
    throw new Error(`${family} is an alias of ${spec.alias}: set ${spec.alias}'s order`)
  if (orderText(spec.order) !== orderText(expect))
    throw new Error(
      `${family}'s order is ${orderText(spec.order)} now, not the expected one: read it again and propose from there`,
    )
  for (const { model } of order) {
    const ref = refOf(model)
    const known =
      ref && host.modelRuntime.getModelOfType(spec.kind ?? 'chat', ref.provider, ref.modelId)
    if (!known) throw new Error(`${model} is not a ${spec.kind ?? 'chat'} model in the catalog`)
  }
  const {
    model: _model,
    thinking: _thinking,
    ...kept
  } = (layer === 'user' ? layers.user : layers.base).families[family] ?? {}
  const families = {
    ...(layer === 'user' ? layers.user : layers.base).families,
    [family]: { ...kept, order },
  }
  if (layer === 'user')
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      settings.modelFamilies = omitEmptySettings({ families, assign: layers.user.assign })
    })
  else
    await writeFamilies(
      host.userHome,
      host.projectRoot,
      omitEmptySettings({ families, assign: layers.base.assign }),
      { startRecent: false },
    )
  const after = mergeLayers(
    await readFamilyLayers(host.userHome, host.projectRoot, await host.projectSettings()),
  ).families
  await followFamilies(host, before, after)
  return { order: after[family].order ?? [] }
}

type MoveLayer = 'user' | 'project' | 'team'

const layerName: Record<MoveLayer, string> = {
  user: 'Your user settings',
  project: "This project's save",
  team: "The repo's .ultimate/settings.json",
}

export const repoTakesFamilies = (host: ExtensionHost) =>
  existsSync(join(host.projectRoot, '.git')) && useProjectSetup(host.projectRoot, host.userHome)

export async function moveFamily(
  host: ExtensionHost,
  name: string,
  from: MoveLayer,
  to: MoveLayer,
) {
  const layers = await readFamilyLayers(
    host.userHome,
    host.projectRoot,
    await host.projectSettings(),
  )
  const alias = mergeLayers(layers).families[name]?.alias
  if (alias)
    throw new Error(
      `${name} is an alias of ${alias} that upstream's agents and features need: it stays where it is`,
    )
  if (from === to) throw new Error(`${name} is in ${to} already`)
  if (to === 'team' && !repoTakesFamilies(host))
    throw new Error(
      "This project isn't a git repository with a trusted setup: choose its setup in the Extensions panel first",
    )
  const own = layers.from === 'project' ? layers.base : undefined
  const layer = { user: layers.user, project: own ?? layers.base, team: layers.project }
  const spec = (from === 'project' ? own : layer[from])?.families[name]
  if (!spec) throw new Error(`${layerName[from]} doesn't set ${name}: there is nothing to move`)
  if ((from === 'team' || to === 'team') && Object.hasOwn(layer[to].families, name))
    throw new Error(`${layerName[to]} sets ${name} already: remove it there first, then move`)
  const before = mergeLayers(layers).families
  const settingsIn = (path: string) => (value: JsonObject) =>
    updateSettings(path, (settings) => {
      if (Object.keys(value).length) settings.modelFamilies = value
      else delete settings.modelFamilies
    })
  const write = {
    user: settingsIn(userSettingsPath(host.userHome)),
    project: (value: JsonObject) => writeFamilies(host.userHome, host.projectRoot, value),
    team: settingsIn(join(host.projectRoot, '.ultimate/settings.json')),
  }
  for (const where of [from, to]) {
    const { [name]: current, ...rest } = layer[where].families
    const moved = to === 'user' ? { ...current, ...spec } : { ...spec, ...current }
    const families = where === to ? { ...rest, [name]: moved } : rest
    await write[where](omitEmptySettings({ families, assign: layer[where].assign }))
  }
  await followFamilies(
    host,
    before,
    mergeLayers(
      await readFamilyLayers(host.userHome, host.projectRoot, await host.projectSettings()),
    ).families,
  )
  return null
}

function familyRuns(host: ExtensionHost, families: Families['families'], name: string) {
  const spec = Object.hasOwn(families, name) ? families[name] : undefined
  const pi = name === DEFAULT_FAMILY ? piDefault(host) : undefined
  const ref = refOf(spec?.model) ?? pi?.model
  const model = spec && ref && host.modelRuntime.getModel(ref.provider, ref.modelId)
  if (!model) return undefined
  const thinking = spec.thinking ?? pi?.thinking
  return {
    model: ref,
    ...(thinking ? { thinkingLevel: clampThinkingLevel(model, thinking) } : {}),
  }
}
const runsKey = (runs: { model?: ModelRef; thinkingLevel?: string } | undefined) =>
  runs?.model && `${refName(runs.model)} ${runs.thinkingLevel ?? ''}`

async function followFamilies(
  host: ExtensionHost,
  before: Families['families'],
  after: Families['families'],
) {
  const standing = host
    .conversations()
    .filter((each) => !each.parentConversationId && !each.branchOf && !each.forkOf)
  await host.harness().commit(async (tx) => {
    for (const { id } of standing) {
      const running = runsKey(await tx.doc(AgentDoc, id))
      const name =
        (await tx.doc(Family, id)).name ??
        (running === runsKey(familyRuns(host, before, DEFAULT_FAMILY)) ? DEFAULT_FAMILY : null)
      const next = name && familyRuns(host, after, name)
      if (next && runsKey(next) !== runsKey(familyRuns(host, before, name)))
        await configure(tx, id, next)
    }
  }, BACKGROUND_CONTEXT)
}

export async function renameFamily(host: ExtensionHost, from: string, to: string) {
  if (!isFamilyName(to)) throw new Error(`${to}: lowercase letters, digits and -, then . and more`)
  const layers = await readFamilyLayers(
    host.userHome,
    host.projectRoot,
    await host.projectSettings(),
  )
  const before = mergeLayers(layers).families
  if (before[from]?.alias)
    throw new Error(`${from} is an alias of ${before[from].alias}: rename ${before[from].alias}`)
  if (!before[from]) throw new Error(`Unknown family ${from}`)
  if (before[to]) throw new Error(`${to} exists already: pick another name`)
  const renamed = (families: Record<string, FamilySpec>) => {
    if (!Object.hasOwn(families, from)) return families
    const { [from]: spec, ...rest } = families
    const kind = before[from].kind
    return {
      ...rest,
      [to]: { ...spec, ...(kind ? { kind } : {}), aliases: [...(spec.aliases ?? []), from] },
    }
  }
  const setIn = familySetIn(layers, from)
  if (setIn.includes('team'))
    throw new Error(
      `The project's .ultimate/settings.json sets ${from}: rename it there, in the repo`,
    )
  if (!setIn.length) {
    const { kind, color, order } = before[from]
    const own =
      layers.from === 'project' ? layers.base : { families: {}, assign: layers.base.assign }
    await writeFamilies(
      host.userHome,
      host.projectRoot,
      omitEmptySettings({
        families: { ...own.families, [to]: { kind, color, order, aliases: [from] } },
        assign: own.assign,
      }),
    )
  }
  if (setIn.includes('recent') || setIn.includes('project'))
    await writeFamilies(
      host.userHome,
      host.projectRoot,
      omitEmptySettings({ families: renamed(layers.base.families), assign: layers.base.assign }),
    )
  if (setIn.includes('user'))
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      settings.modelFamilies = omitEmptySettings({
        families: renamed(layers.user.families),
        assign: layers.user.assign,
      })
    })
  await followFamilies(
    host,
    before,
    mergeLayers(
      await readFamilyLayers(host.userHome, host.projectRoot, await host.projectSettings()),
    ).families,
  )
  return null
}
