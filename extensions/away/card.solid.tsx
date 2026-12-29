import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheckBig,
  CircleHelp,
  GitMerge,
  History,
} from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { For, Show, createEffect, createMemo, createRoot, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  ROOT,
  api,
  cn,
  errorMessage,
  events,
  formatAgo,
  formatDuration,
  notify,
  showSurface,
  switchConversation,
  useDocOf,
  useEnabled,
  useNow,
} from '@/sdk/solid'
import { ConversationRef, OverviewDoc } from '../conversations/ui.solid.tsx'
import { DoneDoc } from '../done/refs.ts'
import { useOpenDone } from '../done/ui.solid.tsx'
import { InboxDoc } from '../inbox/refs.ts'
import { MessagesDoc } from '../messages/refs.ts'
import { AwayDoc, GotItAction } from './refs.ts'
import { awayRows, firstRows } from './rows.web.ts'
import type { Group, Row } from './rows.web.ts'

const amber = 'text-amber-700 dark:text-amber-300'
const looks: Record<Group, { icon: typeof Check; tone: string; count: (n: number) => string }> = {
  needs: {
    icon: CircleHelp,
    tone: amber,
    count: (n) => `${n} ${n === 1 ? 'needs' : 'need'} you`,
  },
  stopped: {
    icon: CircleAlert,
    tone: 'text-error',
    count: (n) => `${n} stopped`,
  },
  landed: { icon: GitMerge, tone: 'text-success', count: (n) => `${n} landed` },
  done: {
    icon: CircleCheckBig,
    tone: 'text-muted-foreground',
    count: (n) => `${n} also done`,
  },
}

const [choice, setChoice] = createRoot(() => createSignal<{ to: number; open: boolean }>())
const [focusWanted, setFocusWanted] = createRoot(() => createSignal(false))

function useAway() {
  const doneOn = useEnabled('done')
  const away = useDocOf(() => ROOT, AwayDoc)
  const log = useDocOf(() => ROOT, MessagesDoc)
  const inbox = useDocOf(() => ROOT, InboxDoc)
  const overview = useDocOf(() => ROOT, OverviewDoc)
  const done = useDocOf(() => (doneOn() ? ROOT : undefined), DoneDoc)
  const absences = () => away()?.absences ?? []
  const rows = createMemo(() => {
    const messages = log()?.messages
    const items = inbox()?.items
    const doneItems = doneOn() ? done()?.items : []
    return messages && items && doneItems && absences().length
      ? awayRows({
          absences: absences(),
          messages,
          inbox: items,
          overview: overview()?.conversations ?? {},
          done: doneItems,
        })
      : []
  })
  const to = () => absences().at(-1)?.to ?? 0
  const acknowledged = () => away()?.gotIt !== undefined
  const open = () => {
    const chosen = choice()
    return chosen?.to === to() ? chosen.open : !acknowledged()
  }
  return { absences, rows, to, acknowledged, open }
}

function reopen(to: number) {
  setChoice({ to, open: true })
  setFocusWanted(true)
}

function fold(to: number) {
  const focusWasInside = document.activeElement?.closest('[data-away-card]')
  setChoice({ to, open: false })
  if (focusWasInside)
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('[data-away-chip]')?.focus({ preventScroll: true }),
    )
}

export function AwayCard() {
  const { absences, rows, to, acknowledged, open } = useAway()
  return (
    <Show when={open() && rows().length > 0}>
      <Card absences={absences()} acknowledged={acknowledged()} rows={rows()} to={to()} />
    </Show>
  )
}

function Card(props: {
  absences: readonly { from: number; to: number }[]
  rows: readonly Row[]
  to: number
  acknowledged: boolean
}) {
  const [all, setAll] = createSignal(false)
  const now = useNow(60_000)
  const first = createMemo(() => firstRows(props.rows))
  const visible = () => (all() ? props.rows : first())
  const hidden = () => props.rows.length - first().length
  const counts = createMemo(() =>
    (Object.keys(looks) as Group[]).flatMap((group) => {
      const count = props.rows.filter((row) => row.group === group).length
      return count ? [{ group, text: looks[group].count(count) }] : []
    }),
  )
  const away = () => {
    const eventful = props.absences.filter(({ from, to }) =>
      props.rows.some(({ at }) => at >= from && at <= to),
    )
    const total = eventful.reduce((sum, { from, to }) => sum + to - from, 0)
    const times = eventful.length
    return `${formatDuration(total)}${times > 1 ? `, ${times} times` : ''}`
  }
  const [error, setError] = createSignal<string>()
  const acknowledge = () => {
    const { to } = props
    setError(undefined)
    if (props.acknowledged) {
      fold(to)
      return undefined
    }
    return api.action(GotItAction, { to }).then(
      () => fold(to),
      (failure: unknown) => void setError(errorMessage(failure)),
    )
  }
  let card!: HTMLElement
  const keepPlainKeysFromTheQuestionCardBehind = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    event.stopPropagation()
    if (event.key !== 'Escape') return
    event.preventDefault()
    fold(props.to)
  }
  createEffect(focusWanted, (wanted) => {
    if (!wanted) return
    card.focus({ preventScroll: true })
    setFocusWanted(false)
  })
  return (
    <section
      aria-label="While you were away"
      class="fixed top-[calc(env(safe-area-inset-top)+5.25rem)] right-3 z-30 flex max-h-[min(36rem,60dvh)] w-[27rem] max-w-[calc(100vw-1.5rem)] animate-fade-in flex-col rounded-md border border-border bg-card font-sans text-card-foreground shadow-lg outline-none"
      data-away-card
      ref={(element) => {
        card = element
        element.addEventListener('keydown', keepPlainKeysFromTheQuestionCardBehind)
      }}
      tabindex={-1}
    >
      <header class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
        <h2 class="text-[0.875rem] font-semibold">
          While you were away <span class="font-normal text-muted-foreground">{away()}</span>
        </h2>
        <span class="flex flex-wrap gap-x-3 font-mono text-[0.6875rem]">
          <For each={counts()} keyed={(count) => count.group}>
            {(count) => (
              <span
                class={
                  count().group === 'landed' ? 'text-muted-foreground' : looks[count().group].tone
                }
              >
                {count().text}
              </span>
            )}
          </For>
        </span>
      </header>
      <ul class="min-h-0 overflow-y-auto overscroll-contain">
        <For each={visible()} keyed={(row) => row.key}>
          {(row) => <Line now={now()} onLeave={() => fold(props.to)} row={row()} />}
        </For>
      </ul>
      <Show when={error()}>
        <p class="shrink-0 border-t border-border/70 px-4 py-2 text-xs text-error" role="alert">
          Not saved: {error()}
        </p>
      </Show>
      <footer class="flex shrink-0 items-center justify-between border-t border-border/70 px-3 py-2">
        <Show when={hidden() > 0} fallback={<span />}>
          <Button
            aria-expanded={all() ? 'true' : 'false'}
            class="text-muted-foreground max-md:h-9"
            onClick={() => setAll(!all())}
            size="xs"
            variant="ghost"
          >
            <ChevronDown class={cn('transition-transform', all() && 'rotate-180')} />
            {all() ? 'Show less' : `Show ${hidden()} more`}
          </Button>
        </Show>
        <Button class="max-md:h-9" onClick={acknowledge} size="xs" variant="ghost">
          <Check /> Got it
        </Button>
      </footer>
    </section>
  )
}

function Line(props: { row: Row; now: number; onLeave: () => void }) {
  const openDone = useOpenDone()
  const open = () => {
    const { message, done, conversation } = props.row
    props.onLeave()
    if (message !== undefined) events.emit('inbox:open', { message })
    else if (done !== undefined) openDone(done)
    else if (conversation !== undefined) {
      showSurface('agent')
      switchConversation(conversation)
    }
  }
  const when = () =>
    props.row.group === 'needs'
      ? `waited ${formatAgo(props.row.at, props.now)}`
      : formatAgo(props.row.at, props.now, { ago: true })
  return (
    <li
      class="flex items-start gap-3 border-t border-border/70 px-4 py-2.5"
      data-away-row={props.row.key}
    >
      <Dynamic
        aria-hidden="true"
        class={cn('mt-0.5 size-4 shrink-0', looks[props.row.group].tone)}
        component={looks[props.row.group].icon}
      />
      <div class="min-w-0 flex-1">
        <Button
          class="h-auto justify-start text-left text-[0.8125rem] leading-5 font-medium whitespace-normal hover:underline"
          onClick={open}
          size={null}
          variant={null}
        >
          {props.row.title}
        </Button>
        <Show when={props.row.detail}>
          <p class="line-clamp-2 text-[0.75rem] leading-[1.125rem] text-muted-foreground">
            {props.row.detail}
          </p>
        </Show>
        <p class="mt-0.5 flex min-w-0 items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
          <Show when={props.row.conversation}>
            {(id) => <ConversationRef class="min-w-0" id={id()} />}
          </Show>
          <span class="shrink-0">{when()}</span>
        </p>
      </div>
      <Show when={props.row.group === 'needs'}>
        <Button
          aria-label={`Answer ${props.row.title}`}
          class="max-md:h-9"
          onClick={open}
          size="xs"
        >
          Answer
        </Button>
      </Show>
    </li>
  )
}

export function AwayChip() {
  const { rows, to, acknowledged, open } = useAway()
  return (
    <Show when={!open() && rows().length > 0}>
      <Button
        aria-label={`Show what happened while you were away: ${rows().length}`}
        class={cn(
          'h-6 gap-1.5 px-1.5 font-mono text-[0.6875rem] font-normal hover:bg-accent',
          acknowledged() ? 'text-muted-foreground hover:text-foreground' : amber,
        )}
        data-away-chip
        onClick={() => reopen(to())}
        size={null}
        title="What happened while you were away"
        variant={null}
      >
        <History class="size-3.5" />
        away {rows().length}
      </Button>
    </Show>
  )
}

const [commanded, setCommanded] = createRoot(() => createSignal(false))
export const showAway = () => void setCommanded(true)

export function OpenByCommand() {
  const { rows, to } = useAway()
  createEffect(
    () => (commanded() ? { to: to(), any: rows().length > 0 } : undefined),
    (asked) => {
      if (!asked) return
      setCommanded(false)
      if (asked.any) reopen(asked.to)
      else
        notify({
          level: 'info',
          message: 'Nothing happened while you were away',
        })
    },
  )
  return null
}
