import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createModelGate } from '../../../server/model-gate.ts'
import { createTestExtensionHost, removeTemp, temp } from '../../../test/helpers.ts'
import modelGate from '../server.ts'

const homes: string[] = []
afterEach(async () => {
  for (const home of homes.splice(0)) await removeTemp(home)
})

async function load(settings: unknown) {
  const home = await temp('ultimate-model-gate-')
  homes.push(home)
  await mkdir(join(home, '.ultimate'), { recursive: true })
  await writeFile(join(home, '.ultimate/settings.json'), JSON.stringify(settings))
  const gate = createModelGate()
  const notices: string[] = []
  const closers: (() => Promise<void>)[] = []
  const resources = new Map<string, unknown>()
  const host = createTestExtensionHost({
    userHome: home,
    modelGate: gate,
    notice: (message: string) => void notices.push(message),
    onClose: (cleanup: () => Promise<void>) => void closers.push(cleanup),
    resource: (key: string, create: () => unknown) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key)
    },
  })
  await modelGate(host)
  return { gate, notices, closers }
}

it('caps the providers modelConcurrency names, and none once the extension is off', async () => {
  const { gate, closers } = await load({ modelConcurrency: { zai: 4 } })
  expect(gate.load()).toEqual({ zai: { running: 0, waiting: 0, max: 4 } })
  for (const close of closers) await close()
  expect(gate.load()).toEqual({})
})

it('caps nothing and names the fix when modelConcurrency is invalid', async () => {
  const { gate, notices } = await load({ modelConcurrency: { zai: 0 } })
  expect(gate.load()).toEqual({})
  expect(notices).toEqual([
    expect.stringContaining('expected { "<provider>": <whole number ≥ 1> }'),
  ])
})
