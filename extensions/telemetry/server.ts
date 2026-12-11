import { defineExtension } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import type { ActionContext } from '../../server/actions.ts'
import type { CallRow } from '../../server/trace.ts'
import { TelemetryAction } from './refs.ts'
import type { Usage } from './refs.ts'

const PAGE = 1000
const empty = (): Usage => ({ calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 })

export function summarize(calls: Iterable<CallRow>) {
  const models = new Map<string, Usage>()
  const conversations = new Map<ConversationId | undefined, Usage>()
  for (const call of calls) {
    const result = call.ok && call.result ? (JSON.parse(call.result) as Partial<Usage>) : {}
    for (const sum of [
      models.get(call.name) ?? models.set(call.name, empty()).get(call.name)!,
      conversations.get(call.conversation) ??
        conversations.set(call.conversation, empty()).get(call.conversation)!,
    ]) {
      sum.calls++
      sum.input += result.input ?? 0
      sum.output += result.output ?? 0
      sum.cacheRead += result.cacheRead ?? 0
      sum.cacheWrite += result.cacheWrite ?? 0
      sum.cost += result.cost ?? 0
    }
  }
  const byCost = (a: Usage, b: Usage) => b.cost - a.cost || b.calls - a.calls
  return {
    models: [...models].map(([model, usage]) => ({ model, ...usage })).toSorted(byCost),
    conversations: [...conversations]
      .map(([conversation, usage]) => ({
        ...(conversation === undefined ? {} : { conversation }),
        ...usage,
      }))
      .toSorted(byCost),
  }
}

function* modelCalls(host: ActionContext['host'], since: number) {
  let after = 0
  for (;;) {
    const { rows } = host.trace.page({ after, since, kinds: ['model'], limit: PAGE })
    yield* rows
    if (rows.length < PAGE) return
    after = rows.at(-1)!.seq
  }
}

export const pollActions = ['telemetry']

export const actions = {
  telemetry: implementAction(TelemetryAction, (args, { host }: Pick<ActionContext, 'host'>) => {
    const since = typeof args === 'object' && args && 'since' in args ? args.since : undefined
    const from = typeof since === 'string' ? Date.parse(since) : Number.NaN
    if (typeof since !== 'string' || Number.isNaN(from))
      throw new Error(`Invalid since: ${String(since)}; pass { since: <ISO time> }`)
    return { export: host.telemetry(), since, ...summarize(modelCalls(host, from)) }
  }),
}

export default function telemetry() {
  return defineExtension({ name: 'telemetry' })
}
