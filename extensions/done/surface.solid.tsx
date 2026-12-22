import { CheckCheck, CircleCheckBig } from '@lucide/solid'
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Header,
  Sidebar,
  api,
  useNow,
  usePageVisible,
  useUiState,
  useViewport,
  writingAs,
} from '@/sdk/solid'
import { useGithubRepo } from '../workspaces/ui.solid.tsx'
import { Board } from './board.solid.tsx'
import {
  AllRead,
  Badge,
  Filters,
  NoMatch,
  Pick,
  SearchBox,
  ViewToggle,
  Zero,
  useDone,
  useUnreadOnly,
  useView,
} from './chrome.solid.tsx'
import { FILTER, SELECTED, asFilter, filtered, searched, shown, unreadOnly } from './items.web.ts'
import type { Filter, Selection } from './items.web.ts'
import { Fit } from './fit.solid.tsx'
import { List } from './list.solid.tsx'
import { Reading } from './reading.solid.tsx'
import { LIST, READING, ResizeHandle, createWidth } from './resize.solid.tsx'
import { ReadAction } from './refs.ts'

export function DoneSurface() {
  const { items, unread } = useDone()
  const repo = useGithubRepo()
  const [stored] = useUiState<Filter>(FILTER, 'all')
  const filter = () => asFilter(stored())
  const [query, setQuery] = createSignal('')
  const matching = createMemo(() => searched(items(), query()))
  const [unreadOn, setUnreadOn] = useUnreadOnly()
  const rows = createMemo(() => filtered(unreadOnly(matching(), unreadOn()), filter()))
  const [selected, setSelected] = useUiState<Selection>(SELECTED, null)
  const viewport = useViewport()
  const phone = () => viewport() !== 'desktop'
  const now = useNow(60_000)
  const item = createMemo(() => shown(rows(), selected()))
  const reading = () => !!item() && !!selected()?.open
  const { view, grouping, layout, listGrouping } = useView()
  const board = () => view() === 'board'
  const visible = usePageVisible()
  const listWidth = createWidth(LIST, () => 'right')
  const readingWidth = createWidth(READING, () => 'left')
  createEffect(
    () => {
      const row = item()
      return row && !row.read && visible() && (phone() || board() ? reading() : true)
        ? row.id
        : undefined
    },
    (id) => {
      if (id !== undefined) writingAs('app', () => void api.action(ReadAction, { id }))
    },
  )
  const close = () => setSelected((current) => current && { ...current, open: false })
  const head = () => (
    <div class="flex flex-col gap-2 px-3 pt-3 pb-1">
      <SearchBox phone={phone()} query={query()} setQuery={setQuery} />
      <Filters items={matching()} />
    </div>
  )
  const open = createMemo(() => {
    const row = item()
    return row ? [row] : []
  })
  const pane = () => (
    <For each={open()} fallback={<Pick unread={unread()} />} keyed={(row) => row.id}>
      {(row) => (
        <Reading
          item={row()}
          now={now()}
          onBack={close}
          onClose={!phone() && board() ? close : undefined}
          phone={phone()}
          repo={repo()}
        />
      )}
    </For>
  )
  const empty = () => (
    <Show
      when={query().trim()}
      fallback={
        <Show when={unreadOn()} fallback={<Zero filter={filter()} />}>
          <AllRead onShowAll={() => setUnreadOn(false)} />
        </Show>
      }
    >
      <NoMatch onClear={() => setQuery('')} query={query()} />
    </Show>
  )
  const list = () => (
    <List
      byMessage={listGrouping() === 'message'}
      empty={empty()}
      head={head()}
      items={rows()}
      phone={phone()}
      repo={repo()}
    />
  )
  const boardView = () => (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      {head()}
      <Show when={!phone() && !reading() && rows().length > 0}>
        <p class="px-4 pb-1 font-mono text-[0.6875rem] text-muted-foreground/70">
          Click a card to open it with its lineage.
        </p>
      </Show>
      <Show when={rows().length > 0} fallback={empty()}>
        <Board
          grouping={grouping()}
          items={rows()}
          layout={layout()}
          phone={phone()}
          repo={repo()}
        />
      </Show>
    </div>
  )
  const controls = (compact: boolean) => (
    <>
      <ViewToggle compact={compact} phone={phone()} />
      <Show when={unread() > 0}>
        <Button
          aria-label="Mark all read"
          class="shrink-0 font-mono text-[0.6875rem] font-normal text-muted-foreground"
          onClick={() => api.action(ReadAction, { all: true })}
          size={phone() || compact ? 'icon-xs' : 'xs'}
          title="Mark all read"
          variant="ghost"
        >
          <CheckCheck />
          {phone() || compact ? '' : 'Mark all read'}
        </Button>
      </Show>
    </>
  )
  return (
    <div class="flex min-h-0 flex-1">
      <Sidebar />
      <main class="flex min-w-0 flex-1 flex-col">
        <Show when={!phone() || !reading()}>
          <Header>
            <span class="flex shrink-0 items-center gap-2 text-[0.8125rem] font-medium">
              <CircleCheckBig class="size-4 text-muted-foreground" />
              Done <Badge count={unread()} />
            </span>
            <Fit narrow={controls(true)}>{controls(false)}</Fit>
          </Header>
        </Show>
        <Show when={items().length > 0} fallback={<Zero filter={filter()} />}>
          <Show
            when={!phone()}
            fallback={
              <Show when={reading()} fallback={board() ? boardView() : list()}>
                {pane()}
              </Show>
            }
          >
            <Show
              when={!board()}
              fallback={
                <div class="flex min-h-0 flex-1">
                  {boardView()}
                  <Show when={reading()}>
                    <div
                      class="relative flex shrink-0 border-l border-border/70"
                      style={readingWidth.style()}
                    >
                      <ResizeHandle label="Resize the reading pane" width={readingWidth} />
                      {pane()}
                    </div>
                  </Show>
                </div>
              }
            >
              <div class="flex min-h-0 flex-1">
                <div
                  class="relative flex shrink-0 flex-col border-r border-border/70"
                  style={listWidth.style()}
                >
                  <ResizeHandle label="Resize the list" width={listWidth} />
                  {list()}
                </div>
                {pane()}
              </div>
            </Show>
          </Show>
        </Show>
      </main>
    </div>
  )
}

export function UnreadBadge() {
  const { unread } = useDone()
  return <Badge count={unread()} />
}
