import type { ConversationId } from '@earendil-works/pi-durable'
import { CircleDot } from '@lucide/solid'
import { Errored, For, Show, createMemo } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  ErrorCard,
  Header,
  ParkedRuns,
  ROOT,
  Sidebar,
  events,
  formatAgo,
  showSurface,
  switchConversation,
  useConversations,
  useDocOf,
  useNow,
  useEnabled,
  useProvided,
} from '@/sdk/solid'
import {
  FeatureTag,
  hiddenConversationIds,
  useConcluded,
  useOverview,
} from '../conversations/ui.solid.tsx'
import { Waiting } from '../inbox/ui.solid.tsx'
import { MessagesDoc } from '../messages/refs.ts'
import { WaitTimers, emptyMessages, useUnderway } from '../messages/ui.solid.tsx'
import { DoneDoc } from '../done/refs.ts'
import { WorkspacesDoc } from '../workspaces/refs.ts'
import { groupHint, groupWord, groupsOf } from './groups.web.ts'
import type { Group, Row, State, Target } from './groups.web.ts'
import { ColumnEdge, columnClass, useColumnWidth } from './columns.solid.tsx'
import { GoalsColumn } from './goals.solid.tsx'
import { landedOf, ownOf } from './goals.web.ts'
import { StateLine } from './state.solid.tsx'

const noParked: ReadonlySet<number> = new Set()

function useGroups() {
  const conversations = useConversations()
  const concluded = useConcluded()
  const overview = useOverview()
  const underway = useUnderway()
  const parked = useProvided(ParkedRuns, () => null)
  const timers = useProvided(WaitTimers, () => null)
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const { all, failures } = Waiting()
  const messages = useDocOf(() => ROOT, MessagesDoc)
  const now = useNow(60_000)
  const hidden = createMemo(() => hiddenConversationIds(conversations(), concluded()))
  const groups = createMemo(() =>
    groupsOf(
      {
        conversations: conversations(),
        hidden: hidden(),
        overview: overview(),
        underway,
        parked: parked() ?? noParked,
        messages: (messages() ?? emptyMessages).messages,
        waiting: all(),
        queue: workspaces()?.queue ?? [],
        landed: Object.values(workspaces()?.results ?? {}).map((r) => ({
          conversationId: r.conversationId,
          outcome: r.outcome,
          at: r.steps.at(-1)?.at ?? 0,
        })),
        timers: timers() ?? [],
      },
      now(),
    ),
  )
  const states = createMemo(() => {
    const byId = new Map<number, State>()
    for (const group of groups())
      for (const row of group.rows)
        if (row.conversation !== undefined && row.state && !byId.has(row.conversation))
          byId.set(row.conversation, row.state)
    return byId
  })
  const stateOf = (id: ConversationId): State | undefined =>
    states().get(id) ?? (hidden().has(id) ? { text: 'concluded' } : undefined)
  return { groups, failures, hidden, stateOf }
}

function useGoalFacts(concluded: () => ReadonlySet<number>) {
  const conversations = useConversations()
  const workspaces = useDocOf(() => ROOT, WorkspacesDoc)
  const doneOn = useEnabled('done')
  const done = useDocOf(() => (doneOn() ? ROOT : undefined), DoneDoc)
  const own = createMemo(() => ownOf(conversations()))
  const landed = createMemo(() => landedOf(workspaces(), doneOn() ? done() : null))
  return () => ({ concluded: concluded(), own: own(), landed: landed() })
}

function go(target: Target) {
  if ('conversation' in target) {
    showSurface('agent')
    switchConversation(target.conversation)
  } else if ('inbox' in target) {
    events.emit('inbox:open', target.todos ? { filter: 'todo' } : { key: target.inbox })
  }
}

function open(id: ConversationId) {
  showSurface('agent')
  switchConversation(id)
}

function Card(props: { row: Row; now: number }) {
  return (
    <li class="flex flex-col" data-open-row={props.row.key}>
      <Button
        aria-label={`Open ${props.row.title} (${props.row.tag})`}
        class="flex h-auto w-full flex-col items-stretch gap-1 rounded-md border border-border/70 bg-card px-2.5 py-2 text-left font-normal whitespace-normal hover:bg-accent/40"
        onClick={() => go(props.row.target)}
        size={null}
        variant={null}
      >
        <span class="line-clamp-3 text-[0.8125rem] leading-5 break-words text-foreground">
          {props.row.title}
        </span>
        <Show when={props.row.feature}>
          {(feature) => <FeatureTag class="max-w-full min-w-0 self-start" feature={feature()} />}
        </Show>
        <StateLine state={props.row.state} />
        <Show when={props.row.gist}>
          <span class="line-clamp-2 text-[0.75rem] text-muted-foreground">{props.row.gist}</span>
        </Show>
        <span class="flex items-center gap-1.5 font-mono text-[0.625rem] text-muted-foreground/80">
          <span class="truncate">{props.row.tag}</span>
          <Show when={props.row.at > 0}>
            <time class="ml-auto shrink-0 tabular-nums">{formatAgo(props.row.at, props.now)}</time>
          </Show>
        </span>
        <Show when={props.row.state?.guess}>
          {(guess) => (
            <span class="border-t border-dashed border-border/70 pt-1 font-mono text-[0.625rem] text-muted-foreground/80 italic">
              guess: {guess()}
            </span>
          )}
        </Show>
      </Button>
      <Show when={props.row.helpers?.length}>
        <ul class="ml-3 border-l border-border/60 pt-1 pl-2">
          <For each={props.row.helpers} keyed={(helper) => helper.id}>
            {(helper) => (
              <li>
                <Button
                  aria-label={`Open subagent ${helper().title} (#${helper().id})`}
                  class="h-auto w-full justify-start gap-1.5 px-1 py-0.5 text-left font-mono text-[0.6563rem] font-normal text-muted-foreground hover:text-foreground"
                  onClick={() => open(helper().id)}
                  size={null}
                  variant={null}
                >
                  <span class="size-1.5 shrink-0 animate-pulse-dot rounded-full bg-brand" />
                  <span class="truncate">{helper().title}</span>
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </li>
  )
}

function Column(props: { group: Group; now: number }) {
  const width = useColumnWidth(() => props.group.id)
  return (
    <section
      aria-label={groupWord[props.group.id]}
      class={columnClass}
      data-open-group={props.group.id}
      style={width.style()}
    >
      <ColumnEdge label={`Resize the ${groupWord[props.group.id]} column`} width={width} />
      <h3 class="flex items-center gap-1.5 px-1 section-label">
        {groupWord[props.group.id]}
        <span class="text-muted-foreground/60">{props.group.rows.length}</span>
      </h3>
      <p class="px-1 pb-2 font-mono text-[0.625rem] text-muted-foreground/70">
        {groupHint[props.group.id]}
      </p>
      <ul class="flex min-h-0 flex-col gap-1.5 overflow-y-auto pb-2">
        <For
          each={props.group.rows}
          keyed={(row) => row.key}
          fallback={
            <li class="px-1 font-mono text-[0.6563rem] text-muted-foreground/60">Nothing here</li>
          }
        >
          {(row) => <Card now={props.now} row={row()} />}
        </For>
      </ul>
    </section>
  )
}

export function OpenSurface() {
  const { groups, failures, hidden, stateOf } = useGroups()
  const goalsOn = useEnabled('goal')
  const facts = useGoalFacts(hidden)
  const now = useNow(60_000)
  const total = createMemo(() => groups().reduce((sum, group) => sum + group.rows.length, 0))
  return (
    <div class="flex min-h-0 flex-1">
      <Sidebar />
      <main class="flex min-w-0 flex-1 flex-col">
        <Header>
          <span class="flex shrink-0 items-center gap-2 text-[0.8125rem] font-medium">
            <CircleDot class="size-4 text-muted-foreground" />
            Open
            <span class="font-mono text-[0.6875rem] font-normal text-muted-foreground">
              {total()}
            </span>
          </span>
        </Header>
        <div class="flex flex-col gap-1 px-3 has-[[data-extension-error]]:py-1.5">{failures}</div>
        <p class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 pb-1 font-mono text-[0.6563rem] text-muted-foreground/80">
          <span class="rounded border border-border/70 px-1.5 text-foreground/80">working</span>
          recorded by the app
          <span class="rounded border border-dashed border-muted-foreground/50 px-1.5 italic">
            ~ guess
          </span>
          worked out from its last messages, with the reason on the card
        </p>
        <div class="flex min-h-0 flex-1 gap-3 overflow-x-auto px-3 pr-5 pt-2 pb-4 pointer-coarse:snap-x pointer-coarse:snap-mandatory">
          <For each={groups()} keyed={(group) => group.id}>
            {(group) => (
              <>
                <Column group={group()} now={now()} />
                <Show when={group().id === 'you' && goalsOn()}>
                  <Errored
                    fallback={(error) => (
                      <ErrorCard
                        class="max-w-80 min-w-44 flex-1 basis-0 self-start"
                        error={String(error())}
                        extension="open-board"
                        title="Goals could not be shown"
                      />
                    )}
                  >
                    <GoalsColumn facts={facts()} now={now()} stateOf={stateOf} />
                  </Errored>
                </Show>
              </>
            )}
          </For>
        </div>
      </main>
    </div>
  )
}

export function OpenBadge() {
  const { groups } = useGroups()
  const count = () => groups().find((group) => group.id === 'working')?.rows.length ?? 0
  return (
    <Show when={count() > 0}>
      <span class="font-mono text-[0.6875rem] text-muted-foreground" title="Branches working now">
        {count()}
      </span>
    </Show>
  )
}
