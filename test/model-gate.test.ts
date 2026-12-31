import { createModels } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { expect, it } from 'vitest'
import { createModelGate } from '../server/model-gate.ts'
import { guardToolArguments } from '../server/tool-arguments.ts'
import { until } from './helpers.ts'

/** Two faux providers whose responses wait until the test releases them, behind one gate. */
function setup() {
  const gate = createModelGate()
  const collection = createModels()
  const capped = fauxProvider({ provider: 'capped' })
  const free = fauxProvider({ provider: 'free' })
  collection.setProvider(capped.provider)
  collection.setProvider(free.provider)
  const releases: (() => void)[] = []
  const answer = () => {
    const done = Promise.withResolvers<void>()
    releases.push(done.resolve)
    return done.promise.then(() => fauxAssistantMessage('ok'))
  }
  capped.setResponses(Array.from({ length: 5 }, () => answer))
  free.setResponses(Array.from({ length: 5 }, () => answer))
  const models = guardToolArguments(collection, undefined, gate)
  const ask = (handle: typeof capped, signal?: AbortSignal) =>
    models.streamSimple(handle.getModel(), { messages: [] }, signal ? { signal } : {})
  return { gate, capped, free, releases, ask }
}

it('runs at most the cap per provider: the next request waits for a free slot, other providers never wait', async () => {
  const { gate, capped, free, releases, ask } = setup()
  gate.capOnly({ capped: 2 })
  const first = ask(capped)
  ask(capped)
  const third = ask(capped)
  ask(free)
  await Promise.resolve()
  expect(gate.load()).toMatchObject({
    capped: { running: 2, waiting: 1, max: 2 },
    free: { running: 1, waiting: 0 },
  })
  await until(() => releases.length === 3)
  releases[0]()
  expect((await first.result()).stopReason).toBe('stop')
  await until(() => releases.length === 4)
  expect(gate.load().capped).toMatchObject({ running: 2, waiting: 0 })
  for (const release of releases) release()
  expect((await third.result()).stopReason).toBe('stop')
})

it('ends a request aborted while it waits as aborted, without reaching the provider', async () => {
  const { gate, capped, ask } = setup()
  gate.capOnly({ capped: 1 })
  ask(capped)
  const controller = new AbortController()
  const waiting = ask(capped, controller.signal)
  await until(() => capped.state.callCount === 1)
  controller.abort()
  expect((await waiting.result()).stopReason).toBe('aborted')
  expect(capped.state.callCount).toBe(1)
  expect(gate.load().capped).toMatchObject({ running: 1, waiting: 0 })
})

it('admits nothing for a held provider until it is released', async () => {
  const { gate, capped, releases, ask } = setup()
  gate.hold('capped')
  const held = ask(capped)
  await Promise.resolve()
  expect(capped.state.callCount).toBe(0)
  expect(gate.load().capped).toMatchObject({ running: 0, waiting: 1, held: true })
  gate.release('capped')
  await until(() => releases.length === 1)
  releases[0]()
  expect((await held.result()).stopReason).toBe('stop')
})

it('lets one waiting request test a held provider and says how it went, while the others wait', async () => {
  const { gate, capped, releases, ask } = setup()
  gate.hold('capped')
  const first = ask(capped)
  ask(capped)
  const answered = gate.probe('capped')
  await until(() => releases.length === 1)
  expect(gate.load().capped).toMatchObject({ running: 1, waiting: 1, held: true })
  releases[0]()
  expect(await answered).toBe('answering')
  expect((await first.result()).stopReason).toBe('stop')
  expect(gate.load().capped).toMatchObject({ running: 0, waiting: 1 })

  capped.setResponses([fauxAssistantMessage('', { stopReason: 'error', errorMessage: '429' })])
  expect(await gate.probe('capped')).toMatchObject({ stopReason: 'error', errorMessage: '429' })
})

it('sends the test with the next request when none waits, and drops it on release', async () => {
  const { gate, capped, ask } = setup()
  gate.hold('capped')
  const unanswered = gate.probe('capped')
  gate.release('capped')
  expect(await unanswered).toBeUndefined()
  gate.hold('capped')
  const next = gate.probe('capped')
  ask(capped)
  await until(() => capped.state.callCount === 1)
  expect(gate.load().capped).toMatchObject({ running: 1, waiting: 0, held: true })
  gate.release('capped')
  expect(next).toBeInstanceOf(Promise)
})
