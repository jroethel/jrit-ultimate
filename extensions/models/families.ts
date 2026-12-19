import { clampThinkingLevel } from '@earendil-works/pi-ai'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { AgentDoc, configure } from '@earendil-works/pi-durable'
import type { JsonObject } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { agentDefinitions } from '../../lib/agents.ts'
import {
  agentUser,
  aliasProblem,
  BUILTIN_FAMILIES,
  DEFAULT_FAMILY,
  definitionRuns,
  FEATURES,
  mergeFamilies,
  parseFamilies,
  RECOMMENDED_THINKING,
  refName,
  refOf,
} from '../../lib/families.shared.ts'
import type { Families, Feature, FamilySpec, ModelRef } from '../../lib/families.shared.ts'
import {
  familySetIn,
  mergeLayers,
  type FamilyLayers,
  readFamilyLayers,
  writeFamilies,
} from '../../lib/families-settings.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import type { FamiliesView, FamilyUser, SaveFamilies } from './refs.ts'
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
    (where) => layer[where].families[name]?.model !== undefined,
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
      model: spec.model,
      thinking: spec.thinking,
      color: spec.color,
      fast: spec.fast,
    }
    const changed = Object.fromEntries(
      Object.entries(own).filter(
        ([key, value]) =>
          value !== undefined && (!builtin || builtin[key as keyof FamilySpec] !== value),
      ),
    )
    if (!builtin || Object.keys(changed).length) saved[name] = changed
  }
  return saved
}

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
  const alias = mergeLayers(layers).families[DEFAULT_FAMILY].alias
  if (alias)
    throw new Error(
      `The default family is an alias of ${alias}: set ${alias}'s model in Settings › Agents & model families`,
    )
  const effective = mergeLayers(layers).families
  const families = familyOverridesOnly(
    {
      ...effective,
      [DEFAULT_FAMILY]: { ...effective[DEFAULT_FAMILY], model: name, thinking: thinkingLevel },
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
  const { aliases, own } = Object.groupBy(Object.entries(args.families), ([name]) =>
    current[name]?.alias ? 'aliases' : 'own',
  )
  for (const name of Object.keys(current))
    if (current[name].alias && !Object.hasOwn(args.families, name))
      throw new Error(
        `${name} is an alias of ${current[name].alias} that upstream's agents and features need: it can't be removed`,
      )
  for (const [name, spec] of Object.entries(args.families)) {
    const provider = name.includes('.') ? name.slice(0, name.indexOf('.')) : undefined
    if (provider && spec.model && !spec.model.startsWith(`${provider}/`))
      throw new Error(
        `${name} is a ${provider} family, so its model is a ${provider} model: for ${spec.model}, add a ${spec.model.slice(0, spec.model.indexOf('/'))} family with + Family`,
      )
  }
  for (const spec of Object.values(current))
    if (spec.alias && !Object.hasOwn(args.families, spec.alias))
      throw new Error(
        `${spec.alias} is what the ${Object.keys(current)
          .filter((name) => current[name].alias === spec.alias)
          .join(
            ', ',
          )} alias runs on: point the alias elsewhere in your settings before removing it`,
      )
  for (const [name, spec] of aliases ?? [])
    if (
      (['model', 'thinking', 'fast', 'color'] as const).some(
        (key) => spec[key] !== current[name][key],
      )
    )
      throw new Error(
        `${name} is an alias of ${current[name].alias} that upstream's agents and features need: change ${current[name].alias} instead`,
      )
  const saved = layers.from === 'project' ? layers.base.families : {}
  const families = {
    ...familyOverridesOnly(
      Object.fromEntries(own ?? []),
      mergeFamilies(layers.user, layers.project).families,
    ),
    ...Object.fromEntries(
      (aliases ?? []).flatMap(([name]) => (saved[name] ? [[name, saved[name]]] : [])),
    ),
  }
  const value = { families, assign: args.assign }
  parseFamilies(value)
  for (const [where, layer] of [
    [`${userSettingsPath(host.userHome)} (modelFamilies.families)`, layers.user],
    ["the project's .ultimate/settings.json (modelFamilies.families)", layers.project],
  ] as const)
    for (const name of Object.keys(layer.families))
      if (!Object.hasOwn(args.families, name) && !Object.hasOwn(BUILTIN_FAMILIES, name))
        throw new Error(`The ${name} family is defined in ${where}: remove it there`)
  for (const user of Object.keys(args.assign))
    if (!Object.hasOwn(FEATURES, user))
      throw new Error(
        `${user}: only features are assigned here; an agent's family is its definition's`,
      )
  for (const name of Object.values(args.assign))
    if (!Object.hasOwn(args.families, name) && !Object.hasOwn(BUILTIN_FAMILIES, name))
      throw new Error(`Unknown family ${name}`)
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

export async function moveFamily(host: ExtensionHost, name: string, to: 'user' | 'project') {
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
  const own = layers.from === 'project' ? layers.base : undefined
  const spec = (to === 'user' ? own : layers.user)?.families[name]
  if (!spec)
    throw new Error(
      to === 'user'
        ? `This project's save doesn't set ${name}: there is nothing to move`
        : `Your user settings don't set ${name}: there is nothing to move`,
    )
  const before = mergeLayers(layers).families
  const base = own ?? layers.base
  const { [name]: _moved, ...rest } = base.families
  await writeFamilies(
    host.userHome,
    host.projectRoot,
    omitEmptySettings({
      families: to === 'user' ? rest : { ...rest, [name]: { ...spec, ...base.families[name] } },
      assign: base.assign,
    }),
  )
  await updateSettings(userSettingsPath(host.userHome), (settings) => {
    const { families, ...other } = layers.user
    const { [name]: current, ...others } = families
    const next = to === 'user' ? { ...others, [name]: { ...current, ...spec } } : others
    const value = omitEmptySettings({ families: next, assign: other.assign })
    if (Object.keys(value).length) settings.modelFamilies = value
    else delete settings.modelFamilies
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
