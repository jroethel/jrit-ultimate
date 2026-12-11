import { For, Show, createMemo } from 'solid-js'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import { ROOT, cn, useDocOf, useNow } from '@/sdk/solid'
import { isOverage, summarize } from './pace.shared.ts'
import { Bar, PROVIDERS, Section, hasReset } from './ui.solid.tsx'
import { LimitsDoc } from './refs.ts'
import type { Reading } from './refs.ts'

export const STALE = 6 * 3600_000

export function highest(readings: Record<string, Reading>, now: number) {
  const open = Object.values(readings)
    .flatMap((reading) => reading.windows)
    .filter((window) => !isOverage(window.name) && !hasReset(window, now))
  if (!open.length) return undefined
  return { used: Math.max(...open.map((window) => window.used)) }
}

export const stale = (readings: Record<string, Reading>, now: number) =>
  Object.values(readings).every((reading) => !reading.windows.length || reading.at + STALE < now)

export function Chip() {
  const doc = useDocOf(() => ROOT, LimitsDoc)
  const now = useNow(60_000)
  const readings = () => doc()?.readings ?? {}
  const providers = createMemo(() =>
    PROVIDERS.flatMap((provider) => {
      const reading = readings()[provider.id]
      return reading ? [{ provider, reading }] : []
    }),
  )
  const top = () => highest(readings(), now())
  const tone = () => summarize(readings(), doc()?.samples, now()).tone
  const dim = () => stale(readings(), now())
  return (
    <Show when={providers().some(({ reading }) => reading.windows.length)}>
      <Popover>
        <StatusPopoverTrigger
          aria-label="Subscription usage limits"
          class={cn(dim() && 'text-muted-foreground/60')}
          data-limits={tone() ?? 'ok'}
        >
          <span
            class={cn(
              'flex items-center gap-1',
              !dim() && tone() === 'error' && 'text-error',
              !dim() && tone() === 'warning' && 'text-warning',
            )}
          >
            <span class="flex w-6">
              <Bar used={top()?.used ?? 0} tone={tone()} />
            </span>
            <span class="tabular-nums">{top() ? `${Math.round(top()!.used)}%` : 'reset'}</span>
          </span>
        </StatusPopoverTrigger>
        <PopoverContent align="end" class="w-72 divide-y divide-border/70 p-0 font-mono" side="top">
          <For each={providers()} keyed={({ provider }) => provider.id}>
            {(shown) => (
              <Section
                provider={shown().provider}
                reading={shown().reading}
                samples={doc()?.samples}
                now={now()}
              />
            )}
          </For>
        </PopoverContent>
      </Popover>
    </Show>
  )
}
