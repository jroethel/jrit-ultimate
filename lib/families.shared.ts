import type { ModelThinkingLevel } from '@earendil-works/pi-ai'

export type ModelRef = { provider: string; modelId: string }

export type FamilyEntry = { model: string; thinking?: ModelThinkingLevel }

export type FamilyKind = 'image'

export type FamilySpec = {
  kind?: FamilyKind
  model?: string
  thinking?: ModelThinkingLevel
  color?: string
  fast?: boolean
  order?: FamilyEntry[]
  aliases?: string[]
  alias?: string
  off?: true
}

export type Families = {
  families: Record<string, FamilySpec & { color: string }>
  assign: Record<string, string>
}

export const DEFAULT_FAMILY = 'default'

export const FAMILY_COLORS = {
  sky: '#38bdf8',
  violet: '#a78bfa',
  amber: '#f59e0b',
  emerald: '#34d399',
  pink: '#f472b6',
  orange: '#fb923c',
  teal: '#2dd4bf',
  rose: '#fb7185',
  lime: '#a3e635',
  indigo: '#818cf8',
  slate: '#94a3b8',
} as const
export type FamilyColor = keyof typeof FAMILY_COLORS

export const BUILTIN_FAMILIES: Record<string, FamilySpec & { color: FamilyColor }> = {
  default: { color: 'sky' },
  review: {
    model: 'openai-codex/gpt-6-astra',
    thinking: 'high',
    color: 'violet',
  },
  fast: { model: 'openai-codex/gpt-6.1-sol', color: 'amber' },
  tiny: { model: 'openai-codex/gpt-6-luna', thinking: 'low', color: 'emerald' },
  design: { model: 'claude-code/claude-opus-5-5', color: 'pink' },
  visual: {
    kind: 'image',
    order: [
      { model: 'openrouter/google/gemini-nano-banana-3' },
      { model: 'openrouter/google/gemini-3-pro-image' },
    ],
    color: 'teal',
  },
}

export const IMAGE_FAMILY = 'visual'

export const IMAGE_FAMILY_NOTE =
  'For image and video work: models.generateImages and the agents that call it use its order; no agent runs on it, and no video model exists yet'

const imageFamilyProblem = (name: string) =>
  `${name} is an image family, which only models.generateImages uses: run the agent on a chat family (fast, default…) and have it call models.generateImages('${name}', …)`

export const FEATURES = {
  summaries: {
    family: 'tiny',
    label: 'Summaries',
    description: 'Titles, summaries, reply summaries and tree abstracts',
  },
  preview: {
    family: 'fast',
    label: 'Previews',
    description: 'The one model every agent of an `instance start` preview runs on',
  },
} as const
export type Feature = keyof typeof FEATURES

export const RECOMMENDED_MODELS = ['claude-code/claude-opus-5-5', 'openai-codex/gpt-6-astra']
export const RECOMMENDED_THINKING: ModelThinkingLevel = 'high'

export const agentUser = (name: string) => `agent/${name}`

const levels = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
export const isFamilyName = (name: string) =>
  /^[a-z][a-z0-9-]{0,23}(\.[a-z0-9][a-z0-9.-]{0,31})?$/.test(name)
const familyKeys = new Set(['kind', 'model', 'thinking', 'color', 'fast', 'order', 'aliases'])
const nameRule = 'lowercase letters, digits and -, then . and the model family'
const isRef = (value: string) => /^[^/\s]+\/\S+$/.test(value)

export function parseFamilies(value: unknown): {
  families: Record<string, FamilySpec>
  assign: Record<string, string>
} {
  if (value === undefined) return { families: {}, assign: {} }
  if (!isObject(value)) throw new Error('modelFamilies must be an object')
  const families: Record<string, FamilySpec> = {}
  const assign: Record<string, string> = {}
  if (value.families !== undefined && !isObject(value.families))
    throw new Error('modelFamilies.families must be an object')
  for (const [name, spec] of Object.entries(value.families ?? {})) {
    if (!isFamilyName(name)) throw new Error(`modelFamilies.families.${name}: ${nameRule}`)
    if (!isObject(spec)) throw new Error(`modelFamilies.families.${name} must be an object`)
    const { kind, model, thinking, color, fast, order, aliases } = spec
    if (kind !== undefined && kind !== 'image')
      throw new Error(`modelFamilies.families.${name}.kind must be "image" or left out (chat)`)
    if ('alias' in spec)
      throw new Error(
        `modelFamilies.families.${name}.alias: a family now carries the names it stands in for; move it to aliases on the family it pointed at`,
      )
    const unknown = Object.keys(spec).find((key) => !familyKeys.has(key))
    if (unknown)
      throw new Error(
        `modelFamilies.families.${name}.${unknown} is not a family setting (${[...familyKeys].join(', ')}): this Ultimate may be older than the file, so update it, or remove the key`,
      )
    if (
      aliases !== undefined &&
      (!Array.isArray(aliases) ||
        !aliases.every((each) => typeof each === 'string' && isFamilyName(each) && each !== name))
    )
      throw new Error(`modelFamilies.families.${name}.aliases must list other family names`)
    if (model !== undefined && (typeof model !== 'string' || !isRef(model)))
      throw new Error(`modelFamilies.families.${name}.model must be "provider/id"`)
    if (order !== undefined && model !== undefined)
      throw new Error(
        `modelFamilies.families.${name}: set order or model, not both; model is order's first entry`,
      )
    if (
      order !== undefined &&
      (!Array.isArray(order) ||
        !order.length ||
        !order.every(
          (entry) =>
            isObject(entry) &&
            typeof entry.model === 'string' &&
            isRef(entry.model) &&
            (entry.thinking === undefined ||
              (typeof entry.thinking === 'string' && levels.has(entry.thinking))),
        ))
    )
      throw new Error(
        `modelFamilies.families.${name}.order must list { "model": "provider/id", "thinking"? } entries, best first`,
      )
    if (thinking !== undefined && (typeof thinking !== 'string' || !levels.has(thinking)))
      throw new Error(
        `modelFamilies.families.${name}.thinking must be one of ${[...levels].join(', ')}`,
      )
    if (fast !== undefined && typeof fast !== 'boolean')
      throw new Error(`modelFamilies.families.${name}.fast must be a boolean`)
    if (color !== undefined && (typeof color !== 'string' || !Object.hasOwn(FAMILY_COLORS, color)))
      throw new Error(
        `modelFamilies.families.${name}.color must be one of ${Object.keys(FAMILY_COLORS).join(', ')}`,
      )
    families[name] = {
      ...(kind ? { kind } : {}),
      ...(model ? { model } : {}),
      ...(thinking ? { thinking: thinking as ModelThinkingLevel } : {}),
      ...(color ? { color } : {}),
      ...(fast !== undefined ? { fast } : {}),
      ...(order
        ? {
            order: (order as FamilyEntry[]).map((entry) => ({
              model: entry.model,
              ...(entry.thinking ? { thinking: entry.thinking } : {}),
            })),
          }
        : {}),
      ...(aliases?.length ? { aliases: aliases as string[] } : {}),
    }
  }
  if (value.assign !== undefined && !isObject(value.assign))
    throw new Error('modelFamilies.assign must be an object')
  for (const [user, family] of Object.entries(value.assign ?? {})) {
    if (typeof family !== 'string' || !isFamilyName(family))
      throw new Error(`modelFamilies.assign.${user} must be a family name`)
    assign[user] = family
  }
  return { families, assign }
}

export function mergeFamilies(...layers: ReturnType<typeof parseFamilies>[]): Families {
  const families: Families['families'] = structuredClone(BUILTIN_FAMILIES)
  const assign: Record<string, string> = {}
  const palette = Object.keys(FAMILY_COLORS)
  for (const layer of layers) {
    for (const [name, spec] of Object.entries(layer.families)) {
      const color = families[name]?.color ?? palette[Object.keys(families).length % palette.length]
      const replaces = spec.order
        ? { model: undefined, thinking: undefined }
        : spec.model
          ? { order: undefined }
          : {}
      families[name] = {
        ...families[name],
        ...replaces,
        ...spec,
        color: spec.color ?? color,
      }
    }
    Object.assign(assign, layer.assign)
  }
  for (const spec of Object.values(families)) {
    if (spec.order) {
      spec.model = spec.order[0].model
      spec.thinking = spec.order[0].thinking ?? spec.thinking
      if (!spec.thinking) delete spec.thinking
    } else if (spec.model)
      spec.order = [
        {
          model: spec.model,
          ...(spec.thinking ? { thinking: spec.thinking } : {}),
        },
      ]
  }
  for (const [name, spec] of Object.entries(families))
    for (const alias of spec.aliases ?? []) {
      const { aliases: _carried, ...carrier } = spec
      families[alias] = { ...carrier, alias: name }
    }
  return { families, assign }
}

export const refOf = (value: string | undefined): ModelRef | undefined => {
  const slash = value?.indexOf('/') ?? -1
  return value && slash > 0
    ? { provider: value.slice(0, slash), modelId: value.slice(slash + 1) }
    : undefined
}
export const refName = (ref: ModelRef) => `${ref.provider}/${ref.modelId}`

export const familyTitle = (name: string) =>
  name === DEFAULT_FAMILY
    ? 'Ultimate'
    : name.includes('.')
      ? name.replace('.', ' · ')
      : name.charAt(0).toUpperCase() + name.slice(1).replaceAll('-', ' ')

export const aliasProblem = (families: Record<string, FamilySpec>, name: string) => {
  const carriers = Object.entries(families).filter(([, spec]) => spec.aliases?.includes(name))
  if (carriers.length > 1)
    return `${name} is carried by ${carriers.map(([each]) => each).join(' and ')}: keep it in one family's aliases`
  if (
    carriers.length &&
    Object.hasOwn(families, name) &&
    !families[name].alias &&
    !Object.hasOwn(BUILTIN_FAMILIES, name)
  )
    return `${name} is a family and an alias of ${carriers[0][0]}: rename the family or drop the alias`
  return undefined
}

export const familyColor = (color: string | undefined) =>
  color && Object.hasOwn(FAMILY_COLORS, color)
    ? FAMILY_COLORS[color as FamilyColor]
    : FAMILY_COLORS.slate

export function definitionRuns(
  definition: { model?: ModelRef; thinking?: ModelThinkingLevel; family?: string },
  config: Families,
): {
  family?: string
  model?: ModelRef
  thinking?: ModelThinkingLevel
  order?: FamilyEntry[]
  via: 'pin' | 'family'
  off?: true
} {
  if (definition.model)
    return { model: definition.model, thinking: definition.thinking, via: 'pin' }
  const wanted = definition.family ?? DEFAULT_FAMILY
  const family = Object.hasOwn(config.families, wanted) ? wanted : DEFAULT_FAMILY
  const spec = config.families[family]
  if (spec.kind) throw new Error(imageFamilyProblem(family))
  if (spec.off) return { family, via: 'family', off: true }
  const defaultFamilyInheritsParentModel = family === DEFAULT_FAMILY
  const model = defaultFamilyInheritsParentModel ? undefined : refOf(spec.model)
  const thinking = definition.thinking ?? spec.thinking
  const order =
    !defaultFamilyInheritsParentModel && (spec.order?.length ?? 0) > 1 ? spec.order : undefined
  return {
    family,
    ...(model ? { model } : {}),
    ...(thinking ? { thinking } : {}),
    ...(order ? { order } : {}),
    via: 'family',
  }
}

export const allOff = (family: string) =>
  `every model of family ${family} is switched off: turn one on in Settings › Agents & model families › Providers, or add a model to the family`

export function firstRunnable(
  runs: { model?: ModelRef; thinking?: ModelThinkingLevel; order?: FamilyEntry[] },
  ownThinking: ModelThinkingLevel | undefined,
  loggedIn: (ref: ModelRef) => boolean,
): { model?: ModelRef; thinking?: ModelThinkingLevel } {
  const entry = runs.order?.find((each) => loggedIn(refOf(each.model)!))
  if (!entry || entry === runs.order?.[0]) return runs
  return { model: refOf(entry.model), thinking: ownThinking ?? entry.thinking }
}
