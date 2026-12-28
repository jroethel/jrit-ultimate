import type { JsonValue } from '@earendil-works/chord/json'
import { settle } from '@ui-sdk/core/testing'
import { flush, Show } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { UI_REVISION } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  writes: [] as UiUpdateRequest['ops'],
  stored: {} as Record<string, JsonValue>,
  rev: 0,
  conclude: vi.fn<(body: unknown) => Response>(),
  goal: null as object | null,
  previewOf: undefined as number | undefined,
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = answerReadsWith(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path =
      typeof input === 'string' ? input : input instanceof Request ? input.url : input.href
    if (path === '/api/extensions/conversations/actions/conclude')
      return harness.conclude(JSON.parse(init!.body as string))
    if (path === '/api/extensions/goal/actions/open') return Response.json({ result: harness.goal })
    if (path === '/api/extensions/instance/actions/list')
      return Response.json({
        result: harness.previewOf ? [{ conversationId: harness.previewOf, running: true }] : [],
      })
    return harness.server?.handle(path, init) ?? Response.json({ ok: true })
  })
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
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
    uiState: createUiState(async ({ ops }) => {
      harness.writes.push(...ops)
      storeUi(Object.fromEntries(ops.map(({ key, value }) => [key, value!])))
      return { ok: true, rev: harness.rev }
    }),
  }
})

import { shellKeys } from '../../../../web/src/sdk/actions.ts'
import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { ExtensionName, ROOT, usePanels } from '@/sdk/solid'
import { MessagesDoc } from '../../../messages/refs.ts'
import { EndDialog } from '../../end.solid.tsx'
import { SidebarThreads } from '../../rows.solid.tsx'
import threadsWeb from '../../web.solid.tsx'

const server = fakeSubscriptions(harness.sources)
harness.server = server
const source = parseConversationId(2)
const first = parseConversationId(6)
const second = parseConversationId(7)
const helper = parseConversationId(8)
const at = parseEntryId(1)
const stream = () => harness.sources.at(-1)!

function storeUi(values: Record<string, JsonValue>) {
  Object.assign(harness.stored, values)
  uiState.receive({ ...harness.stored, [UI_REVISION]: ++harness.rev })
}

function list(busy: boolean) {
  stream().send('conversations', [
    { id: source, busy: false, title: '@ultimate', label: 'agent' },
    ...[first, second].map((id) => ({
      id,
      busy: busy && id === first,
      title: `Thread ${id}`,
      label: 'thread',
      inputAt: 100 - id,
      forkOf: { conversationId: source, at },
      branchOf: { conversationId: source, at },
    })),
    { id: helper, busy: false, title: 'Helper', parentConversationId: first },
  ])
  flush()
}

function askUser() {
  server.of(ROOT)!.send('doc', {
    kind: MessagesDoc.kind,
    value: {
      next: 2,
      messages: [
        { id: 1, from: first, to: 'user', text: 'Which?', at: 1, reply: true, state: 'delivered' },
      ],
    },
  })
  flush()
}

const settled = async () => {
  await settle()
  await uiState.flush()
  await settle()
  flush()
}

const ThreadPanel = threadsWeb.panels![0].component

function PanelProbe() {
  const panels = usePanels()
  return (
    <Show when={panels.open()}>
      <div data-panel-open>
        <ThreadPanel />
      </div>
    </Show>
  )
}

async function mount() {
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <SidebarThreads conversation={source} />
      <PanelProbe />
      <EndDialog />
    </ExtensionName>
  ))
  await settled()
  const button = (label: string) =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
  return {
    panel: () => view.querySelector('[data-panel-open]'),
    row: (id: number) => button(`Open thread #${id} of #${source}`),
    end: (from: 'row' | 'header') =>
      button(`End thread #${first}${from === 'row' ? ` of #${source}` : ''}`)!,
    dialog: () => document.querySelector<HTMLElement>('[role="dialog"]'),
    inDialog: (text: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((item) =>
        item.textContent?.startsWith(text),
      )!,
  }
}

beforeEach(async () => {
  harness.writes.length = 0
  harness.goal = null
  harness.previewOf = undefined
  harness.conclude.mockReset()
  harness.conclude.mockImplementation(() => {
    storeUi({ 'ext.conversations.concluded': [first] })
    return Response.json({ result: {} })
  })
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  await registry.setLoaders({
    'extensions/threads/web.solid.tsx': async () => ({ default: threadsWeb }),
    'extensions/goal/web.solid.tsx': async () => ({ default: {} }),
    'extensions/instance/web.solid.tsx': async () => ({ default: {} }),
  })
  uiState.restarted()
  harness.stored = {}
  harness.rev = 0
  storeUi({
    [shellKeys.panelOpen]: true,
    [shellKeys.panel]: 'threads',
    'ext.threads.open': { [source]: first },
  })
  store.start()
  stream().open()
  list(false)
  store.show(source)
  await settle()
  server.of(source)?.send('view', { conversation: { id: source }, entries: [], docs: {} })
  flush()
})

afterEach(async () => {
  await uiState.flush()
  store.stop()
  vi.unstubAllGlobals()
})

it.each(['row', 'header'] as const)(
  'ends an idle thread with one click on its %s',
  async (from) => {
    const { panel, row, end, dialog } = await mount()
    expect(panel()).not.toBeNull()
    end(from).focus()
    end(from).click()
    await settled()

    expect(harness.conclude).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ args: { ids: [first] } }),
    )
    expect(dialog()).toBeNull()
    expect(row(first)).toBeNull()
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(from === 'row' ? row(second) : document.body)
    expect(harness.writes.map(({ key, value, who }) => ({ key, value, who }))).toEqual([
      { key: shellKeys.panelOpen, value: false, who: 'person' },
      { key: 'ext.threads.open', value: {}, who: 'person' },
    ])
  },
)

it.each<[string, () => void, string]>([
  ['a busy thread', () => list(true), "hasn't finished its answer"],
  [
    'a thread with an open goal',
    () => void (harness.goal = { id: 1, text: 'Ship the search' }),
    '“Ship the search”',
  ],
  ['a thread with an unanswered card', askUser, 'It has 1 open question for you'],
  [
    'a thread with a running preview',
    () => void (harness.previewOf = first),
    'A preview it started is running',
  ],
  [
    "a thread with its subagent's preview",
    () => void (harness.previewOf = helper),
    'A preview it started is running',
  ],
])('asks before ending %s, and Cancel keeps it', async (_name, seed, warning) => {
  const { panel, row, end, dialog, inDialog } = await mount()
  seed()
  end('header').focus()
  end('header').click()
  await settled()
  expect(dialog()!.textContent).toContain(warning)

  inDialog('Cancel').click()
  await settled()
  expect(dialog()).toBeNull()
  expect(harness.conclude).not.toHaveBeenCalled()
  expect(harness.writes).toEqual([])
  expect(panel()).not.toBeNull()
  expect(document.activeElement).toBe(end('header'))

  end('row').click()
  await settled()
  inDialog('End thread').click()
  await settled()
  expect(harness.conclude).toHaveBeenCalledOnce()
  expect(row(first)).toBeNull()
  expect(panel()).toBeNull()
})

it('keeps the thread and its panel and says why when ending fails', async () => {
  harness.conclude.mockImplementation(() => Response.json({ error: 'refused' }, { status: 500 }))
  const { panel, row, end } = await mount()
  end('header').click()
  await settled()
  expect(row(first)).not.toBeNull()
  expect(panel()).not.toBeNull()
  expect(JSON.stringify(store.getState())).toContain('refused')
})
