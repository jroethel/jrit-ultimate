import type { HookApi, ToolExecutionResult } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { imageFamilies, modelCallLimits } from '../models.ts'
import { mergeFamilies, parseFamilies } from '../../../lib/families.shared.ts'
import { context } from '../../../server/harness.ts'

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
  const handlers = imageFamilies(async () => families).handlers as {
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
