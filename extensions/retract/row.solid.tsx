import { Undo2 } from '@lucide/solid'
import { createMemo, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import {
  cn,
  formatKeys,
  isMac,
  useCommands,
  useConversationId,
  useExternal,
  useNow,
} from '@/sdk/solid'
import { pendingOf, retract, subscribe } from './sends.web.ts'
import type { Pending } from './sends.web.ts'

const REDUCED_MOTION_STEP_MS = 250

function Countdown(props: { pending: Pending }) {
  let bar!: HTMLSpanElement
  onSettled(() => {
    const total = props.pending.endsAt - props.pending.startedAt
    const left = Math.max(0, props.pending.endsAt - Date.now())
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const animation = bar.animate?.(
      [{ transform: `scaleX(${left / total})` }, { transform: 'scaleX(0)' }],
      {
        duration: left,
        easing: reduced
          ? `steps(${Math.max(1, Math.round(left / REDUCED_MOTION_STEP_MS))})`
          : 'linear',
        fill: 'both',
      },
    )
    return () => animation?.cancel()
  })
  return (
    <span
      aria-hidden="true"
      class="pointer-events-none absolute inset-x-0 bottom-0 h-px overflow-hidden bg-border/60 max-md:inset-x-3"
    >
      <span ref={bar} class="block h-full origin-left bg-brand/70" />
    </span>
  )
}

export function RetractRow() {
  const conversation = useConversationId()
  const pending = useExternal(() => pendingOf(conversation()), subscribe)
  const commands = useCommands()
  const keys = createMemo(() => commands().find((command) => command.id === 'retract.last')?.keys)
  const now = useNow(250, () => pending()?.phase === 'sent')
  const seconds = () => {
    const shown = pending()
    return shown ? Math.max(1, Math.ceil((shown.endsAt - now()) / 1000)) : 0
  }
  return (
    <Show when={pending()} keyed>
      {(shown) => (
        <output
          class="relative flex h-5 min-w-0 items-center gap-2 text-muted-foreground max-md:px-3 pointer-coarse:h-9"
          data-retract={shown.phase}
        >
          <span class="flex min-w-0 items-center gap-1.5">
            <Show
              when={shown.phase === 'sending'}
              fallback={
                <span class="truncate">
                  {shown.phase === 'retracting' ? 'Retracting…' : 'Sent'}
                </span>
              }
            >
              <span class="size-1.5 shrink-0 animate-pulse rounded-full bg-brand" />
              <span class="truncate">Sending…</span>
            </Show>
          </span>
          <Button
            aria-label={`Retract your message to conversation #${shown.send.conversation}`}
            class={cn(
              'h-5 gap-1 rounded-sm px-1.5 font-mono text-[11px] font-normal text-foreground hover:bg-accent pointer-coarse:h-9 pointer-coarse:px-3',
              '[&_svg]:size-3',
            )}
            disabled={shown.phase === 'retracting'}
            onClick={() => retract(shown.send.conversation)}
            size={null}
            title={
              shown.phase === 'sending'
                ? 'Cancel the send; your text comes back'
                : 'Take the message back as if never sent; your text comes back'
            }
            variant={null}
          >
            <Undo2 />
            Retract
          </Button>
          <Show when={shown.phase === 'sent'}>
            <span class="shrink-0 tabular-nums text-muted-foreground/70">{seconds()}s</span>
          </Show>
          <Show when={keys()}>
            {(chord) => (
              <span class="shrink-0 pointer-coarse:hidden">
                <Kbd class="font-mono text-[10.5px]">
                  {formatKeys(chord()).join(isMac ? '' : '+')}
                </Kbd>
              </span>
            )}
          </Show>
          <Show when={shown.phase !== 'retracting'}>
            <Countdown pending={shown} />
          </Show>
        </output>
      )}
    </Show>
  )
}
