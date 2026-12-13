import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { ExtensionName, ROOT } from '@/sdk/solid'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import { fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { List } from '../../list.solid.tsx'
import { DoneDoc } from '../../refs.ts'
import type { Item } from '../../refs.ts'
import { UnreadBadge } from '../../surface.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  reads: [] as { args: unknown; source: string | null }[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fake = await import('../../../../test/web/fake-source.ts')
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input !== '/api/extensions/done/actions/read')
      return harness.server?.handle(input as string, init) ?? Response.json({ ok: true })
    const { args } = JSON.parse(init!.body as string) as { args: unknown }
    harness.reads.push({ args, source: new Headers(init!.headers).get(SOURCE_HEADER) })
    return Response.json({ result: { read: 1 } })
  }
  const store = createStore({
    eventSource: (url) => {
      const stream = new fake.FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  return { store, api: createApi(store, { fetch }), uiState: createUiState(undefined) }
})

import { store } from '../../../../web/src/sdk/client.ts'

harness.server = fakeSubscriptions(harness.sources)

const item = (id: number, read: boolean): Item => ({
  id,
  kind: 'landed',
  title: `Landing ${id}`,
  links: [],
  notes: [],
  at: 1000 * id,
  read,
})

it('marks the opened row read as the person, and the badge counts the unread rows', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => store.stop())
  harness.sources[0].open()
  const items = [item(3, false), item(2, true), item(1, false)]
  const container = renderSolid(() => (
    <ExtensionName value="done">
      <span data-badge>
        <UnreadBadge />
      </span>
      <List head={null} items={items} phone={false} repo={null} />
    </ExtensionName>
  ))
  await settle()
  harness.server!.of(ROOT)!.send('doc', { kind: DoneDoc.kind, value: { next: 4, items } })
  flush()
  await settle()
  expect(container.querySelector('[data-badge]')?.textContent).toBe('2')

  container.querySelector<HTMLElement>('[data-done-row="3"] > button')!.click()
  container.querySelector<HTMLElement>('[data-done-row="2"] > button')!.click()
  await settle()
  expect(harness.reads).toEqual([{ args: { id: 3 }, source: 'person' }])
})
