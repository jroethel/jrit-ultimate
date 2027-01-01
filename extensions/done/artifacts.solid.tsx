import {
  ArrowLeft,
  CloudOff,
  Columns3,
  Crosshair,
  ExternalLink,
  FolderGit2,
  Globe,
  Kanban,
  Library,
  List as ListIcon,
  Monitor,
  RefreshCw,
  Rows3,
  X,
} from '@lucide/solid'
import type { ConversationId } from '@earendil-works/pi-durable'
import { Dynamic } from '@solidjs/web'
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { CopyValue } from '@/components/ui/copy-value.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Toggle, ToggleGroup } from '@/components/ui/toggle.solid.tsx'
import {
  Header,
  Provided,
  ROOT,
  Sidebar,
  api,
  cn,
  column,
  elidePath,
  formatTime,
  plural,
  showSurface,
  switchConversation,
  useAction,
  useEnabled,
  useNow,
  usePageVisible,
  useUiState,
  useViewport,
  writingAs,
} from '@/sdk/solid'
import type { Scope } from '../artifacts/refs.ts'
import { AvailableAction, ListAction, MoveAction, RefreshAction } from '../artifacts/refs.ts'
import {
  CardActions,
  DeleteButton,
  ExpiryLine,
  KeepToggle,
  TrashBar,
  createRemoval,
} from './artifacts-keep.solid.tsx'
import type { Removal } from './artifacts-keep.solid.tsx'
import { openOnCanvas } from '../canvas/ui.solid.tsx'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import {
  ART_GROUP,
  ART_LAYOUT,
  ART_SCOPE,
  ART_SELECTED,
  ART_UNREAD,
  ART_VIEW,
  artGroupingWord,
  artGroupings,
  artifactsOf,
  asArtGrouping,
  asScope,
  availableWords,
  existsHint,
  expiryOf,
  groupArtifacts,
  inScope,
  isAt,
  keyOf,
  scopeFilters,
  scopeHint,
  scopeWord,
  scopes,
  searchedArtifacts,
} from './artifacts.web.ts'
import type { ArtGrouping, Artifact, ScopeFilter } from './artifacts.web.ts'
import { SearchBox, useDone } from './chrome.solid.tsx'
import { ChoiceMenu, FilterChips, Fit, chip } from './fit.solid.tsx'
import { asLayout, asView, dayWord, overTailnet } from './items.web.ts'
import type { Layout, View } from './items.web.ts'
import { ArtifactActions, ArtifactDetails } from './points.web.ts'
import { ReadAction } from './refs.ts'
import { LIST, READING, ResizeHandle, createWidth } from './resize.solid.tsx'

const scopeIcons = { global: Globe, local: Monitor, project: FolderGit2 } satisfies Record<
  Scope,
  unknown
>
const segment = 'gap-1 rounded-[5px] px-2 font-mono text-[0.6875rem] whitespace-nowrap'
const meta = 'font-mono text-[0.6563rem] text-muted-foreground'

function ScopeBadge(props: { scope: Scope }) {
  return (
    <span
      class="inline-flex shrink-0 items-center gap-1 rounded border border-border/70 px-1 text-[0.625rem] leading-4"
      title={existsHint[props.scope]}
    >
      <Dynamic aria-hidden="true" class="size-2.5" component={scopeIcons[props.scope]} />
      {scopeWord[props.scope]}
    </span>
  )
}

function AlsoIn(props: { page: Artifact }) {
  const others = () =>
    scopes.filter((scope) => scope !== props.page.scope && props.page.available.includes(scope))
  return (
    <Show when={others().length > 0}>
      <span
        class="inline-flex shrink-0 items-center gap-0.5 text-muted-foreground/70"
        title={`Also available in ${others()
          .map((scope) => scopeWord[scope])
          .join(' and ')}`}
      >
        +
        <For each={others()} keyed={false}>
          {(scope) => (
            <Dynamic aria-hidden="true" class="size-2.5" component={scopeIcons[scope()]} />
          )}
        </For>
      </span>
    </Show>
  )
}

const linkOf = (page: Artifact) => (overTailnet() && page.tailnet) || page.desktop

function useArtifactView() {
  const [view, setView] = useUiState<View>(ART_VIEW, 'list')
  const [grouping, setGrouping] = useUiState<ArtGrouping>(ART_GROUP, 'time')
  const [layout, setLayout] = useUiState<Layout>(ART_LAYOUT, 'columns')
  return {
    view: () => asView(view()),
    setView,
    grouping: () => asArtGrouping(grouping()),
    setGrouping,
    layout: () => asLayout(layout()),
    setLayout,
  }
}

function ViewControls(props: { phone: boolean; compact?: boolean }) {
  const compact = () => props.phone || props.compact
  const { view, setView, grouping, setGrouping, layout, setLayout } = useArtifactView()
  return (
    <div class="flex shrink-0 items-center gap-2">
      <SegmentedControl aria-label="Artifacts view" bind={[view, setView]}>
        <SegmentedControlItem aria-label="List" class={segment} value="list">
          <ListIcon class="size-3" />
          {compact() ? '' : 'List'}
        </SegmentedControlItem>
        <SegmentedControlItem aria-label="Board" class={segment} value="board">
          <Kanban class="size-3" />
          {compact() ? '' : 'Board'}
        </SegmentedControlItem>
      </SegmentedControl>
      <Show when={view() === 'board'}>
        <SegmentedControl aria-label="Artifacts board layout" bind={[layout, setLayout]}>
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
      </Show>
      <Show when={!props.phone}>
        <Show
          when={!props.compact}
          fallback={
            <ChoiceMenu
              label="Group artifacts by"
              onChange={setGrouping}
              options={artGroupings.map((value) => ({ value, word: artGroupingWord[value] }))}
              value={grouping()}
            />
          }
        >
          <SegmentedControl aria-label="Group artifacts by" bind={[grouping, setGrouping]}>
            <For each={artGroupings}>
              {(value) => (
                <SegmentedControlItem class={segment} value={value}>
                  {artGroupingWord[value]}
                </SegmentedControlItem>
              )}
            </For>
          </SegmentedControl>
        </Show>
      </Show>
    </div>
  )
}

function ScopeFilters(props: { pages: readonly Artifact[] }) {
  const [stored, setScope] = useUiState<ScopeFilter>(ART_SCOPE, 'all')
  const [unreadOn, setUnreadOn] = useUiState<boolean>(ART_UNREAD, false)
  const active = () => asScope(stored())
  const counts = createMemo(() =>
    scopeFilters.map((value) => ({
      value,
      word: scopeWord[value],
      title: value === 'all' ? 'Every scope' : scopeHint[value],
      count: inScope(unreadOn() ? props.pages.filter((page) => !page.read) : props.pages, value)
        .length,
    })),
  )
  const unread = createMemo(
    () => inScope(props.pages, active()).filter((page) => !page.read).length,
  )
  return (
    <div class="flex items-center gap-1">
      <Toggle
        aria-label="Unread only"
        bind={[unreadOn, setUnreadOn]}
        class={cn(chip, 'h-6 shrink-0 text-xs font-normal data-pressed:border-transparent')}
        size={null}
        title="Show only pages published since you last opened them"
      >
        <span aria-hidden="true" class="size-1.5 shrink-0 rounded-full bg-brand" />
        Unread
        <span class="text-[0.6563rem] text-muted-foreground/80">{unread() || ''}</span>
      </Toggle>
      <FilterChips
        label="Show artifacts in scope"
        onChange={(value) => setScope(asScope(value))}
        options={counts()}
        value={active()}
      />
    </div>
  )
}

function Card(props: {
  page: Artifact
  current: boolean
  board: boolean
  now: number
  removal: Removal
  select: (page: Artifact) => void
}) {
  const expiry = () => expiryOf(props.page, props.now)
  return (
    <li
      class="group/artifact relative"
      data-artifact={keyOf(props.page)}
      data-unread={props.page.read ? undefined : ''}
    >
      <Button
        aria-current={props.current ? 'true' : undefined}
        aria-label={`Open ${props.page.title} (in ${scopeWord[props.page.scope]}, available in ${availableWords(props.page).join(', ')}${props.page.unavailable ? ', not on this machine' : ''}${props.page.read ? '' : ', unread'})`}
        class={cn(
          'flex h-auto w-full flex-col items-stretch gap-1 rounded-md px-3 py-2.5 text-left font-normal whitespace-normal hover:bg-accent/40',
          props.board && 'border border-border/70 bg-card px-2.5 py-2',
          props.current && 'bg-accent/60 hover:bg-accent/60',
          props.current && props.board && 'border-ring',
        )}
        onClick={() => props.select(props.page)}
        size={null}
        variant={null}
      >
        <span class={cn(meta, 'flex min-w-0 items-center gap-1.5')}>
          <ScopeBadge scope={props.page.scope} />
          <AlsoIn page={props.page} />
          <Show when={props.page.project}>
            {(project) => <span class="min-w-0 truncate">{project()}</span>}
          </Show>
          <Show when={props.page.unavailable}>
            <span class="inline-flex shrink-0 items-center gap-1" title={props.page.unavailable}>
              <CloudOff aria-hidden="true" class="size-2.5" />
              not here
            </span>
          </Show>
          <Show when={props.page.onDisk === 'changed'}>
            <span
              class="shrink-0 text-warning"
              title="The source file changed since it was published"
            >
              changed
            </span>
          </Show>
          <time class="ml-auto shrink-0 pl-2 tabular-nums">
            {props.page.at ? formatTime(props.page.at) : ''}
          </time>
          <span
            aria-hidden="true"
            class={cn('size-1.5 shrink-0 rounded-full', !props.page.read && 'bg-brand')}
          />
        </span>
        <span
          class={cn(
            'line-clamp-2 text-[0.8125rem] leading-5 break-words',
            props.page.read ? 'text-foreground/75' : 'font-medium text-foreground',
            props.page.unavailable && 'text-muted-foreground',
          )}
        >
          {props.page.title}
        </span>
        <span class={cn(meta, 'pr-14')}>
          {props.page.unavailable ? 'not on this machine' : plural(props.page.pages.length, 'page')}
          <Show when={props.page.conversation}>{(id) => <> · #{id()}</>}</Show>
          <Show when={props.page.kept}> · kept</Show>
          <Show when={expiry()}>
            {(due) => (
              <>
                {' · '}
                <span class={cn(due().soon && 'text-warning')}>expires {due().when}</span>
              </>
            )}
          </Show>
        </span>
      </Button>
      <CardActions page={props.page} removal={props.removal} />
    </li>
  )
}

function SourceLine(props: { page: Artifact; onRefreshed: () => void }) {
  const [refreshing, setRefreshing] = createSignal(false)
  const [failed, setFailed] = createSignal<string>()
  const refresh = () => {
    setRefreshing(true)
    setFailed(undefined)
    return api
      .action(RefreshAction, { path: props.page.path })
      .then(() => props.onRefreshed())
      .catch((error: unknown) => setFailed(error instanceof Error ? error.message : String(error)))
      .finally(() => setRefreshing(false))
  }
  return (
    <Show when={props.page.onDisk && props.page.onDisk !== 'same'}>
      <div
        class="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-warning/40 px-3 py-2 text-[0.8125rem]"
        data-artifact-source={props.page.onDisk}
      >
        <span class="min-w-0 flex-1 text-muted-foreground">
          {props.page.onDisk === 'changed'
            ? 'The source changed on disk since this page was published.'
            : 'The source is gone from disk; this page keeps the last published copy.'}
        </span>
        <Show when={props.page.onDisk === 'changed'}>
          <Button
            aria-label={`Refresh ${props.page.title} from its source`}
            disabled={refreshing()}
            onClick={refresh}
            size="sm"
            title={`Publish again from ${props.page.source}`}
            variant="outline"
          >
            <RefreshCw class={cn('size-3.5', refreshing() && 'animate-spin')} />
            Refresh
          </Button>
        </Show>
        <Show when={failed()}>
          {(message) => <p class="w-full text-[0.75rem] text-destructive">{message()}</p>}
        </Show>
      </div>
    </Show>
  )
}

function Location(props: { page: Artifact; onChanged: (path: string) => void }) {
  const [failed, setFailed] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const run = (write: () => Promise<{ path: string }>) => {
    setBusy(true)
    setFailed(undefined)
    return write()
      .then(({ path }) => props.onChanged(path))
      .catch((error: unknown) => setFailed(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false))
  }
  const exists = () => props.page.scope
  const available = () => scopes.filter((scope) => props.page.available.includes(scope))
  return (
    <section class="mt-5 flex flex-col gap-2.5" data-artifact-location>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span class={cn(meta, 'w-20 shrink-0')}>Exists in</span>
        <SegmentedControl
          aria-label={`Where ${props.page.title} is stored`}
          disabled={busy()}
          onValueChange={(to) => {
            const { path, scope } = props.page
            if (to && to !== scope) void run(() => api.action(MoveAction, { path, to }))
          }}
          value={exists()}
        >
          <For each={scopes}>
            {(scope) => (
              <SegmentedControlItem class={segment} title={existsHint[scope]} value={scope}>
                <Dynamic aria-hidden="true" class="size-3" component={scopeIcons[scope]} />
                {scopeWord[scope]}
              </SegmentedControlItem>
            )}
          </For>
        </SegmentedControl>
      </div>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span class={cn(meta, 'w-20 shrink-0')}>Available in</span>
        <ToggleGroup<Scope>
          aria-label={`Where ${props.page.title} is listed`}
          class="rounded-md border border-border/70 p-0.5"
          disabled={busy()}
          multiple
          onValueChange={(next) => {
            const { path, scope, available: before } = props.page
            const wanted = [...new Set([scope, ...next])]
            if (wanted.length !== before.length)
              void run(() => api.action(AvailableAction, { path, in: wanted }))
          }}
          value={available()}
        >
          <For each={scopes}>
            {(scope) => (
              <Toggle
                class={cn(
                  segment,
                  'h-6 text-muted-foreground data-disabled:cursor-default data-disabled:opacity-100',
                )}
                disabled={scope === props.page.scope}
                size={null}
                title={
                  scope === props.page.scope
                    ? `It is stored here, so it is always available here`
                    : scopeHint[scope]
                }
                value={scope}
              >
                <Dynamic aria-hidden="true" class="size-3" component={scopeIcons[scope]} />
                {scopeWord[scope]}
              </Toggle>
            )}
          </For>
        </ToggleGroup>
      </div>
      <p class={cn(meta, 'text-[0.6875rem]')}>
        One copy, stored in {scopeWord[props.page.scope].toLowerCase()}; every other place links to
        it, and its addresses keep working when it moves.
        <Show when={props.page.scope === 'project' || props.page.available.includes('project')}>
          {' '}
          Project changes are committed on the checkout's branch.
        </Show>
        <Show when={props.page.scope !== 'global' && props.page.available.includes('global')}>
          {' '}
          “Available in: Global” only lists it on this machine. To open it on your other machines,
          set “Exists in” to Global.
        </Show>
      </p>
      <Show when={failed()}>
        {(message) => <p class="text-[0.75rem] text-destructive">{message()}</p>}
      </Show>
    </section>
  )
}

function Reading(props: {
  page: Artifact
  now: number
  phone: boolean
  removal: Removal
  onMoved: (path: string) => void
  onRefreshed: () => void
  onBack: () => void
  onClose?: () => void
}) {
  const canvas = useEnabled('canvas')
  return (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col" data-artifact-open={keyOf(props.page)}>
      <Show when={props.phone || props.onClose}>
        <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border/70 px-2">
          <Show when={props.phone}>
            <Button
              aria-label="Back to Artifacts"
              onClick={() => props.onBack()}
              size="icon"
              variant="ghost"
            >
              <ArrowLeft class="size-4" />
            </Button>
            <span class="section-label">Artifacts</span>
          </Show>
          <Show when={props.onClose}>
            {(onClose) => (
              <Button
                aria-label={`Close ${props.page.title}`}
                class="ml-auto"
                onClick={() => onClose()()}
                size="icon"
                variant="ghost"
              >
                <X class="size-4" />
              </Button>
            )}
          </Show>
        </div>
      </Show>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <article class={props.phone ? 'px-4 pt-4 pb-6' : cn(column(), 'pt-8 pb-12')}>
          <header class={cn(meta, 'flex min-w-0 flex-wrap items-center gap-2 text-[0.6875rem]')}>
            <ScopeBadge scope={props.page.scope} />
            <Show when={props.page.project}>{(project) => <span>{project()}</span>}</Show>
            <Show when={props.page.machine}>
              {(machine) => <span class="text-muted-foreground/70">on {machine()}</span>}
            </Show>
            <Show when={props.page.walled}>
              <span
                class="text-muted-foreground/70"
                title="It can't read your other pages, and it forgets its own settings, such as a theme, when you reload it"
              >
                from another machine
              </span>
            </Show>
            <Show when={props.page.at}>
              {(at) => (
                <time class="ml-auto shrink-0 tabular-nums" title={new Date(at()).toLocaleString()}>
                  {dayWord(at(), props.now)} {formatTime(at())}
                </time>
              )}
            </Show>
          </header>
          <h2 class="mt-3 text-[1.0625rem] leading-7 font-semibold tracking-[-0.01em] break-words">
            {props.page.title}
          </h2>
          <p class="mt-1 text-[0.875rem] text-muted-foreground">
            {existsHint[props.page.scope]}.
            <Show when={props.page.published && props.page.published !== props.page.updated}>
              {' '}
              First published {dayWord(props.page.published!, props.now)}.
            </Show>
          </p>
          <Show
            when={props.page.unavailable}
            fallback={<ExpiryLine now={props.now} page={props.page} />}
          >
            {(why) => (
              <div
                class="mt-4 flex items-start gap-2 rounded-md border border-border/70 px-3 py-2 text-[0.8125rem] text-muted-foreground"
                data-artifact-unavailable
              >
                <CloudOff class="mt-0.5 size-3.5 shrink-0" />
                <span>Not on this machine. {why()}</span>
              </div>
            )}
          </Show>
          <SourceLine onRefreshed={props.onRefreshed} page={props.page} />
          <div class="mt-4 flex flex-wrap items-center gap-2">
            <Show
              when={!props.page.unavailable && linkOf(props.page)}
              fallback={
                <Show when={!props.page.unavailable}>
                  <span class={meta}>No link yet: the pages server is starting.</span>
                </Show>
              }
            >
              {(href) => (
                <Button
                  aria-label={`Open page: ${props.page.title}`}
                  render={(attrs) => (
                    <a {...attrs} href={href()} rel="noreferrer" target="_blank">
                      <ExternalLink class="size-3.5" />
                      Open page
                    </a>
                  )}
                  size="sm"
                />
              )}
            </Show>
            <Show when={canvas() && !props.page.unavailable}>
              <Button
                aria-label={`Open ${props.page.title} on the canvas`}
                onClick={() => openOnCanvas(`${props.page.path}${props.page.pages[0] ?? ''}`)}
                size="sm"
                title="Show the page beside the conversation, to point at spots and talk about them"
                variant="outline"
              >
                <Crosshair class="size-3.5" />
                Open on canvas
              </Button>
            </Show>
            <Show when={!props.page.unavailable}>
              <Provided point={ArtifactActions} input={{ page: props.page }} />
            </Show>
            <Show when={props.page.conversation}>
              {(id) => (
                <Button
                  aria-label={`Open conversation #${id()}`}
                  onClick={() => {
                    showSurface('agent')
                    switchConversation(id() as ConversationId)
                  }}
                  size="sm"
                  variant="link"
                >
                  <ConversationRef id={id() as ConversationId} />
                </Button>
              )}
            </Show>
            <KeepToggle page={props.page} removal={props.removal} />
            <DeleteButton page={props.page} removal={props.removal} />
          </div>
          <Show when={!props.page.unavailable}>
            <Location onChanged={props.onMoved} page={props.page} />
          </Show>
          <Provided point={ArtifactDetails} input={{ page: props.page, now: props.now }} />
          <dl class="mt-6 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t border-border/60 pt-5 font-mono text-[0.75rem]">
            <Show when={props.page.desktop}>
              {(desktop) => (
                <>
                  <dt class="text-muted-foreground">Desktop</dt>
                  <dd class="min-w-0">
                    <CopyValue field="desktop link" value={desktop()} />
                  </dd>
                </>
              )}
            </Show>
            <Show when={props.page.tailnet}>
              {(tailnet) => (
                <>
                  <dt class="text-muted-foreground">Tailnet</dt>
                  <dd class="min-w-0">
                    <CopyValue field="tailnet link" value={tailnet()} />
                  </dd>
                </>
              )}
            </Show>
            <Show when={props.page.source}>
              {(source) => (
                <>
                  <dt class="text-muted-foreground">Source</dt>
                  <dd class="min-w-0">
                    <CopyValue field="source" value={source()}>
                      {elidePath(source(), 64)}
                    </CopyValue>
                  </dd>
                </>
              )}
            </Show>
            <Show when={!props.page.unavailable}>
              <dt class="text-muted-foreground">Files</dt>
              <dd class="min-w-0">
                <CopyValue field="folder" value={props.page.folder}>
                  {elidePath(props.page.folder, 64)}
                </CopyValue>
              </dd>
            </Show>
          </dl>
          <Show when={props.page.pages.length > 1}>
            <section class="mt-6">
              <h3 class="section-label">{plural(props.page.pages.length, 'page')}</h3>
              <ul class="mt-2 flex flex-col gap-1">
                <For each={props.page.pages} keyed={false}>
                  {(name) => (
                    <li>
                      <Show when={linkOf(props.page)} fallback={name()}>
                        {(href) => (
                          <a
                            class="font-mono text-[0.75rem] text-link"
                            href={
                              new URL(
                                encodeURIComponent(name()),
                                href().endsWith('/') ? href() : href().replace(/[^/]*$/, ''),
                              ).href
                            }
                            rel="noreferrer"
                            target="_blank"
                          >
                            {name()}
                          </a>
                        )}
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </section>
          </Show>
        </article>
      </div>
    </div>
  )
}

function Empty(props: {
  title: string
  text: string
  action?: { label: string; run: () => void }
}) {
  return (
    <div class="flex min-h-0 flex-1 overflow-y-auto" data-artifacts-empty>
      <div class="m-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
        <span class="flex size-10 items-center justify-center rounded-full bg-muted/60">
          <Library class="size-5 text-muted-foreground" />
        </span>
        <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em] break-words">
          {props.title}
        </h2>
        <p class="mt-1 text-[0.875rem] text-muted-foreground">{props.text}</p>
        <Show when={props.action}>
          {(action) => (
            <Button class="mt-4" onClick={() => action().run()} size="xs" variant="outline">
              {action().label}
            </Button>
          )}
        </Show>
      </div>
    </div>
  )
}

export function ArtifactsSurface() {
  const visible = usePageVisible()
  const list = useAction(ListAction, null, {
    conversation: ROOT,
    every: () => (visible() ? 30_000 : undefined),
  })
  const { items } = useDone()
  const pages = createMemo(() => artifactsOf(list.data()?.pages ?? [], items()))
  const [query, setQuery] = createSignal('')
  const [stored] = useUiState<ScopeFilter>(ART_SCOPE, 'all')
  const [unreadOn, setUnreadOn] = useUiState<boolean>(ART_UNREAD, false)
  const removal = createRemoval(() => list.refetch())
  const matching = createMemo(() => searchedArtifacts(pages(), query()))
  const rows = createMemo(() =>
    inScope(unreadOn() ? matching().filter((page) => !page.read) : matching(), asScope(stored())),
  )
  const [selected, setSelected] = useUiState<{ key: string; open: boolean } | null>(
    ART_SELECTED,
    null,
  )
  const viewport = useViewport()
  const phone = () => viewport() !== 'desktop'
  const now = useNow(60_000)
  const { view, grouping, layout } = useArtifactView()
  const board = () => view() === 'board'
  const current = createMemo(() => rows().find((page) => isAt(page, selected()?.key)))
  const reading = () => !!current() && !!selected()?.open
  const groups = createMemo(() => groupArtifacts(rows(), phone() ? 'time' : grouping(), now()))
  const listWidth = createWidth({ ...LIST, key: 'ext.done.artifacts.listWidth' }, () => 'right')
  const readingWidth = createWidth(
    { ...READING, key: 'ext.done.artifacts.paneWidth' },
    () => 'left',
  )
  createEffect(
    () => {
      const page = current()
      return page && !page.read && page.row !== undefined && visible() && reading()
        ? page.row
        : undefined
    },
    (id) => {
      if (id !== undefined) writingAs('app', () => void api.action(ReadAction, { id }))
    },
  )
  const select = (page: Artifact) => setSelected({ key: keyOf(page), open: true })
  const close = () => setSelected((value) => value && { ...value, open: false })
  const head = () => (
    <div class="flex flex-col gap-2 px-3 pt-3 pb-1">
      <div class="flex items-center gap-2">
        <SearchBox
          label="Artifacts"
          phone={phone()}
          placeholder="search titles, projects, file names"
          query={query()}
          setQuery={setQuery}
        />
        <Show when={phone()}>
          <ViewControls phone />
        </Show>
      </div>
      <ScopeFilters pages={matching()} />
    </div>
  )
  const empty = () => (
    <Show
      when={query().trim()}
      fallback={
        <Show
          when={unreadOn()}
          fallback={
            <Empty
              text="Change the scope chip, or publish a page in this scope."
              title={`No ${scopeWord[asScope(stored())].toLowerCase()} pages`}
            />
          }
        >
          <Empty
            action={{ label: 'Show read pages too', run: () => setUnreadOn(false) }}
            text="Every page here has been opened since it was last published."
            title="Nothing unread here"
          />
        </Show>
      }
    >
      <Empty
        action={{ label: 'Clear the search', run: () => setQuery('') }}
        text="Every word has to appear in a page's title, project, scope or file names."
        title={`No pages match “${query().trim()}”`}
      />
    </Show>
  )
  const groupsView = () => (
    <Show when={rows().length > 0} fallback={empty()}>
      <div
        class={cn(
          'min-h-0 flex-1',
          board()
            ? cn(
                'flex gap-3 px-3 pt-2 pb-4',
                layout() === 'rows' ? 'flex-col overflow-y-auto' : 'overflow-x-auto',
              )
            : 'overflow-y-auto px-2 pb-4',
        )}
        data-artifacts-board={board() ? layout() : undefined}
        data-artifacts-list={board() ? undefined : ''}
      >
        <For each={groups()} keyed={(group) => group.key}>
          {(group) => (
            <section
              aria-label={group().label}
              class={cn(board() && layout() === 'columns' && 'flex w-60 shrink-0 flex-col')}
            >
              <h3
                class={cn(
                  'flex items-baseline gap-1.5 section-label',
                  board() ? 'px-1 pb-2' : 'sticky top-0 z-20 bg-background px-3 pt-3 pb-1.5',
                )}
              >
                <Show
                  when={grouping() === 'conversation' && group().items[0].conversation}
                  fallback={group().label}
                >
                  {(id) => <ConversationRef id={id() as ConversationId} />}
                </Show>
                <span class="text-muted-foreground/60">{group().items.length}</span>
              </h3>
              <ul
                class={cn(
                  'flex',
                  board() && layout() === 'rows'
                    ? 'gap-1.5 overflow-x-auto pb-1 [&>li]:w-60 [&>li]:shrink-0'
                    : 'flex-col',
                  board() && 'gap-1.5',
                )}
              >
                <For each={group().items} keyed={(page) => keyOf(page)}>
                  {(page) => (
                    <Card
                      board={board()}
                      current={!phone() && !!selected()?.open && isAt(page(), selected()?.key)}
                      now={now()}
                      page={page()}
                      removal={removal}
                      select={select}
                    />
                  )}
                </For>
              </ul>
            </section>
          )}
        </For>
      </div>
    </Show>
  )
  const trash = () => (
    <TrashBar
      days={list.data()?.expireDays}
      now={now()}
      removal={removal}
      trash={list.data()?.trash ?? []}
    />
  )
  const pane = () => (
    <Show
      when={reading() && current()}
      fallback={
        <div class="flex min-h-0 min-w-0 flex-1">
          <p class="m-auto px-6 text-center font-mono text-[0.75rem] text-muted-foreground">
            Pick a page to see its scope, links and source.
          </p>
        </div>
      }
    >
      {(page) => (
        <Reading
          now={now()}
          onMoved={(path) => void list.refetch().then(() => setSelected({ key: path, open: true }))}
          onRefreshed={() => void list.refetch()}
          removal={removal}
          onBack={close}
          onClose={!phone() && board() ? close : undefined}
          page={page()}
          phone={phone()}
        />
      )}
    </Show>
  )
  const body = () => (
    <Show
      when={list.data()}
      fallback={
        <Show when={list.error()} fallback={<Empty text="Reading the pages…" title="Artifacts" />}>
          {(error) => (
            <Empty
              text={`${error().message} Published pages come from the artifacts extension; turn it on in Settings if it is off.`}
              title="Could not list the pages"
            />
          )}
        </Show>
      }
    >
      <Show
        when={pages().length > 0}
        fallback={
          <>
            <Empty
              text="Pages agents publish land here: local to this machine, global for all your machines, or in a project."
              title="Nothing published yet"
            />
            {trash()}
          </>
        }
      >
        <Show
          when={!phone()}
          fallback={
            <Show
              when={reading()}
              fallback={
                <div class="flex min-h-0 flex-1 flex-col">
                  {head()}
                  {groupsView()}
                  {trash()}
                </div>
              }
            >
              {pane()}
            </Show>
          }
        >
          <Show
            when={!board()}
            fallback={
              <div class="flex min-h-0 flex-1">
                <div class="flex min-h-0 min-w-0 flex-1 flex-col">
                  {head()}
                  {groupsView()}
                  {trash()}
                </div>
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
                <div class="flex min-h-0 flex-1 flex-col">
                  {head()}
                  {groupsView()}
                  {trash()}
                </div>
              </div>
              {pane()}
            </div>
          </Show>
        </Show>
      </Show>
    </Show>
  )
  return (
    <div class="flex min-h-0 flex-1">
      <Sidebar />
      <main class="flex min-w-0 flex-1 flex-col">
        <Show when={!phone() || !reading()}>
          <Header>
            <span class="flex shrink-0 items-center gap-2 text-[0.8125rem] font-medium">
              <Library class="size-4 text-muted-foreground" />
              Artifacts
            </span>
            <Show when={!phone()}>
              <Fit narrow={<ViewControls compact phone={false} />}>
                <ViewControls phone={false} />
              </Fit>
            </Show>
          </Header>
        </Show>
        {body()}
      </main>
    </div>
  )
}
