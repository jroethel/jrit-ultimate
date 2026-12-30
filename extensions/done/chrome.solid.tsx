import {
  ArrowLeftRight,
  ArrowRightLeft,
  Check,
  CheckCheck,
  CircleSlash,
  Columns3,
  Kanban,
  Rows3,
  List as ListIcon,
  ClipboardCheck,
  FileText,
  GitMerge,
  Scale,
  Search,
  SlidersHorizontal,
  X,
} from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { For, Show, createMemo } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import { cn, ROOT, useDocOf, useShortcut, useUiState } from '@/sdk/solid'
import { ConversationRef, FeatureTag } from '../conversations/ui.solid.tsx'
import { ChoiceMenu, FilterChips, chip } from './fit.solid.tsx'
import { useRailSide } from './resize.solid.tsx'
import {
  FILTER,
  GROUP,
  LAYOUT,
  LIST_GROUP,
  UNREAD,
  VIEW,
  asFilter,
  asGrouping,
  asLayout,
  asListGrouping,
  asView,
  groupingWord,
  groupings,
  emptyWord,
  filterWord,
  filtered,
  filters,
  newestFirst,
  unreadOf,
  unreadOnly,
} from './items.web.ts'
import type { Filter, Grouping, Layout, ListGrouping, View } from './items.web.ts'
import { DoneDoc } from './refs.ts'
import type { Item, Kind } from './refs.ts'

const none: readonly Item[] = []

export function useDone() {
  const doc = useDocOf(() => ROOT, DoneDoc)
  const items = createMemo(() => newestFirst(doc()?.items ?? none))
  const unread = createMemo(() => unreadOf(items()))
  return { items, unread, loaded: () => doc() !== undefined }
}

const icons = {
  landed: GitMerge,
  assessment: ClipboardCheck,
  artefact: FileText,
  decision: Scale,
  settings: SlidersHorizontal,
  closed: CircleSlash,
  moved: ArrowRightLeft,
} satisfies Record<Kind, unknown>

export function KindIcon(props: { kind: Kind; class?: string }) {
  return (
    <Dynamic
      aria-hidden="true"
      class={cn('size-3 shrink-0', props.class)}
      component={icons[props.kind]}
    />
  )
}

export function From(props: { item: Item; class?: string }) {
  return (
    <Show
      when={props.item.feature}
      fallback={
        <Show when={props.item.conversation}>
          {(id) => (
            <ConversationRef
              class={cn('min-w-0 text-muted-foreground/80', props.class)}
              id={id()}
            />
          )}
        </Show>
      }
    >
      {(feature) => <FeatureTag class="max-w-full min-w-0" feature={feature()} />}
    </Show>
  )
}

export function Badge(props: { count: number }) {
  return (
    <Show when={props.count > 0}>
      <span class="font-mono text-[0.6875rem] text-muted-foreground" title="Unread in Done">
        {props.count}
      </span>
    </Show>
  )
}

export function useUnreadOnly() {
  const [stored, set] = useUiState<boolean>(UNREAD, false)
  return [() => stored(), set] as const
}

export function Filters(props: { items: readonly Item[] }) {
  const [stored, setFilter] = useUiState<Filter>(FILTER, 'all')
  const [unreadOn, setUnreadOn] = useUnreadOnly()
  const active = () => asFilter(stored())
  const scoped = createMemo(() => unreadOnly(props.items, unreadOn()))
  const counts = createMemo(() =>
    filters.map((value) => ({
      value,
      word: filterWord[value],
      count: filtered(scoped(), value).length,
    })),
  )
  const visible = createMemo(() =>
    counts().filter(({ value, count }) => value === 'all' || count > 0 || value === active()),
  )
  const unread = createMemo(() => unreadOf(filtered(props.items, active())))
  return (
    <div class="flex items-center gap-1">
      <Toggle
        aria-label="Unread only"
        bind={[unreadOn, setUnreadOn]}
        class={cn(chip, 'h-6 shrink-0 text-xs font-normal data-pressed:border-transparent')}
        size={null}
        title="Show only unread rows"
      >
        <span aria-hidden="true" class="size-1.5 shrink-0 rounded-full bg-brand" />
        Unread
        <span class="text-[0.6563rem] text-muted-foreground/80">{unread() || ''}</span>
      </Toggle>
      <FilterChips
        label="Show in Done"
        onChange={(value) => setFilter(asFilter(value))}
        options={visible()}
        value={active()}
      />
    </div>
  )
}

export function AllRead(props: { onShowAll: () => void }) {
  return (
    <div class="flex min-h-0 flex-1 overflow-y-auto" data-done-all-read>
      <div class="m-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
        <span class="flex size-10 items-center justify-center rounded-full bg-muted/60">
          <CheckCheck class="size-5 text-muted-foreground" />
        </span>
        <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em]">Nothing unread here</h2>
        <Button class="mt-4" onClick={props.onShowAll} size="xs" variant="outline">
          Show read rows too
        </Button>
      </div>
    </div>
  )
}

export function SearchBox(props: {
  query: string
  setQuery: (query: string) => void
  phone: boolean
  label?: string
  placeholder?: string
}) {
  let field: HTMLInputElement | undefined
  useShortcut(
    '/',
    () => field?.focus(),
    () => ({
      description: `${props.label ?? 'Done'}: search`,
    }),
  )
  return (
    <label class="flex h-7 w-full max-w-72 min-w-0 items-center gap-1.5 rounded-md border border-border/70 px-2 focus-within:border-ring">
      <Search class="size-3 shrink-0 text-muted-foreground" />
      <Input
        aria-label={`Search ${props.label ?? 'Done'}`}
        class="h-auto w-auto min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 font-mono text-[0.6875rem] outline-none placeholder:text-muted-foreground/60 focus-visible:ring-0"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && props.query) {
            event.preventDefault()
            props.setQuery('')
          }
        }}
        onValueChange={props.setQuery}
        placeholder={props.placeholder ?? 'search titles, text, tags, what you said'}
        ref={(element: HTMLInputElement) => (field = element)}
        value={props.query}
      />
      <Show
        when={props.query}
        fallback={
          <Show when={!props.phone}>
            <Kbd class="h-4 min-w-4 rounded-[3px] px-1 font-mono text-[0.625rem]">/</Kbd>
          </Show>
        }
      >
        <Button
          aria-label="Clear the search"
          class="-mr-1 text-muted-foreground"
          onClick={() => {
            props.setQuery('')
            field?.focus()
          }}
          size="icon-xs"
          title="Clear the search (Esc)"
          variant="ghost"
        >
          <X />
        </Button>
      </Show>
    </label>
  )
}

export function NoMatch(props: { query: string; onClear: () => void }) {
  return (
    <div class="flex min-h-0 flex-1 overflow-y-auto" data-done-no-match>
      <div class="m-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
        <span class="flex size-10 items-center justify-center rounded-full bg-muted/60">
          <Search class="size-5 text-muted-foreground" />
        </span>
        <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em] break-words">
          No rows match “{props.query.trim()}”
        </h2>
        <p class="mt-1 text-[0.875rem] text-muted-foreground">
          Every word has to appear in a row's title, text, feature tag or what you said.
        </p>
        <Button class="mt-4" onClick={props.onClear} size="xs" variant="outline">
          Clear the search
        </Button>
      </div>
    </div>
  )
}

export function Zero(props: { filter: Filter }) {
  return (
    <div class="flex min-h-0 flex-1 overflow-y-auto" data-done-zero>
      <div class="m-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
        <span class="flex size-10 items-center justify-center rounded-full bg-muted/60">
          <Check class="size-5 text-muted-foreground" />
        </span>
        <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em]">
          {emptyWord[props.filter]}
        </h2>
        <p class="mt-1 text-[0.875rem] text-muted-foreground">
          Landings and published pages file themselves here; @ultimate adds assessments, decisions
          and the rest.
        </p>
      </div>
    </div>
  )
}

export function Pick(props: { unread: number }) {
  return (
    <div class="flex min-h-0 min-w-0 flex-1" data-done-pick>
      <p class="m-auto px-6 text-center font-mono text-[0.75rem] text-muted-foreground">
        {props.unread > 0 ? `${props.unread} unread. ` : 'All read. '}Pick a row to read it.
      </p>
    </div>
  )
}

export function useView() {
  const [view, setView] = useUiState<View>(VIEW, 'list')
  const [grouping, setGrouping] = useUiState<Grouping>(GROUP, 'kind')
  const [listGrouping, setListGrouping] = useUiState<ListGrouping>(LIST_GROUP, 'date')
  const [layout, setLayout] = useUiState<Layout>(LAYOUT, 'columns')
  return {
    layout: () => asLayout(layout()),
    setLayout,
    listGrouping: () => asListGrouping(listGrouping()),
    setListGrouping,
    view: () => asView(view()),
    setView,
    grouping: () => asGrouping(grouping()),
    setGrouping,
  }
}

const label = 'font-mono text-[0.6875rem] text-muted-foreground'
const segment = 'gap-1 rounded-[5px] px-2 font-mono text-[0.6875rem] whitespace-nowrap'

const listGroupings = [
  { value: 'date', word: 'Date' },
  { value: 'message', word: 'Message' },
] as const

export function ViewToggle(props: { phone: boolean; compact?: boolean }) {
  const { view, setView, grouping, setGrouping, listGrouping, setListGrouping, layout, setLayout } =
    useView()
  const compact = () => props.phone || props.compact
  return (
    <div class="flex shrink-0 items-center gap-2">
      <SegmentedControl aria-label="Done view" bind={[view, setView]}>
        <SegmentedControlItem aria-label="List" class={segment} value="list">
          <ListIcon class="size-3" />
          {compact() ? '' : 'List'}
        </SegmentedControlItem>
        <SegmentedControlItem aria-label="Board" class={segment} value="board">
          <Kanban class="size-3" />
          {compact() ? '' : 'Board'}
        </SegmentedControlItem>
      </SegmentedControl>
      <Show
        when={view() === 'board'}
        fallback={
          <Show
            when={!props.compact}
            fallback={
              <ChoiceMenu
                label="Group list by"
                onChange={setListGrouping}
                options={listGroupings}
                value={listGrouping()}
              />
            }
          >
            <SegmentedControl aria-label="Group list by" bind={[listGrouping, setListGrouping]}>
              <SegmentedControlItem class={segment} value="date">
                Date
              </SegmentedControlItem>
              <SegmentedControlItem class={segment} value="message">
                Message
              </SegmentedControlItem>
            </SegmentedControl>
          </Show>
        }
      >
        <Show when={!compact()}>
          <span class={label}>Layout</span>
        </Show>
        <SegmentedControl aria-label="Board layout" bind={[layout, setLayout]}>
          <SegmentedControlItem
            aria-label="Columns"
            class={segment}
            title="Show each group as a column"
            value="columns"
          >
            <Columns3 class="size-3" />
          </SegmentedControlItem>
          <SegmentedControlItem
            aria-label="Rows"
            class={segment}
            title="Show each group as a row"
            value="rows"
          >
            <Rows3 class="size-3" />
          </SegmentedControlItem>
        </SegmentedControl>
        <Show
          when={!props.compact}
          fallback={
            <ChoiceMenu
              label="Group board by"
              onChange={setGrouping}
              options={groupings.map((value) => ({ value, word: groupingWord[value] }))}
              value={grouping()}
            />
          }
        >
          <SegmentedControl aria-label="Group board by" bind={[grouping, setGrouping]}>
            <For each={groupings}>
              {(value) => (
                <SegmentedControlItem class={segment} value={value}>
                  {groupingWord[value]}
                </SegmentedControlItem>
              )}
            </For>
          </SegmentedControl>
        </Show>
      </Show>
      <Show when={!props.phone}>
        <Show when={!compact()}>
          <span class={label}>Lineage</span>
        </Show>
        <RailSide />
      </Show>
    </div>
  )
}

function RailSide() {
  const [side, setSide] = useRailSide()
  const other = () => (side() === 'left' ? 'right' : 'left')
  return (
    <Button
      aria-label={`Move lineage to the ${other()} of the card`}
      class="text-muted-foreground"
      onClick={() => setSide(other())}
      size="icon-xs"
      title={`Swap lineage and card (lineage to the ${other()})`}
      variant="ghost"
    >
      <ArrowLeftRight />
    </Button>
  )
}
