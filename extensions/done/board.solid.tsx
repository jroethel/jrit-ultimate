import { For, Show, createMemo } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { api, cn, formatTime, useNow, useUiState } from '@/sdk/solid'
import { FeatureTag } from '../conversations/ui.solid.tsx'
import { KindIcon } from './chrome.solid.tsx'
import { SELECTED, chipsOf, columnsOf, excerptOf, kindWord, shown } from './items.web.ts'
import type { Grouping, Layout, Selection } from './items.web.ts'
import { SaidHead } from './origin.solid.tsx'
import { ReadAction } from './refs.ts'
import type { Item } from './refs.ts'

function Card(props: {
  item: Item
  current: boolean
  feature: boolean
  quoted?: boolean
  repo: string | null | undefined
  select: (item: Item) => void
}) {
  const links = createMemo(() => chipsOf(props.item, props.repo).length)
  return (
    <li data-done-card={props.item.id} data-unread={props.item.read ? undefined : ''}>
      <Button
        aria-current={props.current ? 'true' : undefined}
        aria-label={`Read ${props.item.title} (Done #${props.item.id}${props.item.read ? '' : ', unread'})`}
        class={cn(
          'flex h-auto w-full flex-col items-stretch gap-1 rounded-md border border-border/70 bg-card px-2.5 py-2 text-left font-normal whitespace-normal hover:bg-accent/40',
          props.current && 'border-ring bg-accent/60 hover:bg-accent/60',
        )}
        onClick={() => props.select(props.item)}
        size={null}
        variant={null}
      >
        <span class="flex min-w-0 items-center gap-1.5 font-mono text-[0.6563rem] text-muted-foreground">
          <KindIcon kind={props.item.kind} />
          <Show when={props.feature && props.item.feature} fallback={kindWord[props.item.kind]}>
            {(feature) => <FeatureTag class="max-w-full min-w-0" feature={feature()} />}
          </Show>
          <time class="ml-auto shrink-0 pl-2 tabular-nums">{formatTime(props.item.at)}</time>
          <span
            aria-hidden="true"
            class={cn('size-1.5 shrink-0 rounded-full', !props.item.read && 'bg-brand')}
          />
        </span>
        <span
          class={cn(
            'line-clamp-3 text-[0.8125rem] leading-5 break-words',
            props.item.read ? 'text-foreground/75' : 'font-medium text-foreground',
          )}
        >
          {props.item.title}
        </span>
        <Show
          when={props.quoted}
          fallback={
            <Show when={props.item.gist}>
              <span class="truncate text-[0.75rem] text-muted-foreground">{props.item.gist}</span>
            </Show>
          }
        >
          <span class="my-0.5 line-clamp-3 border-l-2 border-border pl-2 text-[0.75rem] leading-[1.0625rem] text-foreground/70">
            {excerptOf(props.item)}
          </span>
        </Show>
        <Show when={links() > 0}>
          <span class="font-mono text-[0.625rem] text-muted-foreground/80">
            {links()} {links() === 1 ? 'link' : 'links'}
          </span>
        </Show>
      </Button>
    </li>
  )
}

export function Board(props: {
  items: readonly Item[]
  grouping: Grouping
  layout: Layout
  phone: boolean
  repo: string | null | undefined
}) {
  const [selected, setSelected] = useUiState<Selection>(SELECTED, null)
  const now = useNow(60_000)
  const current = createMemo(() => shown(props.items, selected()))
  const columns = createMemo(() => columnsOf(props.items, props.grouping, now()))
  const rows = () => props.layout === 'rows'
  const select = (item: Item) => {
    setSelected({ id: item.id, open: true })
    if (!item.read) void api.action(ReadAction, { id: item.id })
  }
  return (
    <div
      class={cn(
        'flex min-h-0 flex-1 gap-3 px-3 pt-2 pb-4',
        rows()
          ? 'flex-col overflow-y-auto'
          : 'overflow-x-auto pointer-coarse:snap-x pointer-coarse:snap-mandatory',
      )}
      data-done-board={props.grouping}
      data-done-layout={props.layout}
    >
      <For each={columns()} keyed={(column) => column.key}>
        {(column) => (
          <section
            aria-label={column().label}
            class={cn(
              'flex shrink-0 flex-col',
              rows() ? 'min-w-0' : 'w-60 snap-start pointer-coarse:w-[80vw]',
            )}
          >
            <Show
              when={column().said}
              fallback={
                <h3 class="flex min-w-0 items-center gap-1.5 px-1 pb-2 section-label">
                  <Show when={column().feature} fallback={column().label}>
                    {(feature) => <FeatureTag class="max-w-full min-w-0" feature={feature()} />}
                  </Show>
                  <span class="text-muted-foreground/60">{column().items.length}</span>
                </h3>
              }
            >
              {(said) => <SaidHead class={cn('px-1 pb-2', rows() && 'max-w-xl')} said={said()} />}
            </Show>
            <ul
              class={cn(
                'flex min-h-0 gap-1.5',
                rows()
                  ? 'items-start overflow-x-auto pb-1 pointer-coarse:snap-x pointer-coarse:snap-mandatory [&>li]:w-60 [&>li]:shrink-0 [&>li]:snap-start pointer-coarse:[&>li]:w-[80vw]'
                  : 'flex-col overflow-y-auto',
              )}
            >
              <For each={column().items} keyed={(item) => item.id}>
                {(item) => (
                  <Card
                    current={!props.phone && !!selected()?.open && item().id === current()?.id}
                    feature={props.grouping !== 'feature' || !column().feature}
                    item={item()}
                    quoted={column().quoted}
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
  )
}
