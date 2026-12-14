import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { ExtensionName, events } from '@/sdk/solid'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { LineageRail } from '../../lineage.solid.tsx'
import type { Item, Origin } from '../../refs.ts'

const harness = vi.hoisted(() => ({ sources: [] as FakeSource[], lineage: 'concise' }))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fake = await import('../../../../test/web/fake-source.ts')
  const server = fake.fakeSubscriptions(harness.sources)
  const fetch = fake.answerReadsWith(async (input, init) =>
    input === '/api/extensions/done/actions/settings'
      ? Response.json({ result: { lineage: harness.lineage } })
      : (server.handle(input as string, init) ?? Response.json({ ok: true })),
  )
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

const id = (value: number) => parseConversationId(value)
const reply = (entry: number) => ({ conversation: id(62), entry, at: 2000 })
const origin: Origin = {
  quotes: [{ conversation: id(62), entry: 812, excerpt: 'add a port column', at: 1000 }],
  replies: [reply(820), reply(831), reply(840)],
}

const rail = async (
  given: Origin | undefined,
  onTestFinished: (stop: () => void) => void,
  lineage = 'concise',
) => {
  harness.lineage = lineage
  store.start()
  onTestFinished(() => store.stop())
  harness.sources.at(-1)!.open()
  const item: Item = {
    id: 7,
    kind: 'closed',
    title: 'Port column',
    links: [],
    notes: [],
    at: 3000,
    read: true,
    origin: given,
  }
  const container = renderSolid(() => (
    <ExtensionName value="done">
      <LineageRail item={item} />
    </ExtensionName>
  ))
  await settle()
  flush()
  await settle()
  return container
}

it('quotes his words and opens his conversation at that message; concise says nothing of his replies', async ({
  onTestFinished,
}) => {
  const container = await rail(origin, onTestFinished)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  onTestFinished(() => void vi.unstubAllGlobals())
  const opened: unknown[] = []
  onTestFinished(events.on('messages:open', (target) => void opened.push(target)))
  const quote = container.querySelector('[data-origin-quote="812"]')!
  expect(quote.textContent).toContain('add a port column')
  quote.querySelector<HTMLElement>('button')!.click()
  expect(opened).toEqual([{ conversation: 62, entry: 812 }])
  expect(container.textContent).not.toContain('then you replied')
})

it('counts his later replies on one closed line when lineage is verbose', async ({
  onTestFinished,
}) => {
  const container = await rail(origin, onTestFinished, 'verbose')
  const replies = container.querySelector('[data-origin-replies]')!
  expect(replies.textContent).toContain('then you replied 3 times')
  expect(replies.querySelector('li')).toBeNull()
})

it('says the origin was not recorded instead of guessing a message', async ({ onTestFinished }) => {
  const container = await rail(undefined, onTestFinished)
  expect(container.querySelector('[data-origin="7"]')?.textContent).toContain(
    'Not recorded for this row.',
  )
  expect(container.querySelector('[data-origin-quote]')).toBeNull()
})
