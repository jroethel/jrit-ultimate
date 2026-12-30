import { ChevronRight, Pin, RotateCcw, Trash2 } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import { api, cn, formatAgo, plural } from '@/sdk/solid'
import { DeleteAction, KeepAction, RestoreAction } from '../artifacts/refs.ts'
import type { TrashedPage } from '../artifacts/refs.ts'
import { expiryOf } from './artifacts.web.ts'
import type { Artifact } from './artifacts.web.ts'
import { dayWord } from './items.web.ts'

export type Removal = ReturnType<typeof createRemoval>

export function createRemoval(refetch: () => unknown) {
  const [last, setLast] = createSignal<string>()
  return {
    last,
    keep: (page: Artifact, keep: boolean) =>
      api.action(KeepAction, { slug: page.slug, keep }).then(refetch),
    remove: async ({ slug, scope }: Artifact) => {
      if (scope === 'project') return
      const { id } = await api.action(DeleteAction, { slug, scope })
      await refetch()
      setLast(id)
    },
    restore: ({ id, scope }: TrashedPage) => api.action(RestoreAction, { id, scope }).then(refetch),
  }
}

export function KeepToggle(props: { page: Artifact; removal: Removal; compact?: boolean }) {
  return (
    <Show when={props.page.scope === 'local' && !props.page.unavailable}>
      <Toggle
        aria-label={`Keep ${props.page.title}`}
        bind={[() => !!props.page.kept, (keep) => void props.removal.keep(props.page, keep)]}
        class={cn(
          'text-muted-foreground data-pressed:text-brand',
          props.compact && 'pointer-coarse:size-8',
        )}
        size={props.compact ? 'icon-xs' : 'sm'}
        title={
          props.page.kept
            ? 'Kept: never expires. Press to let it expire again.'
            : 'Keep this page: it never expires'
        }
      >
        <Pin class={cn('size-3.5', props.page.kept && 'fill-current')} />
        {props.compact ? '' : props.page.kept ? 'Kept' : 'Keep'}
      </Toggle>
    </Show>
  )
}

export function DeleteButton(props: { page: Artifact; removal: Removal; compact?: boolean }) {
  return (
    <Show when={props.page.scope !== 'project' && !props.page.unavailable}>
      <Button
        aria-label={`Delete ${props.page.title}`}
        class={cn(
          'text-muted-foreground hover:text-destructive',
          props.compact && 'pointer-coarse:size-8',
        )}
        onClick={() => props.removal.remove(props.page)}
        size={props.compact ? 'icon-xs' : 'sm'}
        title="Move to the trash, everywhere it is available; you can undo it"
        variant="ghost"
      >
        <Trash2 class="size-3.5" />
        {props.compact ? '' : 'Delete'}
      </Button>
    </Show>
  )
}

export function CardActions(props: { page: Artifact; removal: Removal }) {
  const hidden =
    'invisible group-focus-within/artifact:visible group-hover/artifact:visible pointer-coarse:visible'
  return (
    <div class="absolute right-2 bottom-1.5 flex items-center">
      <span class={cn(!props.page.kept && hidden)}>
        <KeepToggle compact page={props.page} removal={props.removal} />
      </span>
      <span class={hidden}>
        <DeleteButton compact page={props.page} removal={props.removal} />
      </span>
    </div>
  )
}

export function ExpiryLine(props: { page: Artifact; now: number }) {
  const expiry = () => expiryOf(props.page, props.now)
  return (
    <Show
      when={expiry()}
      fallback={
        <p class="mt-1 text-[0.875rem] text-muted-foreground">
          {props.page.kept ? 'Kept: never expires.' : 'Does not expire.'}
        </p>
      }
    >
      {(due) => (
        <p
          class={cn('mt-1 text-[0.875rem]', due().soon ? 'text-warning' : 'text-muted-foreground')}
          title={new Date(props.page.expires!).toLocaleString()}
        >
          Expires {due().when}, then waits 30 days in the trash. Keep it, or publish it again, to
          hold on to it.
        </p>
      )}
    </Show>
  )
}

export function TrashBar(props: {
  trash: readonly TrashedPage[]
  days: number | null | undefined
  removal: Removal
  now: number
}) {
  const [open, setOpen] = createSignal(false)
  const held = () => props.trash.filter((page) => page.gone.until > props.now)
  const justDeleted = () => held().find((page) => page.id === props.removal.last())
  return (
    <Collapsible
      bind={[open, setOpen]}
      class="shrink-0 border-t border-border/70 font-mono text-[0.6875rem] text-muted-foreground"
      data-artifacts-trash
    >
      <Show when={justDeleted()}>
        {(page) => (
          <output class="flex items-center gap-2 border-b border-border/70 bg-accent/40 py-1.5 pr-2 pl-3">
            <span class="min-w-0 flex-1 truncate text-foreground" title={page().title}>
              Deleted {page().title}
            </span>
            <Button
              aria-label={`Undo deleting ${page().title}`}
              onClick={() => props.removal.restore(page())}
              size="xs"
              variant="outline"
            >
              Undo
            </Button>
          </output>
        )}
      </Show>
      <div class="flex h-9 items-center gap-2 px-3">
        <CollapsibleTrigger class="group/trash flex shrink-0 items-center gap-1.5 rounded-sm outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring">
          <ChevronRight class="size-3 transition-transform group-aria-expanded/trash:rotate-90" />
          Trash {held().length || ''}
        </CollapsibleTrigger>
        <span
          class="ml-auto truncate"
          title="Counted from the last publish; artifacts.expireDays in ~/.ultimate/settings.json changes it"
        >
          {props.days === null
            ? 'pages never expire'
            : `local pages expire after ${plural(props.days ?? 30, 'day')}`}
        </span>
      </div>
      <CollapsibleContent>
        <ul class="max-h-56 overflow-y-auto px-3 pb-2">
          <For
            each={held()}
            fallback={<li class="pb-1">Empty. Deleted and expired pages wait here for 30 days.</li>}
            keyed={(page) => page.id}
          >
            {(page) => (
              <li class="flex items-center gap-2 py-1">
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-foreground" title={page().title}>
                    {page().title}
                  </span>
                  {page().gone.why} {formatAgo(page().gone.at, props.now, { ago: true })} · erased{' '}
                  {dayWord(page().gone.until, props.now)}
                </span>
                <Button
                  aria-label={`Restore ${page().title}`}
                  onClick={() => props.removal.restore(page())}
                  size="xs"
                  variant="outline"
                >
                  <RotateCcw />
                  Restore
                </Button>
              </li>
            )}
          </For>
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}
