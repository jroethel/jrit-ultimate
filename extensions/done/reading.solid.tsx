import { ArrowLeft, ChevronRight, X } from '@lucide/solid'
import { For, Show, createMemo } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { cn, column, formatTime, plural } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { From, KindIcon } from './chrome.solid.tsx'
import { chipsOf, dayWord, kindWord } from './items.web.ts'
import { LineageFold, LineageRail } from './lineage.solid.tsx'
import { Links } from './links.solid.tsx'
import type { Item } from './refs.ts'

const when = (at: number, now: number) => `${dayWord(at, now)} ${formatTime(at)}`

function Commits(props: { landing: NonNullable<Item['landing']> }) {
  const more = () => props.landing.commits - props.landing.subjects.length
  return (
    <section class="mt-6 overflow-hidden rounded-md border border-border/70 bg-muted/20">
      <header class="flex min-w-0 items-center gap-2 border-b border-border/60 px-3 py-1.5 font-mono text-[0.6875rem] text-muted-foreground">
        <span>Commits</span>
        <span class="truncate text-muted-foreground/70">
          {props.landing.base.slice(0, 7)}…{props.landing.sha.slice(0, 7)}
        </span>
        <Show when={props.landing.pushed}>
          {(pushed) => <span class="ml-auto shrink-0">pushed to {pushed()}</span>}
        </Show>
      </header>
      <ul class="flex flex-col gap-1 px-3 py-2 text-[0.8125rem] leading-5 text-foreground/85">
        <For each={props.landing.subjects} keyed={false}>
          {(subject) => <li class="break-words">{subject()}</li>}
        </For>
        <Show when={more() > 0}>
          <li class="font-mono text-[0.6875rem] text-muted-foreground">+{more()} more</li>
        </Show>
      </ul>
    </section>
  )
}

function Notes(props: { item: Item; now: number }) {
  return (
    <Collapsible class="group/notes mt-6 rounded-md border border-border/70">
      <CollapsibleTrigger
        aria-label={`More detail of ${props.item.title}`}
        class="flex w-full items-center gap-1.5 rounded-md px-3 py-2 section-label hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
      >
        <ChevronRight
          aria-hidden="true"
          class="size-3 transition-transform group-data-open/notes:rotate-90"
        />
        More detail
        <span class="text-muted-foreground/60">· {plural(props.item.notes.length, 'note')}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol class="flex flex-col divide-y divide-border/60 border-t border-border/60">
          <For each={props.item.notes} keyed={false}>
            {(note) => (
              <li class="px-3 py-3">
                <div class="flex min-w-0 items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
                  <Show when={note().conversation} fallback="@ultimate">
                    {(id) => <ConversationRef id={id()} />}
                  </Show>
                  <time
                    class="ml-auto shrink-0 tabular-nums"
                    datetime={new Date(note().at).toISOString()}
                  >
                    {when(note().at, props.now)}
                  </time>
                </div>
                <Markdown
                  class="mt-1.5 text-[0.875rem] leading-6 text-foreground/85"
                  text={note().text}
                  without={['img']}
                />
              </li>
            )}
          </For>
        </ol>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function Reading(props: {
  item: Item
  now: number
  phone: boolean
  repo: string | null | undefined
  onBack: () => void
  onClose?: () => void
}) {
  const chips = createMemo(() => chipsOf(props.item, props.repo))
  return (
    <div class="@container flex min-h-0 min-w-0 flex-1 flex-col" data-done-item={props.item.id}>
      <Show when={props.phone}>
        <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border/70 px-2">
          <Button
            aria-label="Back to Done"
            onClick={() => props.onBack()}
            size="icon"
            variant="ghost"
          >
            <ArrowLeft class="size-4" />
          </Button>
          <span class="section-label">Done</span>
        </div>
      </Show>
      <Show when={props.onClose}>
        {(onClose) => (
          <div class="flex h-10 shrink-0 items-center justify-end border-b border-border/70 px-2">
            <Button
              aria-label={`Close ${props.item.title}`}
              onClick={() => onClose()()}
              size="icon"
              variant="ghost"
            >
              <X class="size-4" />
            </Button>
          </div>
        )}
      </Show>
      <div class="flex min-h-0 flex-1">
        <div class="relative min-h-0 min-w-0 flex-1 overflow-y-auto">
          <article
            class={
              props.phone
                ? 'px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]'
                : cn(column(), 'pt-8 pb-12')
            }
          >
            <header class="flex min-w-0 flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground">
              <span class="flex shrink-0 items-center gap-1 rounded border border-border/70 px-1 text-[0.625rem] leading-4">
                <KindIcon class="size-2.5" kind={props.item.kind} />
                {kindWord[props.item.kind]}
              </span>
              <From item={props.item} />
              <time
                class="ml-auto shrink-0 tabular-nums"
                datetime={new Date(props.item.at).toISOString()}
                title={new Date(props.item.at).toLocaleString()}
              >
                {when(props.item.at, props.now)}
              </time>
            </header>
            <h2 class="mt-3 text-[1.0625rem] leading-7 font-semibold tracking-[-0.01em] break-words">
              {props.item.title}
            </h2>
            <Show when={props.item.gist}>
              <p class="mt-1 text-[0.9375rem] leading-6 text-foreground/90">{props.item.gist}</p>
            </Show>
            <LineageFold
              class={cn('mt-4', !props.phone && '@[38rem]:hidden')}
              item={props.item}
              open={!props.phone}
            />
            <Show when={chips().length > 0}>
              <div class="mt-4">
                <Links chips={chips()} item={props.item} pane />
              </div>
            </Show>
            <Show when={props.item.text}>
              {(text) => (
                <Markdown
                  class="mt-6 border-t border-border/60 pt-5 text-[0.9375rem] leading-6 text-foreground/90"
                  text={text()}
                  without={['img']}
                />
              )}
            </Show>
            <Show when={props.item.landing}>{(landing) => <Commits landing={landing()} />}</Show>
            <Show when={props.item.notes.length > 0}>
              <Notes item={props.item} now={props.now} />
            </Show>
          </article>
        </div>
        <Show when={!props.phone}>
          <LineageRail item={props.item} />
        </Show>
      </div>
    </div>
  )
}
