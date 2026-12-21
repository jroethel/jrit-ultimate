import type { HookApi, ToolExecutionResult } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { imageFamilies, modelCallLimits } from '../models.ts'
import { mergeFamilies, parseFamilies } from '../../../lib/families.shared.ts'
import { context } from '../../../server/harness.ts'
import { readFamilies, readFamilyLayers } from '../../../lib/families-settings.ts'
import { temp } from '../../../test/helpers.ts'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

it('sums the usage it recorded per model call, without reading the nested results', async () => {
  const read: string[] = []
  const handlers = modelCallLimits(() => {
    throw new Error('no commits while summing')
  }).handlers as { afterTool: (...args: unknown[]) => Promise<ToolExecutionResult | undefined> }
  const api = {
    taskId: 7,
    snapshot: async (token: { definition: { kind: string } }) => {
      read.push(token.definition.kind)
      return {
        keys: ['c1', 'c2'],
        usage: { 'x/c1': { input: 1000, cost: 0.001 }, 'x/c2': { input: 500, cost: 0.002 } },
      }
    },
  } as unknown as HookApi
  const result = await handlers.afterTool(
    { id: 'x', name: 'codemode', arguments: {} },
    { output: [{ type: 'text', text: 'Script completed' }] },
    api,
    context,
  )
  expect(result?.output?.at(-1)).toEqual({
    type: 'text',
    text: 'models: 2 calls, 1.5k input tokens, ≈$0.003',
  })
  expect(read).toEqual(['codemode.model-calls'])
})

it('runs generateImages without a model on the visual family, skipping an entry without a login', async () => {
  const families = mergeFamilies(
    parseFamilies({
      families: {
        visual: { kind: 'image', order: [{ model: 'acme/banana' }, { model: 'other/pixels' }] },
      },
    }),
  )
  const handlers = imageFamilies(
    async () => families,
    async () => [],
  ).handlers as {
    beforeTool: (...args: unknown[]) => Promise<{ arguments?: unknown; block?: string }>
  }
  const api = {
    models: { getAvailableOfType: async () => [{ provider: 'other', id: 'pixels' }] },
  } as unknown as HookApi
  const call = (model: unknown) => ({
    id: 'c1',
    name: 'pi.codemode.models.generateImages',
    arguments: { model, context: null },
  })
  expect(await handlers.beforeTool(call(null), api, context)).toEqual({
    arguments: { model: { provider: 'other', id: 'pixels' }, context: null },
  })
  expect((await handlers.beforeTool(call('fast'), api, context))?.block).toMatch(
    /^fast is not an image family\. Name one of visual/,
  )
  const named = { provider: 'acme', id: 'banana' }
  expect(await handlers.beforeTool(call(named), api, context)).toBeUndefined()
})

it('refuses an image call when every model of its family is switched off, on all machines or this host', async () => {
  // 2026-12-21: both visual models were switched off in Settings, and models.generateImages(null, …) still made an
  // image on Nano Banana, because core read only the host's off list.
  const userHome = await temp('ultimate-image-off-')
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({ modelsOff: ['openrouter/google/gemini-nano-banana-3'] }),
  )
  await writeFile(
    join(userHome, '.ultimate/model-families.json'),
    JSON.stringify({ off: ['openrouter/google/gemini-3-pro-image'] }),
  )
  const handlers = imageFamilies(
    () => readFamilies(userHome, userHome, {}),
    async () => [],
  ).handlers as {
    beforeTool: (...args: unknown[]) => Promise<{ block?: string }>
  }
  const api = {
    models: {
      getAvailableOfType: async () => [
        { provider: 'openrouter', id: 'google/gemini-nano-banana-3' },
        { provider: 'openrouter', id: 'google/gemini-3-pro-image' },
      ],
    },
  } as unknown as HookApi
  const call = { id: 'c1', name: 'pi.codemode.models.generateImages', arguments: { model: null } }
  expect((await handlers.beforeTool(call, api, context))?.block).toBe(
    'every model of family visual is switched off: turn one on in Settings › Agents & model families › Providers, or add a model to the family',
  )
})

it('refuses an image or classifier call that names a switched-off model, before any provider call', async () => {
  // 2026-12-21: with both image models switched off, a call naming one directly still reached the provider.
  const userHome = await temp('ultimate-named-off-')
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({ modelsOff: ['openrouter/google/gemini-nano-banana-3'] }),
  )
  await writeFile(
    join(userHome, '.ultimate/model-families.json'),
    JSON.stringify({ off: ['typesafe/jev-1'] }),
  )
  const handlers = imageFamilies(
    () => readFamilies(userHome, userHome, {}),
    async () => (await readFamilyLayers(userHome, userHome, {})).off,
  ).handlers as { beforeTool: (...args: unknown[]) => Promise<{ block?: string } | undefined> }
  const api = {
    models: {
      getAvailableOfType: async () => {
        throw new Error('no provider call for a switched-off model')
      },
    },
  } as unknown as HookApi
  const call = (tool: string, model: string) => {
    const [provider, ...id] = model.split('/')
    return {
      id: 'c1',
      name: `pi.codemode.models.${tool}`,
      arguments: { model: { provider, id: id.join('/') } },
    }
  }
  const off = (model: string) =>
    `${model} is switched off: turn it on in Settings › Agents & model families › Providers`
  const banana = 'openrouter/google/gemini-nano-banana-3'
  expect((await handlers.beforeTool(call('generateImages', banana), api, context))?.block).toBe(
    off(banana),
  )
  expect((await handlers.beforeTool(call('classify', 'typesafe/jev-1'), api, context))?.block).toBe(
    off('typesafe/jev-1'),
  )
  expect(
    await handlers.beforeTool(call('classify', 'typesafe/jev-2'), api, context),
  ).toBeUndefined()
})
