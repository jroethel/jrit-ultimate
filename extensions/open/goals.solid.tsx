import type { ConversationId } from '@earendil-works/pi-durable'
import { ChevronRight, Flag } from '@lucide/solid'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { ROOT, formatAgo, keepLast, showSurface, switchConversation, useAction } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import type { Task } from '../goal/refs.ts'
import { CriterionRow } from '../goal/ui.solid.tsx'
import { goalsOf } from './goals.web.ts'
import type { GoalCard } from './goals.web.ts'
import type { State } from './groups.web.ts'
import { GoalsAction } from './refs.ts'
import { StateLine } from './state.solid.tsx'

const FINISHED = 10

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

function TaskLine(props: { item: GoalCard['tasks'][number]; stateOf: StateOf }) {
  const task = () => props.item.task
  return (
    <li class="flex flex-col gap-1" data-goal-task={task().status}>
      <div class="flex items-start gap-1.5 text-[0.75rem] leading-snug">
        <span class={['mt-1.5 size-1.5 shrink-0 rounded-full', taskDots[task().status]]} />
        <span
          class={[
            'min-w-0 flex-1 break-words',
            {
              'text-muted-foreground line-through': task().status === 'canceled',
            },
          ]}
        >
          <span class="sr-only">{task().status.replace('_', ' ')}: </span>
          {task().title}
        </span>
      </div>
      <Show when={task().child !== undefined && !props.item.child && task().child}>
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
            <Show when={task().status !== 'done' && props.stateOf(child())}>
              {(state) => <StateLine state={state()} />}
            </Show>
          </div>
        )}
      </Show>
      <Show when={props.item.child}>
        {(child) => (
          <div class="ml-3 border-l border-border/60 pl-2" data-goal-nested={child().key}>
            <GoalBody card={child()} nested stateOf={props.stateOf} />
          </div>
        )}
      </Show>
    </li>
  )
}

function GoalBody(props: { card: GoalCard; nested?: boolean; stateOf: StateOf }) {
  const total = () => props.card.goal.criteria.length
  return (
    <div class="flex flex-col gap-1.5">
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
      <p class="line-clamp-3 text-[0.8125rem] leading-5 break-words text-foreground">
        {props.card.goal.text}
      </p>
      <Owner card={props.card} />
      <Show when={props.stateOf(props.card.conversation)}>
        {(state) => <StateLine state={state()} />}
      </Show>
      <Show
        when={total()}
        fallback={<p class="text-[0.75rem] text-muted-foreground">No criteria written down yet</p>}
      >
        <ol class="space-y-0.5">
          <For each={props.card.goal.criteria} keyed={false}>
            {(item) => <CriterionRow compact item={item()} />}
          </For>
        </ol>
      </Show>
      <Show when={props.card.tasks.length}>
        <ol class="flex flex-col gap-1 border-t border-border/60 pt-1.5">
          <For each={props.card.tasks} keyed={false}>
            {(item) => <TaskLine item={item()} stateOf={props.stateOf} />}
          </For>
        </ol>
      </Show>
    </div>
  )
}

function Finished(props: { card: GoalCard; now: number }) {
  const ended = () => props.card.goal.ended!
  const total = () => props.card.goal.criteria.length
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
              <span class={outcomeClass[ended().outcome]}>{ended().outcome}</span>
              <Show when={total()}>
                <span class="tabular-nums">
                  {met(props.card)}/{total()}
                </span>
              </Show>
              <span class="truncate">#{props.card.conversation}</span>
              <time class="ml-auto shrink-0 tabular-nums">{formatAgo(ended().at, props.now)}</time>
            </span>
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent class="flex flex-col gap-1.5 border-t border-border/60 pt-1.5">
          <Show when={ended().summary}>
            <p class="text-[0.75rem] leading-snug whitespace-pre-wrap text-foreground/90">
              {ended().summary}
            </p>
          </Show>
          <GoalBody card={props.card} stateOf={() => undefined} />
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

export function GoalsColumn(props: {
  concluded: ReadonlySet<number>
  stateOf: StateOf
  now: number
}) {
  const read = useAction(GoalsAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: 20_000,
  })
  const goals = createMemo(() => goalsOf(read.data() ?? [], props.concluded))
  const [all, setAll] = createSignal(false)
  const finished = () => (all() ? goals().finished : goals().finished.slice(0, FINISHED))
  return (
    <section
      aria-label="Goals"
      class="flex max-w-80 min-w-44 flex-1 basis-0 snap-start flex-col pointer-coarse:w-[80vw] pointer-coarse:max-w-none pointer-coarse:flex-none"
      data-open-group="goals"
    >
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
              <li
                class="rounded-md border border-border/70 bg-card px-2.5 py-2"
                data-open-row={card().key}
              >
                <GoalBody card={card()} stateOf={props.stateOf} />
              </li>
            )}
          </For>
        </ul>
        <Show when={goals().finished.length}>
          <Collapsible class="mt-1 flex flex-col gap-1.5">
            <CollapsibleTrigger
              aria-label="Finished goals"
              class="group/done flex h-6 items-center gap-1 px-1 section-label outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
            >
              <ChevronRight class="size-3 transition-transform group-data-open/done:rotate-90" />
              Finished
              <span class="text-muted-foreground/60">{goals().finished.length}</span>
            </CollapsibleTrigger>
            <CollapsibleContent class="flex flex-col gap-1.5">
              <ul class="flex flex-col gap-1.5">
                <For each={finished()} keyed={(card) => card.key}>
                  {(card) => <Finished card={card()} now={props.now} />}
                </For>
              </ul>
              <Show when={goals().finished.length > FINISHED}>
                <Button
                  aria-label={
                    all()
                      ? 'Show fewer finished goals'
                      : `Show ${goals().finished.length - FINISHED} more finished goals`
                  }
                  class="h-6 justify-start px-1 font-mono text-[0.625rem] font-normal text-muted-foreground/70 hover:text-foreground"
                  onClick={() => void setAll(!all())}
                  size={null}
                  variant={null}
                >
                  {all() ? 'fewer' : `+${goals().finished.length - FINISHED} more`}
                </Button>
              </Show>
            </CollapsibleContent>
          </Collapsible>
        </Show>
      </div>
    </section>
  )
}
