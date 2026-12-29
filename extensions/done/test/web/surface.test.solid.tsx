import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { ExtensionName, ROOT } from '@/sdk/solid'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import { fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { Board } from '../../board.solid.tsx'
import { Filters, ViewToggle, useView } from '../../chrome.solid.tsx'
import { FILTER, GROUP, LAYOUT, UNREAD, VIEW } from '../../items.web.ts'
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

it('switches and stores the board layout, lists groupings alphabetically, opens a stored time grouping as Date, and shows the same groups in the same order as rows and as columns', async () => {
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
  const layoutButton = (name: string) =>
    container.querySelector<HTMLElement>(`[aria-label="Board layout"] [aria-label="${name}"]`)!

  layoutButton('Rows').click()
  flush()
  await settle()
  expect(uiState.get(LAYOUT)).toBe('rows')
  expect(board().dataset.doneLayout).toBe('rows')
  expect(shape()).toEqual(columns)

  layoutButton('Columns').click()
  flush()
  await settle()
  expect(uiState.get(LAYOUT)).toBe('columns')
})

it('the Unread chip counts unread rows, narrows the kind chips to them and stays in the saved view', async () => {
  const items: Item[] = [
    item(4, false),
    { ...item(3, false), kind: 'decision' },
    { ...item(2, true), kind: 'decision' },
    item(1, true),
  ]
  const container = renderSolid(() => (
    <ExtensionName value="done">
      <Filters items={items} />
    </ExtensionName>
  ))
  await settle()
  const chips = () =>
    [...container.querySelectorAll('[aria-label="Show in Done"] [role="radio"]')].map(
      (chip) => chip.textContent,
    )
  const unread = container.querySelector<HTMLElement>('[aria-label="Unread only"]')!
  expect(unread.textContent).toBe('Unread2')
  expect(chips()).toEqual(['All4', 'Landed2', 'Decisions2'])

  unread.click()
  flush()
  await settle()
  expect(uiState.get(UNREAD)).toBe(true)
  expect(chips()).toEqual(['All2', 'Landed1', 'Decisions1'])
})

it('collapses the kind chips into one menu when the column is narrower than they are, and back', async ({
  onTestFinished,
}) => {
  let column = 300
  const resized = new Set<() => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(changed: () => void) {
        resized.add(changed)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const measured = vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      return new DOMRect(0, 0, this.hasAttribute('data-fit') ? column : 700, 24)
    })
  onTestFinished(() => {
    measured.mockRestore()
    vi.unstubAllGlobals()
  })
  uiState.set(UNREAD, false)
  uiState.set(FILTER, 'decision')
  const items: Item[] = [item(3, false), { ...item(2, true), kind: 'decision' }]
  const container = renderSolid(() => (
    <ExtensionName value="done">
      <Filters items={items} />
    </ExtensionName>
  ))
  await settle()
  const menu = () => container.querySelector<HTMLElement>('[aria-label="Show in Done: Decisions"]')
  expect(menu()?.textContent).toBe('Decisions1')
  expect(container.querySelector('[aria-label="Unread only"]')).not.toBeNull()

  menu()!.click()
  flush()
  await settle()
  const choices = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
  expect(choices.map((choice) => choice.textContent)).toEqual(['All2', 'Landed1', 'Decisions1'])
  choices[1].click()
  flush()
  await settle()
  expect(uiState.get(FILTER)).toBe('landed')

  column = 700
  for (const changed of resized) changed()
  flush()
  await settle()
  expect(container.querySelector('[data-fit]')?.getAttribute('data-fit')).toBe('wide')
  expect(container.querySelector('[aria-haspopup="menu"]')).toBeNull()
})

it('keeps the keyboard focus on the picked kind when the menu it was picked from gives way to the chips', async ({
  onTestFinished,
}) => {
  let column = 300
  const resized = new Set<() => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(changed: () => void) {
        resized.add(changed)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const measured = vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      return new DOMRect(0, 0, this.hasAttribute('data-fit') ? column : 700, 24)
    })
  onTestFinished(() => {
    measured.mockRestore()
    vi.unstubAllGlobals()
  })
  uiState.set(UNREAD, false)
  uiState.set(FILTER, 'decision')
  const items: Item[] = [item(3, false), { ...item(2, true), kind: 'decision' }]
  const container = renderSolid(() => (
    <ExtensionName value="done">
      <Filters items={items} />
    </ExtensionName>
  ))
  await settle()
  container.querySelector<HTMLElement>('[aria-label="Show in Done: Decisions"]')!.focus()

  column = 700
  for (const changed of resized) changed()
  flush()
  await settle()
  expect(document.activeElement?.getAttribute('role')).toBe('radio')
  expect(document.activeElement?.textContent).toBe('Decisions1')
})
