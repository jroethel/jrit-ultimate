import { For, Show, createMemo } from 'solid-js'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import { ROOT, cn, keepLast, useAction } from '@/sdk/solid'
import { LoadAction } from './refs.ts'
import type { ProviderLoad } from './refs.ts'

const active = (load: ProviderLoad) =>
  load.held === true || (load.max !== undefined && (load.running > 0 || load.waiting > 0))

export const busy = (load: ProviderLoad) =>
  load.held === true || load.waiting > 0 || (load.max !== undefined && load.running >= load.max)

export const shortLine = (provider: string, load: ProviderLoad) =>
  `${provider} ${load.running}${load.max === undefined ? '' : `/${load.max}`}${load.waiting ? ` · ${load.waiting} waiting` : ''}`

export function Chip() {
  const { data } = useAction(LoadAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: (loads) => (loads && Object.values(loads).some(active) ? 1000 : 5000),
  })
  const shown = createMemo(() => Object.entries(data() ?? {}).filter(([, load]) => active(load)))
  const top = createMemo(() => shown().find(([, load]) => busy(load)) ?? shown()[0])
  return (
    <Show when={top()}>
      {(entry) => (
        <Popover>
          <StatusPopoverTrigger
            aria-label="Model requests per provider"
            class={cn(
              entry()[1].held || entry()[1].waiting ? 'text-warning' : 'text-muted-foreground/70',
            )}
            data-model-gate={entry()[0]}
          >
            <span class="tabular-nums">{shortLine(entry()[0], entry()[1])}</span>
          </StatusPopoverTrigger>
          <PopoverContent
            align="end"
            class="w-80 max-w-[calc(100vw-1rem)] p-0 font-mono"
            side="top"
          >
            <div class="border-b border-border/70 px-3 py-2 section-label">Model requests</div>
            <ul class="space-y-1 px-3 py-2 text-[11.5px] leading-[1.55]">
              <For each={shown()} keyed={([provider]) => provider}>
                {(row) => (
                  <li class="flex items-baseline gap-2">
                    <span class={cn('shrink-0 whitespace-nowrap', row()[1].held && 'text-warning')}>
                      {row()[0]}
                    </span>
                    <span class="ml-auto text-right text-muted-foreground tabular-nums">
                      {row()[1].running}
                      {row()[1].max === undefined ? ' running' : ` of ${row()[1].max} running`}
                      {row()[1].waiting ? ` · ${row()[1].waiting} waiting` : ''}
                    </span>
                  </li>
                )}
              </For>
            </ul>
            <div class="border-t border-border/70 px-3 py-2 text-[11px] text-muted-foreground">
              {shown().some(([, load]) => load.held)
                ? 'A rate-limited provider waits until Play; other providers keep running.'
                : 'Requests over a provider’s cap (modelConcurrency) wait for a free slot.'}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </Show>
  )
}
