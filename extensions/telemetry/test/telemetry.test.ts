import { join } from 'node:path'
import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { callTrace } from '../../../server/trace.ts'
import { temp, until } from '../../../test/helpers.ts'
import { actions } from '../server.ts'

const model = (name: string, conversation: number | undefined, result: object | undefined) => ({
  kind: 'model' as const,
  caller: 'agent',
  callee: name.split('/')[0],
  name,
  ...(conversation === undefined ? {} : { conversationId: conversation as ConversationId }),
  result,
})

it("sums today's model calls per model and per conversation, with the export status", async () => {
  const trace = callTrace(join(await temp(), 'trace.sqlite'))
  trace.open()
  const record = (call: ReturnType<typeof model>, ok = true) => {
    const { finish } = trace.begin(call, null)
    if (ok) finish(true, call.result)
    else finish(false, new Error('error 429'))
  }
  const usage = (input: number, cost: number) => ({
    input,
    output: 10,
    cacheRead: 100,
    cacheWrite: 5,
    cost,
    stopReason: 'stop',
  })
  record(model('a/opus', 2, usage(1, 9)))
  await until(() => trace.reader.query().length === 1)
  const before = Date.parse(trace.reader.query()[0].at)
  await until(() => performance.timeOrigin + performance.now() > before + 1)
  const since = new Date(before + 1).toISOString()
  record(model('a/opus', 2, usage(3, 0.5)))
  record(model('a/opus', 3, usage(4, 0.25)))
  record(model('b/glm', 3, usage(2, 0.01)))
  record(model('b/glm', undefined, usage(1, 0.02)))
  record(model('b/glm', 3, undefined), false)
  const status = { on: true as const, receiver: '127.0.0.1:4318', service: 'ultimate' }
  const host = { trace: trace.reader, telemetry: () => status }
  const result = actions.telemetry({ since }, { host } as never)
  trace.close()

  expect(result.export).toEqual(status)
  expect(result.models).toEqual([
    { model: 'a/opus', calls: 2, input: 7, output: 20, cacheRead: 200, cacheWrite: 10, cost: 0.75 },
    { model: 'b/glm', calls: 3, input: 3, output: 20, cacheRead: 200, cacheWrite: 10, cost: 0.03 },
  ])
  expect(
    result.conversations.map(({ conversation, calls, cost }) => [conversation, calls, cost]),
  ).toEqual([
    [2, 1, 0.5],
    [3, 3, 0.26],
    [undefined, 1, 0.02],
  ])
})
