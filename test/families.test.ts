import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  aliasProblem,
  BUILTIN_FAMILIES,
  definitionRuns,
  familyTitle,
  firstRunnable,
  mergeFamilies,
  parseFamilies,
} from '../lib/families.shared.ts'
import {
  familySetIn,
  readFamilies,
  readFamilyLayers,
  writeFamilies,
} from '../lib/families-settings.ts'
import { temp } from './helpers.ts'

const families = (value: unknown, project?: unknown) =>
  mergeFamilies(parseFamilies(value), parseFamilies(project))

it('runs a definition on its pin, else its family, else the default family', () => {
  const config = families({
    families: { fast: { model: 'acme/quick' }, local: { model: 'vllm/current', thinking: 'low' } },
    // An agent's family lives in its definition: an old settings assignment no longer moves it.
    assign: { 'agent/worker': 'local' },
  })
  const pin = { provider: 'acme', modelId: 'big' }
  expect(definitionRuns({ family: 'fast' }, config)).toEqual({
    family: 'fast',
    model: { provider: 'acme', modelId: 'quick' },
    via: 'family',
  })
  expect(definitionRuns({ model: pin, family: 'fast' }, config)).toEqual({
    model: pin,
    via: 'pin',
  })
  // The family's thinking applies unless the definition sets its own.
  expect(definitionRuns({ family: 'local' }, config).thinking).toBe('low')
  expect(definitionRuns({ family: 'local', thinking: 'max' }, config).thinking).toBe('max')
  // The default family runs the parent's model; an unknown family falls back to it.
  expect(definitionRuns({}, config)).toEqual({ family: 'default', via: 'family' })
  expect(definitionRuns({ family: 'gone' }, config)).toEqual({
    family: 'default',
    via: 'family',
  })
})

it('merges the project over the user over the built-ins, field by field', () => {
  const config = families(
    { families: { tiny: { model: 'acme/mini' }, local: { model: 'vllm/current' } } },
    { families: { tiny: { thinking: 'high' } } },
  )
  expect(config.families.tiny).toMatchObject({
    model: 'acme/mini',
    thinking: 'high',
    color: 'emerald',
  })
  expect(config.families.local.model).toBe('vllm/current')
  expect(config.families.local.color).toBeTruthy()
  expect(() => parseFamilies({ families: { Bad: {} } })).toThrow('lowercase')
})

it("keeps each project's families and starts a project without its own from the first save", async () => {
  const userHome = await temp('ultimate-families-')
  const [a, b, c] = ['a', 'b', 'c'].map((name) => join(userHome, name))
  for (const root of [a, b, c]) await mkdir(root)
  const tiny = async (root: string) =>
    (await readFamilyLayers(userHome, root, {})).from +
    ' ' +
    (await readFamilies(userHome, root, {})).families.tiny.model
  expect(await tiny(a)).toBe('builtin openai-codex/gpt-6-luna')
  await writeFamilies(userHome, a, { families: { tiny: { model: 'vllm/a' } } })
  await writeFamilies(userHome, b, { families: { tiny: { model: 'vllm/b' } } })
  // Each keeps its own; a project that never saved starts from the first save, a's.
  expect(await tiny(a)).toBe('project vllm/a')
  expect(await tiny(b)).toBe('project vllm/b')
  expect(await tiny(c)).toBe('recent vllm/a')
  // The project's team settings apply over the most recent families, and its own families apply over them.
  const team = { modelFamilies: { families: { tiny: { model: 'acme/team' } } } }
  expect((await readFamilies(userHome, c, team)).families.tiny.model).toBe('acme/team')
  expect((await readFamilies(userHome, a, team)).families.tiny.model).toBe('vllm/a')
})

it('changes only its own project when another project saves', async () => {
  const userHome = await temp('ultimate-families-')
  const [ultimate, archaeology, fresh] = ['ultimate', 'archaeology', 'fresh'].map((name) =>
    join(userHome, name),
  )
  for (const root of [ultimate, archaeology, fresh]) await mkdir(root)
  const model = async (root: string) =>
    (await readFamilies(userHome, root, {})).families.default.model
  await writeFamilies(userHome, ultimate, { families: { default: { model: 'acme/opus' } } })
  await writeFamilies(userHome, archaeology, { families: { default: { model: 'acme/gemini' } } })
  expect(await model(archaeology)).toBe('acme/gemini')
  expect(await model(ultimate)).toBe('acme/opus')
  expect(await model(fresh)).toBe('acme/opus')
})

it("starts every project from the user's modelFamilies, under the saved and team families", async () => {
  const userHome = await temp('ultimate-families-')
  const [saved, fresh] = ['saved', 'fresh'].map((name) => join(userHome, name))
  for (const root of [saved, fresh, join(userHome, '.ultimate')]) await mkdir(root)
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({
      modelFamilies: { families: { review: { model: 'acme/review' } } },
    }),
  )
  await writeFamilies(userHome, saved, { families: { review: { color: 'indigo' } } })
  const review = async (root: string, settings = {}) =>
    (await readFamilies(userHome, root, settings)).families.review
  expect((await review(saved)).model).toBe('acme/review')
  expect((await review(saved)).color).toBe('indigo')
  expect((await review(fresh)).model).toBe('acme/review')
  const team = { modelFamilies: { families: { review: { model: 'acme/team' } } } }
  expect((await review(fresh, team)).model).toBe('acme/team')
})

it('names the layers that set a family, in the order they apply', async () => {
  const userHome = await temp('ultimate-families-')
  const [saved, fresh] = ['saved', 'fresh'].map((name) => join(userHome, name))
  for (const root of [saved, fresh, join(userHome, '.ultimate')]) await mkdir(root)
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({ modelFamilies: { families: { review: { model: 'acme/review' } } } }),
  )
  const team = { modelFamilies: { families: { review: { thinking: 'low' }, lab: {} } } }
  const setIn = async (root: string, name: string) =>
    familySetIn(await readFamilyLayers(userHome, root, team), name)
  expect(await setIn(saved, 'review')).toEqual(['user', 'team'])
  expect(await setIn(saved, 'tiny')).toEqual([])
  await writeFamilies(userHome, saved, { families: { review: { color: 'indigo' } } })
  expect(await setIn(saved, 'review')).toEqual(['user', 'team', 'project'])
  expect(await setIn(fresh, 'review')).toEqual(['user', 'recent', 'team'])
  expect(await setIn(fresh, 'lab')).toEqual(['team'])
})

it('runs a family on its order and resolves the names it carries, upstream ones included', () => {
  const order = [
    { model: 'claude-code/claude-opus-5-5', thinking: 'high' },
    { model: 'zai/glm-5.3' },
  ]
  const config = families({
    families: {
      flash: { order: [{ model: 'claude-code/claude-sonnet-5-5' }], aliases: ['fast'] },
      lead: { order, aliases: ['claude-code.opus'] },
    },
  })
  expect(familyTitle('claude-code.opus')).toBe('claude-code · opus')
  expect(config.families.lead).toMatchObject({
    model: 'claude-code/claude-opus-5-5',
    thinking: 'high',
    order,
  })
  expect(config.families.fast).toMatchObject({
    alias: 'flash',
    model: 'claude-code/claude-sonnet-5-5',
  })
  expect(definitionRuns({ family: 'claude-code.opus' }, config)).toMatchObject({
    family: 'claude-code.opus',
    model: { provider: 'claude-code', modelId: 'claude-opus-5-5' },
    thinking: 'high',
  })
  const glmOnly = (ref: { provider: string }) => ref.provider === 'zai'
  expect(firstRunnable(definitionRuns({ family: 'lead' }, config), undefined, glmOnly)).toEqual({
    model: { provider: 'zai', modelId: 'glm-5.3' },
  })
  expect(() => parseFamilies({ families: { tiny: { alias: 'lead' } } })).toThrow(
    'move it to aliases',
  )
  expect(() =>
    parseFamilies({ families: { lead: { model: 'a/b', order: [{ model: 'a/b' }] } } }),
  ).toThrow('not both')
  expect(() => parseFamilies({ families: { lead: { order: [] } } })).toThrow('best first')
  expect(() => parseFamilies({ families: { 'zai.': {} } })).toThrow('then . and the model family')
  // 2026-12-20: Ultimates on old code read a newer family shape as families without a model and said nothing.
  expect(() => parseFamilies({ families: { lead: { entries: [{ model: 'a/b' }] } } })).toThrow(
    'modelFamilies.families.lead.entries is not a family setting',
  )
  expect(
    parseFamilies({
      families: Object.fromEntries(
        Object.entries(BUILTIN_FAMILIES).map(([name, spec]) => [
          name,
          { ...spec, fast: true, aliases: [`${name}-x`] },
        ]),
      ),
    }).families.visual.kind,
  ).toBe('image')
  expect(aliasProblem({ a: { aliases: ['fast'] }, b: { aliases: ['fast'] } }, 'fast')).toMatch(
    'carried by a and b',
  )
})

it('keeps an image family for generateImages and refuses an agent on it with the fix', () => {
  const config = families({ families: { stills: { kind: 'image', model: 'acme/pixels' } } })
  expect(config.families.visual.kind).toBe('image')
  expect(config.families.stills).toMatchObject({ kind: 'image', model: 'acme/pixels' })
  expect(() => definitionRuns({ family: 'visual' }, config)).toThrow(
    "visual is an image family, which only models.generateImages uses: run the agent on a chat family (fast, default…) and have it call models.generateImages('visual', …)",
  )
  expect(() => parseFamilies({ families: { clips: { kind: 'video', model: 'a/b' } } })).toThrow(
    'kind must be "image"',
  )
})
