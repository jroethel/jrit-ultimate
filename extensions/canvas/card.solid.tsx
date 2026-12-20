import { Crosshair } from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { For, Show } from 'solid-js'
import { Message } from '@/components/ai/message.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import type { SolidEntryProps } from '@/sdk/solid'
import { kinds } from './kinds.solid.tsx'
import { where } from './pins.shared.ts'
import type { SentPins } from './refs.ts'
import { PinChip } from './state.solid.tsx'
import { openOnCanvas } from './ui.solid.tsx'

const sentOf = (data: unknown) => (data as { canvas?: SentPins } | undefined)?.canvas

export function SentPinsCard(props: SolidEntryProps) {
  return (
    <Show when={sentOf(props.entry.data)} fallback={props.core}>
      {(sent) => (
        <Message class="mt-3 first:mt-0" data-canvas-sent={props.entry.id} from="user">
          <div class="min-w-0 divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70 bg-secondary/60">
            <div class="flex h-8 min-w-0 items-center gap-1.5 px-3.5 font-mono text-[0.6875rem] text-muted-foreground">
              <Crosshair class="size-3.5 shrink-0 text-brand" />
              <span class="shrink-0">
                Processing {sent().pins.length} {sent().pins.length === 1 ? 'pin' : 'pins'} on
              </span>
              <Button
                aria-label={`Open ${sent().title} on the canvas`}
                class="min-w-0 truncate font-normal text-foreground/80 hover:text-foreground hover:underline"
                onClick={() => openOnCanvas(sent().path)}
                size={null}
                variant={null}
              >
                {sent().title}
              </Button>
            </div>
            <Show when={sent().note}>
              <p class="px-3.5 py-2 text-[0.9375rem] leading-relaxed whitespace-pre-wrap">
                {sent().note}
              </p>
            </Show>
            <For each={sent().pins}>
              {(pin) => (
                <div class="space-y-1 px-3.5 py-2">
                  <div class="flex min-w-0 items-center gap-1.5">
                    <PinChip n={pin.n} path={sent().path} />
                    <Show when={pin.type}>
                      {(type) => (
                        <span class="flex shrink-0 items-center gap-1 font-mono text-[0.6875rem] text-muted-foreground">
                          <Dynamic class="size-3" component={kinds[type()].icon} />
                          {kinds[type()].label}
                        </span>
                      )}
                    </Show>
                    <span class="min-w-0 truncate font-mono text-[0.6875rem] text-muted-foreground">
                      {where(pin.anchor)}
                    </span>
                  </div>
                  <p class="text-[0.875rem] leading-relaxed break-words whitespace-pre-wrap">
                    {pin.note}
                  </p>
                </div>
              )}
            </For>
          </div>
        </Message>
      )}
    </Show>
  )
}
