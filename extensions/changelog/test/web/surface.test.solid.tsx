import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ExtensionName } from '@/sdk/solid'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { ChangelogSurface, UnreadBadge } from '../../surface.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  seen: [] as { source: string | null; args: unknown }[],
  unread: ['aaaaaaaaaaaa'],
  refuse: false,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fake = await import('../../../../test/web/fake-source.ts')
  const server = fake.fakeSubscriptions(harness.sources)
  const fetch = fake.answerReadsWith(async (input, init) => {
    const path = input as string
    if (path.endsWith('/changelog/actions/unread'))
      return Response.json({ result: { ids: harness.unread } })
    if (path.endsWith('/changelog/actions/page'))
      return Response.json({ result: { html: '<html></html>', fresh: harness.unread } })
    if (path.endsWith('/changelog/actions/seen')) {
      const { args } = JSON.parse(init!.body as string) as { args: unknown }
      harness.seen.push({ args, source: new Headers(init!.headers).get(SOURCE_HEADER) })
      if (harness.refuse) return Response.json({ error: 'disk full' }, { status: 500 })
      harness.unread = []
      return Response.json({ result: { seen: 1 } })
    }
    return server.handle(path, init) ?? Response.json({ ok: true })
  })
  const store = createStore({
    eventSource: (url) => {
      const stream = new fake.FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

import { store } from '../../../../web/src/sdk/client.ts'

const open = async () => {
  const view = renderSolid(() => (
    <ExtensionName value="changelog">
      <span data-count>
        <UnreadBadge />
      </span>
      <ChangelogSurface />
    </ExtensionName>
  ))
  const rest = async () => {
    await settle()
    flush()
  }
  await rest()
  await rest()
  view.querySelector('iframe')!.dispatchEvent(new Event('load'))
  await rest()
  await rest()
  return { count: view.querySelector('[data-count]')!.textContent, text: view.textContent }
}

beforeEach(() => {
  harness.seen.length = 0
  harness.unread = ['aaaaaaaaaaaa']
  harness.refuse = false
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  store.start()
  harness.sources.at(-1)!.open()
})
afterEach(() => {
  store.stop()
  vi.unstubAllGlobals()
})

it('clears the count for the person who opens the tab', async () => {
  expect((await open()).count).toBe('')
  expect(harness.seen[0]).toMatchObject({ source: 'person', args: { ids: ['aaaaaaaaaaaa'] } })
})

it('keeps the count when the visit could not be saved', async () => {
  harness.refuse = true
  const { count, text } = await open()
  expect(count).toBe('1')
  expect(text).toContain('These changes stay marked as new')
})
