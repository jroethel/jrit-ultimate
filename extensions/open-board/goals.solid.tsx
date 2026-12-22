import type { ConversationId } from '@earendil-works/pi-durable'
import { Check, ChevronRight, CircleDashed, CircleSlash, Flag } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  ROOT,
  cn,
  formatAgo,
  keepLast,
  showSurface,
  switchConversation,
  useAction,
  useExtensionUiState,
} from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import type { Criterion as CriterionItem, Task } from '../goal/refs.ts'
import { AskButton, AskedLink } from './ask.solid.tsx'
import { ColumnEdge, columnClass, useColumnWidth } from './columns.solid.tsx'
import type { AskItem } from './ask.solid.tsx'
import { goalsOf } from './goals.web.ts'
import type { GoalCard, GoalFacts } from './goals.web.ts'
import type { State } from './groups.web.ts'
import { GoalsAction } from './refs.ts'
import { StateLine } from './state.solid.tsx'

const SHOWN = 10

export type StateOf = (id: ConversationId) => State | undefined

function open(id: ConversationId) {
  showSurface('agent')
  switchConversation(id)
}

const met = (card: GoalCard) => card.goal.criteria.filter((item) => item.status === 'met').length

const taskDots: Record<Task['status'], string> = {
  todo: 'bg-muted-foreground/60',
  in_progress: 'animate-pulse-dot bg-brand',
  done: 'bg-success',
  blocked: 'bg-error',
  canceled: 'bg-muted-foreground/30',
}

const outcomeClass = {
  met: 'text-success',
  blocked: 'text-warning',
  ended: 'text-muted-foreground',
  concluded: 'text-muted-foreground',
}

function Outcome(props: { card: GoalCard }) {
  const ended = () => props.card.goal.ended!
  const total = () => props.card.goal.criteria.length
  return (
    <Show
      when={ended().outcome === 'concluded' && props.card.landed !== undefined}
      fallback={
        <>
          <span class={cn('shrink-0', outcomeClass[ended().outcome])}>{ended().outcome}</span>
          <Show when={total() && ended().outcome !== 'concluded'}>
            <span class="shrink-0 tabular-nums">
              {met(props.card)}/{total()}
            </span>
          </Show>
        </>
      }
    >
      <span
        class={cn('shrink-0', { 'text-success': props.card.landed === true })}
        title={
          props.card.landed
            ? 'The branch landed and closed without ticking its checklist'
            : 'The branch closed without landing here; work it delivered elsewhere, such as a page, is not counted'
        }
      >
        {props.card.landed ? 'landed' : 'not landed'}
      </span>
    </Show>
  )
}

function Summary(props: { card: GoalCard }) {
  return (
    <Show when={props.card.goal.ended?.summary}>
      {(summary) => (
        <p class="text-[0.75rem] leading-snug whitespace-pre-wrap text-foreground/90">
          {summary()}
        </p>
      )}
    </Show>
  )
}

function Owner(props: { card: GoalCard }) {
  return (
    <Button
      aria-label={`Open the conversation of goal ${props.card.goal.id} (#${props.card.conversation})`}
      class="h-auto w-full min-w-0 justify-start px-0 py-0 text-left font-mono text-[0.6563rem] font-normal text-muted-foreground hover:text-foreground"
      onClick={() => open(props.card.conversation)}
      size={null}
      variant={null}
    >
      <ConversationRef class="min-w-0" id={props.card.conversation} />
    </Button>
  )
}

export function useFolds() {
  const [opened, setOpened] = useExtensionUiState<Record<string, boolean>>('opened', {})
  return (key: string, initial: boolean) =>
    [
      () => opened()[key] ?? initial,
      (next: boolean) => setOpened((all) => ({ ...all, [key]: next })),
    ] as const
}

function Clamped(props: { text: string; quiet: boolean; struck?: boolean; status: string }) {
  const [full, setFull] = createSignal(false)
  return (
    <Button
      class={cn(
        'h-auto min-w-0 flex-1 justify-start p-0 text-left font-normal break-words whitespace-normal',
        {
          'text-muted-foreground': props.quiet,
          'line-through': props.struck,
        },
      )}
      onClick={() => void setFull(!full())}
      size={null}
      variant={null}
    >
      <span class={cn('min-w-0', { 'line-clamp-2': !full() })}>
        <span class="sr-only">{props.status}: </span>
        {props.text}
      </span>
    </Button>
  )
}

function Criterion(props: { card: GoalCard; item: CriterionItem; n: number }) {
  const ask = (): AskItem => ({
    key: `${props.card.key}:c${props.n}`,
    conversation: props.card.conversation,
    goal: props.card.goal.id,
    kind: 'criterion',
    n: props.n,
    text: props.item.text,
  })
  return (
    <li class="group/item flex flex-col" data-goal-criterion={props.item.status}>
      <div class="flex items-start gap-1.5 text-[0.75rem] leading-snug">
        <span class="mt-0.5 shrink-0">
          {props.item.status === 'met' ? (
            <Check class="size-3 text-success" />
          ) : props.item.status === 'blocked' ? (
            <CircleSlash class="size-3 text-warning" />
          ) : (
            <CircleDashed class="size-3 text-muted-foreground" />
          )}
        </span>
        <Clamped
          quiet={props.item.status === 'met'}
          status={props.item.status}
          text={props.item.text}
        />
        <AskButton item={ask()} />
      </div>
      <AskedLink item={ask()} />
    </li>
  )
}

function TaskLine(props: {
  card: GoalCard
  item: GoalCard['tasks'][number]
  n: number
  stateOf: StateOf
}) {
  const task = () => props.item.task
  const state = () => {
    const { child, status } = task()
    const saidByGoal = props.item.goals.some((card) => !card.goal.ended || card.concluded)
    return child === undefined || status === 'done' || saidByGoal ? undefined : props.stateOf(child)
  }
  const ask = (): AskItem => ({
    key: `${props.card.key}:t${props.n}`,
    conversation: props.card.conversation,
    goal: props.card.goal.id,
    kind: 'phase',
    n: props.n,
    text: task().title,
  })
  return (
    <li class="group/item flex flex-col gap-1" data-goal-task={task().status}>
      <div class="flex items-start gap-1.5 text-[0.75rem] leading-snug">
        <span class={['mt-1.5 size-1.5 shrink-0 rounded-full', taskDots[task().status]]} />
        <Clamped
          quiet={task().status === 'done' || task().status === 'canceled'}
          status={task().status.replace('_', ' ')}
          struck={task().status === 'canceled'}
          text={task().title}
        />
        <AskButton item={ask()} />
      </div>
      <AskedLink item={ask()} />
      <Show when={!props.item.goals.length && task().child}>
        {(child) => (
          <div class="ml-3 flex min-w-0 flex-col gap-0.5">
            <Button
              aria-label={`Open conversation #${child()} working on ${task().title}`}
              class="h-auto min-w-0 justify-start px-0 py-0 text-left font-mono text-[0.6563rem] font-normal text-muted-foreground hover:text-foreground"
              onClick={() => open(child())}
              size={null}
              variant={null}
            >
              <ConversationRef class="min-w-0" id={child()} />
            </Button>
          </div>
        )}
      </Show>
      <For each={props.item.goals} keyed={(card) => card.key}>
        {(card) => (
          <Show
            when={card().goal.ended}
            fallback={
              <div
                class="ml-3 flex flex-col gap-1.5 border-l border-border/60 pl-2"
                data-goal-nested={card().key}
              >
                <GoalHead card={card()} nested />
                <GoalBody card={card()} stateOf={props.stateOf} />
              </div>
            }
          >
            <PhaseChecklist card={card()} />
          </Show>
        )}
      </For>
      <Show when={state()}>
        {(line) => (
          <div class="ml-3 flex min-w-0">
            <StateLine state={line()} />
          </div>
        )}
      </Show>
    </li>
  )
}

function PhaseChecklist(props: { card: GoalCard }) {
  return (
    <Collapsible class="ml-3 flex min-w-0 flex-col gap-1.5" data-goal-nested={props.card.key}>
      <div class="flex min-w-0 items-center gap-1.5 font-mono text-[0.6563rem] text-muted-foreground">
        <CollapsibleTrigger
          aria-label={`Checklist of #${props.card.conversation}, goal ${props.card.goal.id}`}
          class="group/checklist flex shrink-0 items-center gap-1 text-left outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
        >
          <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/checklist:rotate-90" />
          <Outcome card={props.card} />
        </CollapsibleTrigger>
        <div class="flex min-w-0 flex-1">
          <Owner card={props.card} />
        </div>
      </div>
      <CollapsibleContent class="flex flex-col gap-1.5 border-l border-border/60 pl-2">
        <p class="text-[0.75rem] leading-snug break-words text-foreground">
          {props.card.goal.text}
        </p>
        <Summary card={props.card} />
        <GoalLists card={props.card} stateOf={() => undefined} />
      </CollapsibleContent>
    </Collapsible>
  )
}

function Group(props: {
  label: string
  name: string
  count: string
  bind: ReturnType<ReturnType<typeof useFolds>>
  children: JSX.Element
}) {
  return (
    <Collapsible bind={props.bind} class="flex flex-col gap-1 border-t border-border/60 pt-1.5">
      <CollapsibleTrigger
        aria-label={props.label}
        class="group/fold flex h-5 items-center gap-1 text-left font-mono text-[0.625rem] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
      >
        <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/fold:rotate-90" />
        <span class="uppercase">{props.name}</span>
        <span class="tabular-nums">{props.count}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>{props.children}</CollapsibleContent>
    </Collapsible>
  )
}

function phaseCount(card: GoalCard) {
  const by = (status: Task['status']) =>
    card.tasks.filter((item) => item.task.status === status).length
  return [
    by('done') && `${by('done')} done`,
    by('in_progress') && `${by('in_progress')} running`,
    by('blocked') && `${by('blocked')} blocked`,
    by('todo') && `${by('todo')} to do`,
  ]
    .filter(Boolean)
    .join(' · ')
}

function GoalBody(props: { card: GoalCard; stateOf: StateOf }) {
  return (
    <div class="flex flex-col gap-1.5">
      <Owner card={props.card} />
      <Show when={props.stateOf(props.card.conversation)}>
        {(state) => <StateLine state={state()} />}
      </Show>
      <GoalLists card={props.card} stateOf={props.stateOf} />
    </div>
  )
}

function GoalLists(props: { card: GoalCard; stateOf: StateOf }) {
  const fold = useFolds()
  const total = () => props.card.goal.criteria.length
  return (
    <>
      <Show
        when={total()}
        fallback={<p class="text-[0.75rem] text-muted-foreground">No criteria written down yet</p>}
      >
        <Group
          bind={fold(`${props.card.key}:criteria`, false)}
          count={`${met(props.card)}/${total()}`}
          label={`Criteria of goal ${props.card.goal.id} of #${props.card.conversation}`}
          name="Criteria"
        >
          <ol class="flex flex-col gap-1">
            <For each={props.card.goal.criteria} keyed={false}>
              {(item, index) => <Criterion card={props.card} item={item()} n={index + 1} />}
            </For>
          </ol>
        </Group>
      </Show>
      <Show when={props.card.tasks.length}>
        <Group
          bind={fold(`${props.card.key}:phases`, true)}
          count={phaseCount(props.card)}
          label={`Phases of goal ${props.card.goal.id} of #${props.card.conversation}`}
          name="Phases"
        >
          <ol class="flex flex-col gap-1">
            <For each={props.card.tasks} keyed={false}>
              {(item, index) => (
                <TaskLine card={props.card} item={item()} n={index + 1} stateOf={props.stateOf} />
              )}
            </For>
          </ol>
        </Group>
      </Show>
    </>
  )
}

function GoalHead(props: { card: GoalCard; nested?: boolean }) {
  const total = () => props.card.goal.criteria.length
  return (
    <span class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="flex items-center gap-1.5 font-mono text-[0.625rem] text-muted-foreground/80">
        <Flag aria-hidden="true" class="size-3 shrink-0 text-brand" />
        <span class="truncate">
          goal {props.card.goal.id}
          <Show when={!props.nested && props.card.partOf}>
            {(parent) => (
              <>
                {' '}
                · step of #{parent().conversation}’s goal {parent().goal}
              </>
            )}
          </Show>
        </span>
        <Show when={total()}>
          <span class="ml-auto shrink-0 tabular-nums">
            {met(props.card)}/{total()} met
          </span>
        </Show>
      </span>
      <span class="line-clamp-3 text-[0.8125rem] leading-5 break-words text-foreground">
        {props.card.goal.text}
      </span>
    </span>
  )
}

function OpenGoal(props: { card: GoalCard; alone: boolean; stateOf: StateOf }) {
  const fold = useFolds()
  return (
    <li
      class="rounded-md border border-border/70 bg-card px-2.5 py-2"
      data-open-row={props.card.key}
    >
      <Collapsible bind={fold(props.card.key, props.alone)} class="flex flex-col gap-1.5">
        <CollapsibleTrigger
          aria-label={`Goal ${props.card.goal.id} of #${props.card.conversation}: ${props.card.goal.text}`}
          class="group/goal flex w-full min-w-0 items-start gap-1 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <ChevronRight class="mt-0.5 size-3 shrink-0 text-muted-foreground transition-transform group-data-open/goal:rotate-90" />
          <GoalHead card={props.card} />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <GoalBody card={props.card} stateOf={props.stateOf} />
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

function Finished(props: { card: GoalCard; now: number }) {
  const ended = () => props.card.goal.ended!
  return (
    <li data-goal-finished={props.card.key}>
      <Collapsible class="flex flex-col gap-1 rounded-md border border-border/70 bg-card px-2.5 py-1.5">
        <CollapsibleTrigger
          aria-label={`Finished goal ${props.card.goal.id} of #${props.card.conversation}: ${props.card.goal.text}`}
          class="group/finished flex w-full min-w-0 items-start gap-1.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <ChevronRight class="mt-1 size-3 shrink-0 text-muted-foreground transition-transform group-data-open/finished:rotate-90" />
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="line-clamp-2 text-[0.75rem] leading-snug text-foreground">
              {props.card.goal.text}
            </span>
            <span class="flex items-center gap-1.5 font-mono text-[0.625rem] text-muted-foreground/80">
              <Outcome card={props.card} />
              <span class="truncate">#{props.card.conversation}</span>
              <time class="ml-auto shrink-0 tabular-nums">{formatAgo(ended().at, props.now)}</time>
            </span>
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent class="flex flex-col gap-1.5 border-t border-border/60 pt-1.5">
          <Summary card={props.card} />
          <GoalBody card={props.card} stateOf={() => undefined} />
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

function Ended(props: {
  name: string
  label: string
  items: string
  hint?: string
  cards: readonly GoalCard[]
  now: number
}) {
  const [all, setAll] = createSignal(false)
  const more = () => props.cards.length - SHOWN
  return (
    <Show when={props.cards.length}>
      <Collapsible class="mt-1 flex flex-col gap-1.5">
        <CollapsibleTrigger
          aria-label={props.label}
          class="group/done flex h-6 items-center gap-1 px-1 section-label outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
        >
          <ChevronRight class="size-3 transition-transform group-data-open/done:rotate-90" />
          {props.name}
          <span class="text-muted-foreground/60">{props.cards.length}</span>
        </CollapsibleTrigger>
        <CollapsibleContent class="flex flex-col gap-1.5">
          <Show when={props.hint}>
            <p class="px-1 font-mono text-[0.625rem] text-muted-foreground/70">{props.hint}</p>
          </Show>
          <ul class="flex flex-col gap-1.5">
            <For
              each={all() ? props.cards : props.cards.slice(0, SHOWN)}
              keyed={(card) => card.key}
            >
              {(card) => <Finished card={card()} now={props.now} />}
            </For>
          </ul>
          <Show when={more() > 0}>
            <Button
              aria-label={
                all() ? `Show fewer ${props.items}` : `Show ${more()} more ${props.items}`
              }
              class="h-6 justify-start px-1 font-mono text-[0.625rem] font-normal text-muted-foreground/70 hover:text-foreground"
              onClick={() => void setAll(!all())}
              size={null}
              variant={null}
            >
              {all() ? 'fewer' : `+${more()} more`}
            </Button>
          </Show>
        </CollapsibleContent>
      </Collapsible>
    </Show>
  )
}

export function GoalsColumn(props: { facts: GoalFacts; stateOf: StateOf; now: number }) {
  const read = useAction(GoalsAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: 20_000,
  })
  const goals = createMemo(() => goalsOf(read.data() ?? [], props.facts))
  const width = useColumnWidth(() => 'goals')
  return (
    <section aria-label="Goals" class={columnClass} data-open-group="goals" style={width.style()}>
      <ColumnEdge label="Resize the Goals column" width={width} />
      <h3 class="flex items-center gap-1.5 px-1 section-label">
        Goals
        <span class="text-muted-foreground/60">{goals().open.length}</span>
      </h3>
      <p class="px-1 pb-2 font-mono text-[0.625rem] text-muted-foreground/70">
        Open goals, what done means and who works on each
      </p>
      <div class="flex min-h-0 flex-col gap-1.5 overflow-y-auto pb-2">
        <Show when={read.error()}>
          {(error) => <p class="px-1 font-mono text-[0.6563rem] text-warning">{error().message}</p>}
        </Show>
        <ul class="flex flex-col gap-1.5">
          <For
            each={goals().open}
            keyed={(card) => card.key}
            fallback={
              <li class="px-1 font-mono text-[0.6563rem] text-muted-foreground/60">
                {read.loading() ? 'Loading…' : 'No open goal'}
              </li>
            }
          >
            {(card) => (
              <OpenGoal alone={goals().open.length === 1} card={card()} stateOf={props.stateOf} />
            )}
          </For>
        </ul>
        <Ended
          cards={goals().finished}
          items="finished goals"
          label="Finished goals"
          name="Finished"
          now={props.now}
        />
        <Ended
          cards={goals().branchWork}
          hint="Checklists branches kept for their own work, outside your goals"
          items="branch checklists"
          label="Branch work"
          name="Branch work"
          now={props.now}
        />
      </div>
    </section>
  )
}
