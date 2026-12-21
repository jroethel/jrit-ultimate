import { defineDoc, hook, ToolTask } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { CODEMODE_TOOL_NAME } from '@earendil-works/pi-durable/codemode'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { allOff, IMAGE_FAMILY, refOf } from '../../lib/families.shared.ts'
import type { Families } from '../../lib/families.shared.ts'

export const MAX_MODEL_CALLS = 1_000
const MODEL_TOOL_PREFIX = 'pi.codemode.models.'

const Admissions = defineDoc<{
  keys: string[]
  usage: Record<string, { input: number; cost: number }>
}>({
  kind: 'codemode.model-calls',
  scope: 'task',
  version: 1,
  initial: () => ({ keys: [], usage: {} }),
  checkpointWhen: checkpointEvery(100),
})

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const dollars = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumSignificantDigits: 3,
})

export const modelCallLimits = (harness: () => Harness) =>
  hook(ToolTask, {
    async beforeTool(call, api, context) {
      if (!call.name.startsWith(MODEL_TOOL_PREFIX) || !call.parent) return undefined
      const parent = call.parent.taskId
      const admitted = await harness().commit(async (tx) => {
        const input = (await tx.task(api.taskId))?.input
        const key =
          input && typeof input === 'object' && 'key' in input && typeof input.key === 'string'
            ? input.key
            : undefined
        if (key === undefined) throw new Error('Missing nested model call')
        const { keys } = await tx.doc(Admissions, parent)
        if (keys.includes(key)) return true
        if (keys.length >= MAX_MODEL_CALLS) return false
        keys.push(key)
        return true
      }, context)
      return admitted
        ? undefined
        : { block: `models: at most ${MAX_MODEL_CALLS} classify/generateImages calls per script` }
    },
    async afterTool(call, result, api, context) {
      if (call.name.startsWith(MODEL_TOOL_PREFIX) && call.parent) {
        if (result.structuredOutput === undefined) return undefined
        const parent = call.parent.taskId
        const usage = { input: result.usage?.input ?? 0, cost: result.usage?.cost?.total ?? 0 }
        await harness().commit(async (tx) => {
          ;(await tx.doc(Admissions, parent)).usage[call.id] = usage
        }, context)
        return undefined
      }
      if (call.name !== CODEMODE_TOOL_NAME || call.parent) return undefined
      const usage = Object.values(
        (await api.snapshot(Admissions, api.taskId, context))?.usage ?? {},
      )
      if (!usage.length) return undefined
      const calls = usage.length
      const tokens = usage.reduce((sum, item) => sum + item.input, 0)
      const cost = usage.reduce((sum, item) => sum + item.cost, 0)
      const text = `models: ${calls} ${calls === 1 ? 'call' : 'calls'}, ${compact.format(tokens).toLowerCase()} input tokens, ≈${dollars.format(cost)}`
      return { ...result, output: [...(result.output ?? []), { type: 'text', text }] }
    },
  })

const GENERATE_IMAGES = `${MODEL_TOOL_PREFIX}generateImages`

const namedModel = ({
  name,
  arguments: { model },
}: {
  name: string
  arguments: Record<string, unknown>
}) =>
  name.startsWith(MODEL_TOOL_PREFIX) &&
  model &&
  typeof model === 'object' &&
  'provider' in model &&
  'id' in model
    ? `${String(model.provider)}/${String(model.id)}`
    : undefined

const familyCall = (call: { name: string; arguments: Record<string, unknown> }) => {
  const named = call.arguments.model
  return call.name !== GENERATE_IMAGES || (named !== null && typeof named !== 'string')
    ? undefined
    : (named ?? IMAGE_FAMILY)
}

export const imageFamilies = (
  families: () => Promise<Families>,
  off: () => Promise<readonly string[]>,
) =>
  hook(ToolTask, {
    async beforeTool(call, api) {
      const switched = namedModel(call)
      if (switched && (await off()).includes(switched))
        return {
          block: `${switched} is switched off: turn it on in Settings › Agents & model families › Providers`,
        }
      const name = familyCall(call)
      if (!name) return undefined
      const all = (await families()).families
      const spec = Object.hasOwn(all, name) ? all[name] : undefined
      const named = Object.keys(all).filter((each) => all[each].kind)
      if (!spec?.kind)
        return {
          block: `${name} is not an image family. Name one of ${named.join(', ')}, or pass a model from models.getAvailableOfType("image")`,
        }
      if (spec.off) return { block: allOff(name) }
      const available = await api.models.getAvailableOfType('image')
      const entry = spec.order?.find(({ model }) =>
        available.some((each) => `${each.provider}/${each.id}` === model),
      )
      if (!entry)
        return {
          block: `No model of the ${name} family has a login here (${(spec.order ?? []).map(({ model }) => model).join(', ')}): log in to its provider, or add a logged-in image model to ${name} in Settings`,
        }
      const ref = refOf(entry.model)!
      return {
        arguments: { ...call.arguments, model: { provider: ref.provider, id: ref.modelId } },
      }
    },
    async afterTool(call, result) {
      const name = familyCall(call)
      const output = result.structuredOutput
      if (
        !name ||
        !result.isError ||
        !output ||
        typeof output !== 'object' ||
        Array.isArray(output)
      )
        return undefined
      const order = (await families()).families[name]?.order ?? []
      const failed = result.output?.[0]?.type === 'text' ? result.output[0].text : ''
      const at = order.findIndex(({ model }) => failed.includes(` ${model} `))
      const next = order[at + 1]?.model
      const note = `The ${name} family's ${order[at]?.model ?? 'model'} failed${next ? `; its next entry is ${next}: move it up in Settings › Agents & model families, or name it in the call` : '; it has no next entry'}.`
      return {
        ...result,
        structuredOutput: {
          ...output,
          errorMessage: `${typeof output.errorMessage === 'string' ? `${output.errorMessage} ` : ''}${note}`,
        },
      }
    },
  })
