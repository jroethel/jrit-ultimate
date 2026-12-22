import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { HooksView } from '../../refs.ts'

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
    const match = /^\/api\/extensions\/hooks\/actions\/(\w+)$/.exec(input as string)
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
import { Hooks } from '../../page.solid.tsx'

const STORED = 'Check the summary holds every open question.'
const view: HooksView = {
  controls: [
    {
      id: 'checklist',
      value: { on: true, text: STORED },
      builtIn: { on: true, text: STORED },
      from: 'default',
      lastUsed: null,
    },
    {
      id: 'memoryLookup',
      value: { on: true },
      builtIn: { on: true },
      from: 'default',
      lastUsed: null,
    },
  ],
  lookup: {},
  listed: [],
  undescribed: [],
  unreadable: [],
  projectSettings: true,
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

it('switches a hook off with the person as writer', async () => {
  const page = renderSolid(() => <Hooks />)
  await settle()
  page.querySelector<HTMLButtonElement>('[aria-label="Memory lookup"]')!.click()
  await settle()
  expect(harness.requests).toEqual([
    { name: 'set', body: { id: 'memoryLookup', value: { on: false } }, source: 'person' },
  ])
})

it('keeps the draft and the stored value when a save is refused, and says why', async () => {
  harness.refuse = 'Settings are read-only'
  const page = renderSolid(() => <Hooks />)
  await settle()
  page.querySelector<HTMLButtonElement>('[aria-label="Edit text: Compacting checklist"]')!.click()
  flush()
  const text = page.querySelector<HTMLTextAreaElement>(
    '[aria-label="Text of the Compacting checklist"]',
  )!
  text.setRangeText('My own checklist.', 0, text.value.length)
  text.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
  page.querySelector<HTMLButtonElement>('[aria-label="Save: Compacting checklist"]')!.click()
  await settle()
  flush()
  expect(harness.requests).toEqual([
    {
      name: 'set',
      body: { id: 'checklist', value: { text: 'My own checklist.' } },
      source: 'person',
    },
  ])
  expect(text.value).toBe('My own checklist.')
  expect(page.textContent).toContain('Not changed: Settings are read-only')
  expect(page.textContent).toContain('Changed, not saved')
  page.querySelector<HTMLButtonElement>('[aria-label="Compacting checklist"]')!.click()
  await settle()
  flush()
  const stored = page.querySelector('[aria-label="Compacting checklist"]')!
  expect(stored.getAttribute('aria-checked')).toBe('true')
  expect(stored.hasAttribute('data-disabled')).toBe(false)
})
