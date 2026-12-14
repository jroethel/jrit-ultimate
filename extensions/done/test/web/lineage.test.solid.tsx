import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { ExtensionName, ROOT, events } from '@/sdk/solid'
import { MessagesDoc } from '../../../messages/refs.ts'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { LineageFold, LineageRail } from '../../lineage.solid.tsx'
import { RAIL, RAIL_SIDE } from '../../resize.solid.tsx'
import type { Item, Step } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  projects: [] as unknown[],
  server: undefined as
    | ReturnType<typeof import('../../../../test/web/fake-source.ts').fakeSubscriptions>
    | undefined,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fake = await import('../../../../test/web/fake-source.ts')
  const server = fake.fakeSubscriptions(harness.sources)
  harness.server = server
  const fetch = fake.answerReadsWith(async (input, init) =>
    input === '/api/extensions/projects/actions/list'
      ? Response.json({ result: harness.projects })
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

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'

const id = (value: number) => parseConversationId(value)

const row = (chain?: Step[]): Item => ({
  id: 7,
  kind: 'closed',
  title: 'Port column',
  links: [],
  notes: [],
  at: 1000,
  read: true,
  chain,
})

const rail = async (item: Item) => {
  const container = renderSolid(() => (
    <ExtensionName value="done">
      <LineageRail item={item} />
    </ExtensionName>
  ))
  await settle()
  return container
}

it('draws every stored step and the border where the chain crosses to another project', async () => {
  const title = `Add a port column ${'and keep every word of a long title '.repeat(4)}`.trim()
  const container = await rail(
    row([
      { role: 'you', title: 'Approved the request' },
      { role: 'message', conversation: id(62), title, message: 232, key: 'e7f0' },
      {
        role: 'received',
        project: 'my-app',
        conversation: id(812),
        title,
        message: 141,
        key: 'e7f0',
      },
      { role: 'reviewer', project: 'my-app', conversation: id(815), nested: true },
      { role: 'answer', project: 'my-app', title: 'Done there' },
    ]),
  )
  const steps = [...container.querySelectorAll('[data-lineage-step]')]
  expect(steps.map((step) => step.getAttribute('data-lineage-step'))).toEqual([
    'you',
    'message',
    'received',
    'reviewer',
    'answer',
  ])
  expect(steps[2].textContent).toContain(title)
  expect(steps[2].textContent).toContain('message 141')
  const borders = container.querySelectorAll('[data-lineage-border]')
  expect(borders).toHaveLength(1)
  expect(borders[0].textContent).toContain('crosses to my-app')
  expect(borders[0].getAttribute('title')).toBe('key e7f0')
  expect(container.querySelector('[data-lineage-project="my-app"]')?.textContent).toContain(
    'offline',
  )
  expect(container.querySelector('a')).toBeNull()
})

it('links a step to its conversation in a running project, and not once that project is offline', async ({
  onTestFinished,
}) => {
  await registry.setLoaders({ '/extensions/projects/web.solid.tsx': async () => ({ default: {} }) })
  harness.projects = [{ name: 'my-app', url: 'http://127.0.0.1:4748', current: false }]
  store.start()
  onTestFinished(() => store.stop())
  harness.sources.at(-1)!.open()
  const container = await rail(
    row([
      { role: 'message', conversation: id(62) },
      { role: 'received', project: 'my-app', conversation: id(812) },
      { role: 'received', project: 'my-app', machine: 'build-box', conversation: id(9) },
    ]),
  )
  flush()
  await settle()
  const links = [...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))
  expect(links).toEqual([
    'http://127.0.0.1:4748/?conversation=',
    'http://127.0.0.1:4748/?conversation=812',
  ])
  expect(
    container.querySelector('[data-lineage-project="my-app"]:not(:has(a))')?.textContent,
  ).toContain('build-box offline')
})

it('says so when a row has neither a chain nor a conversation', async () => {
  const container = await rail(row())
  expect(container.textContent).toContain('No chain recorded for this row.')
  expect(container.querySelector('[data-lineage-step]')).toBeNull()
})

it('opens a step at its message when it names one, and a branch step at its conversation', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => store.stop())
  harness.sources.at(-1)!.open()
  const container = await rail(
    row([
      { role: 'you', conversation: id(62), entry: 29304 },
      { role: 'message', conversation: id(62), message: 440 },
      { role: 'branch', conversation: id(29740) },
    ]),
  )
  harness.server!.of(ROOT)!.send('doc', {
    kind: MessagesDoc.kind,
    value: {
      messages: [
        {
          id: 440,
          from: 'remote',
          to: id(62),
          text: 'Verdict',
          at: 1,
          reply: false,
          state: 'delivered',
          entry: 31011,
        },
      ],
      next: 441,
    },
  })
  flush()
  await settle()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  onTestFinished(() => void vi.unstubAllGlobals())
  const opened: unknown[] = []
  onTestFinished(events.on('messages:open', (target) => void opened.push(target)))
  const click = (role: string) =>
    container
      .querySelector<HTMLElement>(`[data-lineage-step="${role}"] button[aria-label^="Open"]`)!
      .click()
  click('you')
  click('message')
  click('branch')
  expect(opened).toEqual([
    { conversation: 62, entry: 29304 },
    { conversation: 62, entry: 31011 },
  ])
})

const drag = (handle: HTMLElement, from: number, to: number) => {
  handle.setPointerCapture = () => {}
  handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: from }))
  handle.dispatchEvent(new PointerEvent('pointermove', { clientX: to }))
  handle.dispatchEvent(new PointerEvent('pointerup', { clientX: to }))
  flush()
}

it('resizes the rail by its handle within the room the reading pane leaves, and resets on double-click', async () => {
  const container = await rail(row())
  const handle = container.querySelector<HTMLElement>('[data-resize]')!
  const wrapper = container.querySelector<HTMLElement>('[data-rail-side]')!
  Object.defineProperty(wrapper.parentElement!, 'clientWidth', { value: 900 })
  drag(handle, 500, 400)
  expect(uiState.get(RAIL.key)).toBe(356)
  expect(wrapper.style.width).toBe('356px')
  drag(handle, 400, -400)
  expect(uiState.get(RAIL.key)).toBe(900 - RAIL.room)
  drag(handle, 0, 600)
  expect(uiState.get(RAIL.key)).toBe(RAIL.min)
  handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  flush()
  expect(uiState.get(RAIL.key)).toBe(RAIL.initial)
})

it('moves the rail to the left and back, keeping the side, and the handle follows it', async () => {
  const container = await rail(row())
  const wrapper = container.querySelector<HTMLElement>('[data-rail-side]')!
  expect(wrapper.dataset.railSide).toBe('right')
  container.querySelector<HTMLElement>('[aria-label="Move lineage to the left"]')!.click()
  flush()
  expect(uiState.get(RAIL_SIDE)).toBe('left')
  expect(wrapper.dataset.railSide).toBe('left')
  expect(wrapper.className).toContain('order-first')
  Object.defineProperty(wrapper.parentElement!, 'clientWidth', { value: 900 })
  drag(container.querySelector<HTMLElement>('[data-resize]')!, 300, 350)
  expect(uiState.get(RAIL.key)).toBe(RAIL.initial + 50)
  container.querySelector<HTMLElement>('[aria-label="Move lineage to the right"]')!.click()
  flush()
  expect(uiState.get(RAIL_SIDE)).toBe('right')
})

it('draws no resize handle in the folded lineage', async () => {
  const container = renderSolid(() => (
    <ExtensionName value="done">
      <LineageFold item={row([{ role: 'you', title: 'Asked' }])} />
    </ExtensionName>
  ))
  await settle()
  expect(container.querySelector('[data-lineage-fold]')).not.toBeNull()
  expect(container.querySelector('[data-resize]')).toBeNull()
})
