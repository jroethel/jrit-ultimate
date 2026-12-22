import type { Agent } from '@earendil-works/pi-durable'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  defaultAgent,
  defaultModel,
  definitionAgent,
  definitionFallback,
  definitionFamily,
  onFamily,
} from '../lib/agents.ts'
import { definitionRuns, mergeFamilies, parseFamilies } from '../lib/families.shared.ts'
import { readFamilies } from '../lib/families-settings.ts'
import { temp } from './helpers.ts'

const opus = { provider: 'claude-code', modelId: 'claude-opus-5-5' }

it('starts a branch on the configured default whose login is gone, never on the first model with a login', () => {
  // omarchy-config, 2026-10-29: Claude Code's default login logged out while a paid Anthropic key stayed; the dream
  // branch @ultimate started then ran on anthropic/claude-fable-5, the first model in the available list.
  const available = [
    { provider: 'anthropic', id: 'claude-fable-5' },
    { provider: 'anthropic', id: 'claude-opus-5-5' },
    { provider: 'openai-codex', id: 'gpt-6.1-sol' },
  ]
  const settings = {
    getDefaultProvider: () => opus.provider,
    getDefaultModel: () => opus.modelId,
  }
  const runtime = {
    getAvailableSnapshot: () => available,
    getModel: () => undefined,
  } as unknown as ModelRuntime
  // The branch tool: the coordinator's family (the default, on Claude Code) over the default model.
  const coordinator = {
    name: 'coordinator',
    description: 'Coordinates',
    path: 'coordinator.md',
    instructions: '',
    runs: { family: 'default', model: opus, thinking: 'high' as const, via: 'family' as const },
  }
  const parent = {
    tools: [],
    deferred: [],
    extensions: [],
    model: defaultModel(available, settings, opus),
  } as unknown as Agent
  expect(definitionAgent(coordinator, parent, runtime).model).toEqual(opus)
  // The branch tool's `family`: the coordinator runs on that family's model and thinking; an unknown one fails.
  const families = mergeFamilies({
    families: { lead: { model: 'anthropic/claude-fable-5', thinking: 'xhigh' } },
    assign: {},
  })
  const lead = definitionAgent(onFamily(coordinator, 'lead', families, available), parent, runtime)
  expect(lead).toMatchObject({
    model: { provider: 'anthropic', modelId: 'claude-fable-5' },
    thinkingLevel: 'xhigh',
  })
  // It runs as the family it was started on, recorded for its label (#550837), the default one too.
  expect(definitionFamily(onFamily(coordinator, 'lead', families, available), lead)).toBe('lead')
  expect(definitionFamily(coordinator, { model: opus })).toBe('default')
  expect(() => onFamily(coordinator, 'huge', families, available)).toThrow(
    'Unknown family: huge. Families: default, review, fast, tiny, design, lead',
  )
  // With nothing configured, a new conversation still starts on a model with a login.
  const none = { getDefaultProvider: () => undefined, getDefaultModel: () => undefined }
  expect(defaultModel(available, none)).toEqual({
    provider: 'anthropic',
    modelId: 'claude-fable-5',
  })
})

it('answers the default model and its thinking level together', () => {
  // #552043: Get ready saved a default model and thinking level, but a branch took the model from the default and the
  // thinking level from what the root had stored.
  const available = [{ provider: opus.provider, id: opus.modelId }]
  const pi = {
    getDefaultProvider: () => 'openai-codex',
    getDefaultModel: () => 'gpt-6.1-sol',
    getDefaultThinkingLevel: () => 'low' as const,
  }
  expect(
    defaultAgent(available, pi, {
      model: 'claude-code/claude-opus-5-5',
      thinking: 'high',
      color: 'sky',
    }),
  ).toEqual({ model: opus, thinkingLevel: 'high' })
  // A default family without a thinking level of its own follows Pi's.
  expect(
    defaultAgent(available, pi, { model: 'claude-code/claude-opus-5-5', color: 'sky' }),
  ).toEqual({ model: opus, thinkingLevel: 'low' })
})

it("skips a model that is off on this host for agents, and fails loudly when a family's every model is off", async () => {
  // deploy-kit, 2026-12-20: ovh-vps has a Claude Code login but no Fable, and listed Fable as off there; core ignored
  // that list, so a subagent whose family led with Fable still started on it.
  const userHome = await temp('ultimate-off-')
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/model-families.json'),
    JSON.stringify({
      off: ['claude-code/claude-fable-5-2'],
      recent: {
        families: {
          design: {
            order: [
              { model: 'claude-code/claude-fable-5-2' },
              { model: 'claude-code/claude-opus-5-5', thinking: 'high' },
            ],
          },
          lead: { order: [{ model: 'claude-code/claude-fable-5-2' }] },
        },
      },
    }),
  )
  const families = await readFamilies(userHome, userHome, {})
  const available = [
    { provider: 'claude-code', id: 'claude-fable-5-2' },
    { provider: 'claude-code', id: 'claude-opus-5-5' },
  ]
  const runtime = {
    getAvailableSnapshot: () => available,
    getModel: () => undefined,
  } as unknown as ModelRuntime
  const parent = { tools: [], deferred: [], extensions: [], model: opus } as unknown as Agent
  const designer = { name: 'designer', description: '', path: 'designer.md', instructions: '' }
  const runs = definitionRuns({ family: 'design' }, families)
  expect(definitionAgent({ ...designer, runs }, parent, runtime)).toMatchObject({
    model: opus,
    thinkingLevel: 'high',
  })
  expect(() => onFamily(designer, 'lead', families, available)).toThrow(
    'every model of family lead is switched off',
  )
  expect(
    definitionFallback(
      { ...designer, runs: definitionRuns({ family: 'lead' }, families) },
      available,
    ),
  ).toMatchObject({
    reason: expect.stringContaining('every model of family lead is switched off'),
  })
})

it('names a family that resolves to no model instead of running it on the parent quietly', () => {
  // 2026-12-20: three Ultimates on old code read a newer families shape as families without a model, and their
  // workers, scouts and reviewers ran on the parent's model for hours with no reason given anywhere.
  const families = mergeFamilies(parseFamilies({ families: { scouting: { color: 'teal' } } }))
  const scout = {
    name: 'scout',
    description: '',
    path: 'scout.md',
    instructions: '',
    family: 'scouting',
  }
  expect(
    definitionFallback({ ...scout, runs: definitionRuns({ family: 'scouting' }, families) }, []),
  ).toEqual({
    reason: 'family scouting has no model: give it a model in Settings › Agents & model families',
  })
  const worker = { ...scout, family: undefined }
  expect(definitionFallback({ ...worker, runs: definitionRuns({}, families) }, [])).toBeUndefined()
})
