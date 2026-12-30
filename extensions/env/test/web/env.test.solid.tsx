import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { EnvView } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  requests: [] as { name: string; body: unknown; source: string | null }[],
  view: undefined as unknown,
  refuse: undefined as string | undefined,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const subscriptions = fakeSubscriptions(harness.sources)
  const pageFetch = answerReadsWith(async (input, init) => {
    const match = /^\/api\/extensions\/env\/actions\/(\w+)$/.exec(input as string)
    if (!match) return subscriptions.handle(input as string, init) ?? Response.json({ ok: true })
    if (match[1] === 'view') return Response.json({ result: harness.view })
    harness.requests.push({
      name: match[1],
      body: (JSON.parse(init?.body as string) as { args: unknown }).args,
      source: new Headers(init?.headers).get('x-ultimate-source'),
    })
    return harness.refuse
      ? Response.json({ error: harness.refuse }, { status: 500 })
      : Response.json({ result: { ok: true } })
  })
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
    fetch: pageFetch,
  })
  const api = createApi(store, { fetch: pageFetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

import { store } from '../../../../web/src/sdk/client.ts'
import { Env } from '../../page.solid.tsx'

const view: EnvView = {
  rows: [
    {
      name: 'ULTIMATE_BASH_TIMEOUT',
      does: 'The bash tool’s default timeout, in seconds, when a call passes none.',
      who: 'the bash tool, each call',
      default: '600',
      group: 'yours',
      value: '600',
      saved: '900',
      from: 'settings',
      set: true,
    },
    {
      name: 'ULTIMATE_CLOUD_TOKEN',
      does: 'The bearer token for your cloud backup server.',
      who: 'the cloud backup, each run',
      default: 'not set; add it in the Secrets panel',
      group: 'secret',
      value: null,
      saved: null,
      from: null,
      set: true,
    },
    {
      name: 'ULTIMATE_PORT',
      does: 'The port the web UI is served on.',
      who: 'the supervisor, at start',
      default: 'the first free port from 4747',
      group: 'starts',
      value: '4747',
      saved: null,
      from: 'process',
      set: true,
    },
    {
      name: 'ULTIMATE_GENERATION',
      does: 'Which core generation this process is, for restart bookkeeping.',
      who: 'the server and restarts, at start',
      default: '1',
      group: 'harness',
      value: '4',
      saved: null,
      from: 'process',
      set: true,
    },
  ],
  settingsPath: '~/.ultimate/settings.json',
  preview: false,
}

beforeEach(({ onTestFinished }) => {
  harness.sources.length = 0
  harness.requests.length = 0
  harness.view = view
  harness.refuse = undefined
  store.start()
  onTestFinished(() => store.stop())
  harness.sources[0].open()
})

it('saves a changed value with the person as writer and says when it applies', async () => {
  const page = renderSolid(() => <Env />)
  await settle()
  expect(page.textContent).toContain('saved: 900 · applies from the next start')
  page.querySelector<HTMLButtonElement>('[aria-label="Change: ULTIMATE_BASH_TIMEOUT"]')!.click()
  flush()
  const field = page.querySelector<HTMLInputElement>(
    '[aria-label="Value of ULTIMATE_BASH_TIMEOUT"]',
  )!
  expect(field.value).toBe('900')
  field.setRangeText('1200', 0, field.value.length)
  field.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
  page.querySelector<HTMLButtonElement>('[aria-label="Save: ULTIMATE_BASH_TIMEOUT"]')!.click()
  await settle()
  expect(harness.requests).toEqual([
    {
      name: 'set',
      body: { name: 'ULTIMATE_BASH_TIMEOUT', value: '1200' },
      source: 'person',
    },
  ])
})

it('keeps the draft when a save is refused, and says why', async () => {
  harness.refuse = 'value must be a non-empty string, or null to remove the name'
  const page = renderSolid(() => <Env />)
  await settle()
  page.querySelector<HTMLButtonElement>('[aria-label="Change: ULTIMATE_BASH_TIMEOUT"]')!.click()
  flush()
  const field = page.querySelector<HTMLInputElement>(
    '[aria-label="Value of ULTIMATE_BASH_TIMEOUT"]',
  )!
  field.setRangeText('1200', 0, field.value.length)
  field.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
  page.querySelector<HTMLButtonElement>('[aria-label="Save: ULTIMATE_BASH_TIMEOUT"]')!.click()
  await settle()
  flush()
  expect(field.value).toBe('1200')
  expect(page.textContent).toContain('Not changed: value must be a non-empty string')
  expect(page.querySelector('[aria-label="Remove: ULTIMATE_BASH_TIMEOUT"]')).not.toBeNull()
})

it('shows a secret as set without a value, and adds a new name as a person', async () => {
  const page = renderSolid(() => <Env />)
  await settle()
  expect(page.textContent).toContain('set')
  expect(page.textContent).not.toContain('Bearer')
  const name = page.querySelector<HTMLInputElement>('[aria-label="New name"]')!
  name.setRangeText('SOME_TOOL_FLAG', 0, name.value.length)
  name.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
  const value = page.querySelector<HTMLInputElement>('[aria-label="New value"]')!
  value.setRangeText('on', 0, value.value.length)
  value.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
  page.querySelector<HTMLButtonElement>('[aria-label="Save: the new name"]')!.click()
  await settle()
  expect(harness.requests).toEqual([
    { name: 'set', body: { name: 'SOME_TOOL_FLAG', value: 'on' }, source: 'person' },
  ])
})
