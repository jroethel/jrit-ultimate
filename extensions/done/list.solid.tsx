import type { JSX } from '@solidjs/web'
import { For, Show, createMemo } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import { api, cn, formatTime, useNow, useShortcut, useUiState } from '@/sdk/solid'
import { FeatureTag } from '../conversations/ui.solid.tsx'
import { KindIcon } from './chrome.solid.tsx'
import {
  SELECTED,
  chipsOf,
  excerptOf,
  groupByDay,
  groupByMessage,
  kindWord,
  shown,
} from './items.web.ts'
import type { Selection } from './items.web.ts'
import { Links } from './links.solid.tsx'
import { SaidHead } from './origin.solid.tsx'
import { ReadAction } from './refs.ts'
import type { Item } from './refs.ts'

function Row(props: {
  item: Item
  current: boolean
  repo: string | null | undefined
  quoted?: boolean
  select: (item: Item) => void
}) {
  const chips = createMemo(() => chipsOf(props.item, props.repo))
  return (
    <li
      class={cn(
        'relative flex flex-col gap-1.5 rounded-md px-3 py-2.5 hover:bg-accent/40',
        props.current && 'bg-accent/60 hover:bg-accent/60',
      )}
      data-done-row={props.item.id}
      data-unread={props.item.read ? undefined : ''}
    >
      <Button
        aria-current={props.current ? 'true' : undefined}
        aria-label={`Read ${props.item.title} (Done #${props.item.id}${props.item.read ? '' : ', unread'})`}
        class="flex w-full flex-col items-stretch gap-1 text-left font-normal after:absolute after:inset-0 after:rounded-md focus-visible:ring-0 focus-visible:after:ring-1 focus-visible:after:ring-ring"
        onClick={(event) => {
          if (event?.currentTarget instanceof HTMLElement) event.currentTarget.blur()
          props.select(props.item)
        }}
        size={null}
        variant={null}
      >
        <span class="flex min-w-0 items-center gap-1.5 font-mono text-[0.6563rem] text-muted-foreground">
          <KindIcon kind={props.item.kind} />
          <span class="shrink-0">{kindWord[props.item.kind]}</span>
          <Show when={props.item.feature}>
            {(feature) => (
              <>
                <span aria-hidden="true" class="text-muted-foreground/50">
                  ·
                </span>
                <FeatureTag class="max-w-full min-w-0" feature={feature()} />
              </>
            )}
          </Show>
          <time
            class="ml-auto shrink-0 pl-2 text-[0.6875rem] tabular-nums"
            datetime={new Date(props.item.at).toISOString()}
            title={new Date(props.item.at).toLocaleString()}
          >
            {formatTime(props.item.at)}
          </time>
          <span
            aria-hidden="true"
            class={cn('size-1.5 shrink-0 rounded-full', !props.item.read && 'bg-brand')}
          />
        </span>
        <span
          class={cn(
            'line-clamp-2 text-[0.8125rem] leading-5 break-words whitespace-normal',
            props.item.read ? 'font-normal text-foreground/75' : 'font-medium text-foreground',
          )}
        >
          {props.item.title}
        </span>
        <Show when={props.quoted ? `“${excerptOf(props.item)}”` : props.item.gist}>
          {(line) => (
            <span class="truncate text-[0.75rem] font-normal text-muted-foreground">{line()}</span>
          )}
        </Show>
      </Button>
      <Links chips={chips()} item={props.item} pane={false} />
    </li>
  )
}

const keyClass = 'h-4 min-w-4 rounded-[3px] px-1 font-mono text-[0.625rem]'

export function List(props: {
  items: readonly Item[]
  phone: boolean
  head: JSX.Element
  empty?: JSX.Element
  repo: string | null | undefined
  byMessage?: boolean
}) {
  const now = useNow(60_000)
  const [selected, setSelected] = useUiState<Selection>(SELECTED, null)
  const current = createMemo(() => shown(props.items, selected()))
  const groups = createMemo(() => groupByDay(props.byMessage ? [] : props.items, now()))
  const said = createMemo(() => (props.byMessage ? groupByMessage(props.items) : []))
  const order = createMemo(() =>
    props.byMessage ? said().flatMap((group) => group.items) : props.items,
  )
  const select = (item: Item) => {
    setSelected({ id: item.id, open: true })
    if (!item.read) void api.action(ReadAction, { id: item.id })
  }
  const move = (step: number) => () => {
    const at = order().findIndex((candidate) => candidate.id === current()?.id)
    const next = order()[Math.max(0, Math.min(order().length - 1, at + step))]
    if (next) select(next)
  }
  const keys = () => ({ when: () => !props.phone && props.items.length > 0, repeat: true })
  useShortcut('j', move(1), () => ({ ...keys(), description: 'Done: next row' }))
  useShortcut('k', move(-1), () => ({ ...keys(), description: 'Done: previous row' }))

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      {props.head}
      <Show when={props.items.length > 0} fallback={props.empty}>
        <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-4" data-done-list>
          <For each={said()} keyed={(group) => group.key}>
            {(group) => (
              <section aria-label={group().excerpts[0] ?? 'Origin not recorded'}>
                <SaidHead class="px-3 pt-3 pb-1" said={group()} />
                <ul class="ml-5 flex flex-col border-l border-muted-foreground/40 pl-1">
                  <For each={group().items} keyed={(item) => item.id}>
                    {(item) => (
                      <Row
                        current={!props.phone && item().id === current()?.id}
                        item={item()}
                        quoted={group().excerpts.length > 1}
                        repo={props.repo}
                        select={select}
                      />
                    )}
                  </For>
                </ul>
              </section>
            )}
          </For>
          <For each={groups()} keyed={(group) => group.day}>
            {(group) => (
              <section aria-label={group().label}>
                <h3 class="sticky top-0 z-20 flex items-baseline gap-1.5 bg-background px-3 pt-3 pb-1.5 section-label">
                  {group().label}
                  <span class="text-muted-foreground/60">{group().items.length}</span>
                </h3>
                <ul class="flex flex-col">
                  <For each={group().items} keyed={(item) => item.id}>
                    {(item) => (
                      <Row
                        current={!props.phone && item().id === current()?.id}
                        item={item()}
                        repo={props.repo}
                        select={select}
                      />
                    )}
                  </For>
                </ul>
              </section>
            )}
          </For>
        </div>
        <Show when={!props.phone}>
          <div class="flex items-center gap-1 border-t border-border/70 px-5 py-2 font-mono text-[0.6875rem] text-muted-foreground">
            <Kbd class={keyClass}>j</Kbd>
            <Kbd class={keyClass}>k</Kbd> next · opening a row marks it read
          </div>
        </Show>
      </Show>
    </div>
  )
}
