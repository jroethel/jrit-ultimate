import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { readJson } from '../../../lib/json-file.ts'
import { temp } from '../../../test/helpers.ts'
import { actions } from '../server.ts'
import { SECRET_NAMES } from '../inventory.ts'
import type { EnvView } from '../refs.ts'

const TOKEN = 'a-token-that-must-never-travel'

async function home(withEnv: Record<string, unknown> = {}, secret = false) {
  const userHome = await temp('ultimate-env-')
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify(Object.keys(withEnv).length ? { env: withEnv } : {}),
  )
  if (secret) {
    const path = join(userHome, '.ultimate/secrets.json')
    await writeFile(path, JSON.stringify({ secrets: { ULTIMATE_CLOUD_TOKEN: { value: TOKEN } } }))
    await chmod(path, 0o600)
  }
  return userHome
}

const changes: Record<string, { value: string | null; previous: string | null }> = {}

function ctx(userHome: string) {
  for (const key of Object.keys(changes)) delete changes[key]
  const context = {
    host: {
      userHome,
      harness: () => ({ commit: async (work: (tx: unknown) => unknown) => work({}) }),
    },
    uiChanged: async (
      _tx: unknown,
      change: { key: string; value: string | null; previous: string | null },
    ) => {
      changes[change.key] = { value: change.value, previous: change.previous }
    },
  } as unknown as ActionContext
  return context
}

const viewOf = (userHome: string) =>
  actions.view(null, { host: { userHome } } as unknown as ActionContext)
const row = (view: EnvView, name: string) => view.rows.find((candidate) => candidate.name === name)

const kept: [string, string | undefined][] = []
afterEach(() => {
  for (const [name, value] of kept.splice(0)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

it('lists every known row with its live value, saved value and source', async () => {
  kept.push(['ULTIMATE_BASH_TIMEOUT', process.env.ULTIMATE_BASH_TIMEOUT])
  process.env.ULTIMATE_BASH_TIMEOUT = '900'
  const userHome = await home({ ULTIMATE_CHROMIUM: '/usr/bin/chromium', MY_TOOL_FLAG: 'x' })
  const view = await viewOf(userHome)
  expect(row(view, 'ULTIMATE_BASH_TIMEOUT')).toMatchObject({
    group: 'yours',
    value: '900',
    from: 'process',
    saved: null,
  })
  expect(row(view, 'ULTIMATE_CHROMIUM')).toMatchObject({
    value: null,
    saved: '/usr/bin/chromium',
    from: null,
  })
  expect(row(view, 'MY_TOOL_FLAG')!.does).toContain('inherit it')
  expect(row(view, 'ULTIMATE_PORT')!.group).toBe('starts')
  expect(row(view, 'ULTIMATE_GENERATION')!.group).toBe('harness')
  for (const group of ['yours', 'starts', 'secret', 'harness'] as const)
    expect(view.rows.some((candidate) => candidate.group === group)).toBe(true)
  expect(view.rows.length).toBeGreaterThanOrEqual(30)
  for (const candidate of view.rows) expect(candidate.name).toMatch(/^[A-Z][A-Z0-9_]*$/)
  expect(view.settingsPath).toContain('.ultimate/settings.json')
})

it('never shows a secret value, and says when one sits in the env settings', async () => {
  kept.push(['ULTIMATE_CLOUD_TOKEN', process.env.ULTIMATE_CLOUD_TOKEN])
  process.env.ULTIMATE_CLOUD_TOKEN = TOKEN
  const userHome = await home({ ULTIMATE_CLOUD_SNAPSHOT_KEY: 'plain-file-secret' })
  const view = await viewOf(userHome)
  expect(row(view, 'ULTIMATE_CLOUD_TOKEN')).toMatchObject({
    group: 'secret',
    set: true,
    value: null,
    saved: null,
  })
  expect(row(view, 'ULTIMATE_CLOUD_SNAPSHOT_KEY')).toMatchObject({
    group: 'secret',
    set: true,
    value: null,
    saved: null,
    problem: expect.stringContaining('Secrets panel'),
  })
  expect(JSON.stringify(view)).not.toContain(TOKEN)
  expect(JSON.stringify(view)).not.toContain('plain-file-secret')
})

it('marks a secret set from the Secrets panel, and unset when nowhere', async () => {
  kept.push(['ULTIMATE_CLOUD_TOKEN', process.env.ULTIMATE_CLOUD_TOKEN])
  expect(row(await viewOf(await home({}, true)), 'ULTIMATE_CLOUD_TOKEN')).toMatchObject({
    set: true,
    value: null,
  })
  expect(row(await viewOf(await home()), 'ULTIMATE_CLOUD_TOKEN')).toMatchObject({
    set: false,
    value: null,
  })
})

it('saves a value to the env settings and records the write', async () => {
  const userHome = await home({ VITEST_MAX_WORKERS: '4' })
  await actions.set({ name: 'ULTIMATE_BASH_TIMEOUT', value: ' 900 ' }, ctx(userHome))
  expect(await readJson(join(userHome, '.ultimate/settings.json'), {})).toEqual({
    env: { VITEST_MAX_WORKERS: '4', ULTIMATE_BASH_TIMEOUT: '900' },
  })
  expect(changes['env.ULTIMATE_BASH_TIMEOUT']).toEqual({ value: '900', previous: null })
})

it('removes a name and drops the env block when it empties', async () => {
  const userHome = await home({ VITEST_MAX_WORKERS: '4' })
  await actions.set({ name: 'VITEST_MAX_WORKERS', value: null }, ctx(userHome))
  expect(await readJson(join(userHome, '.ultimate/settings.json'), {})).toEqual({})
  expect(changes['env.VITEST_MAX_WORKERS']).toEqual({ value: null, previous: '4' })
})

it('refuses what the panel must not write', async () => {
  const context = ctx(await home())
  const refuse = (args: { name: string; value?: string | null }, message: string) =>
    expect(actions.set(args, context)).rejects.toThrow(message)
  await refuse(
    { name: SECRET_NAMES[0], value: 'x' },
    'is a secret. Add it in the Secrets panel (⌘K → Secrets) instead',
  )
  await refuse({ name: 'ULTIMATE_GENERATION', value: '2' }, 'is set by Ultimate itself')
  await refuse({ name: 'ULTIMATE_PORT', value: '5000' }, 'read where Ultimate starts')
  await refuse({ name: 'my-var', value: 'x' }, 'name must look like an environment variable')
  await refuse({ name: 'ULTIMATE_BASH_TIMEOUT', value: ' ' }, 'value must be a non-empty string')
  await refuse({ name: 'ULTIMATE_BASH_TIMEOUT' }, 'value must be a non-empty string')
})

it('says the settings file is not applied when its env block is malformed', async () => {
  const userHome = await home({ ULTIMATE_BASH_TIMEOUT: 900 })
  await expect(actions.set({ name: 'MY_TOOL_FLAG', value: 'x' }, ctx(userHome))).rejects.toThrow(
    'is not applied: env must be an object of string values',
  )
  await expect(
    actions.view(null, { host: { userHome } } as unknown as ActionContext),
  ).rejects.toThrow('env must be an object of string values')
})

it('refuses a value its reader cannot use, naming what is expected', async () => {
  const userHome = await home({ VITEST_MAX_WORKERS: 'many' })
  const context = ctx(userHome)
  const refuse = (name: string, value: string, expected: string) =>
    expect(actions.set({ name, value }, context)).rejects.toThrow(expected)
  await refuse('ULTIMATE_BASH_TIMEOUT', 'ten', 'a positive number of seconds')
  await refuse('ULTIMATE_BASH_TIMEOUT', '0', 'a positive number of seconds')
  await refuse('VITEST_MAX_WORKERS', '0', 'a whole number of workers')
  await refuse('ULTIMATE_CHROMIUM_SANDBOX', 'no', '0 (sandbox off) or 1')
  await refuse('ULTIMATE_CLOUD_URL', 'example.com', 'a URL starting with https://')
  await refuse('ULTIMATE_OPENAI_TEST_URL', 'ftp://x', 'a URL starting with https:// or http://')
  await refuse('ULTIMATE_CHROMIUM', 'chromium', 'an absolute path')
  for (const [name, value] of [
    ['ULTIMATE_BASH_TIMEOUT', '900'],
    ['VITEST_MAX_WORKERS', '50%'],
    ['ULTIMATE_CHROMIUM_SANDBOX', '0'],
    ['ULTIMATE_CLOUD_URL', 'wss://backup.example.com'],
  ])
    await actions.set({ name, value }, context)
  const view = await viewOf(userHome)
  expect(row(view, 'VITEST_MAX_WORKERS')).toMatchObject({ saved: '50%' })
  expect(row(view, 'ULTIMATE_BASH_TIMEOUT')!.expects).toContain('seconds')
})

it('still shows a value written into the file by hand that the panel would refuse', async () => {
  const userHome = await home({ ULTIMATE_BASH_TIMEOUT: 'ten' })
  expect(row(await viewOf(userHome), 'ULTIMATE_BASH_TIMEOUT')).toMatchObject({ saved: 'ten' })
})
