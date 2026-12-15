import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { ExtensionName, ROOT } from '@/sdk/solid'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import { fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { Board } from '../../board.solid.tsx'
import { ViewToggle, useView } from '../../chrome.solid.tsx'
import { GROUP, LAYOUT, VIEW } from '../../items.web.ts'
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

import { store, uiState } from '../../../../web/src/sdk/client.ts'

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

it('switches and stores the board layout with one button, lists groupings alphabetically, opens a stored time grouping as Date, and shows the same groups in the same order as rows and as columns', async () => {
  const day = (id: number, date: number) => ({
    ...item(id, true),
    at: new Date(2026, 11, date, 12).getTime(),
  })
  const items = [day(5, 14), day(4, 14), day(3, 12), day(2, 11), day(1, 11)]
  uiState.set(VIEW, 'board')
  uiState.set(GROUP, 'time')
  const container = renderSolid(() => {
    const { layout } = useView()
    return (
      <ExtensionName value="done">
        <ViewToggle phone={false} />
        <Board grouping="time" items={items} layout={layout()} phone={false} repo={null} />
      </ExtensionName>
    )
  })
  await settle()
  const board = () => container.querySelector<HTMLElement>('[data-done-board]')!
  const shape = () =>
    [...board().querySelectorAll(':scope > section')].map((section) => [
      section.getAttribute('aria-label'),
      [...section.querySelectorAll<HTMLElement>('[data-done-card]')].map(
        (card) => card.dataset.doneCard,
      ),
    ])
  expect(board().dataset.doneLayout).toBe('columns')
  const columns = shape()
  expect(columns.map(([, cards]) => cards)).toEqual([['5', '4'], ['3'], ['2', '1']])

  const grouping = container.querySelector('[aria-label="Group board by"]')!
  expect(grouping.textContent).toBe('DateFeatureMessageReadType')
  expect(
    grouping.querySelector('[aria-checked="true"], [data-pressed], [aria-pressed="true"]')
      ?.textContent,
  ).toBe('Date')
  const toggle = () => container.querySelector<HTMLElement>('[aria-label^="Show each group as"]')!
  expect(toggle().textContent).toBe('ColsRows')
  expect(toggle().getAttribute('aria-label')).toBe('Show each group as a row')

  toggle().click()
  flush()
  await settle()
  expect(uiState.get(LAYOUT)).toBe('rows')
  expect(board().dataset.doneLayout).toBe('rows')
  expect(shape()).toEqual(columns)
  expect(toggle().getAttribute('aria-label')).toBe('Show each group as a column')

  toggle().click()
  flush()
  await settle()
  expect(uiState.get(LAYOUT)).toBe('columns')
})
