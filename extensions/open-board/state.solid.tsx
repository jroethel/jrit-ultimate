import { Show } from 'solid-js'
import { cn } from '@/sdk/solid'
import type { State } from './groups.web.ts'

export function StateLine(props: { state?: State }) {
  return (
    <Show when={props.state}>
      {(state) => (
        <span
          class={cn(
            'inline-flex max-w-full min-w-0 items-center self-start rounded px-1.5 font-mono text-[0.6563rem] leading-4',
            state().guess
              ? 'border border-dashed border-muted-foreground/50 text-muted-foreground italic'
              : 'border border-border/70 text-foreground/80',
          )}
          data-open-state={state().guess ? 'guess' : 'exact'}
          title={state().guess ? `Guess: ${state().guess}` : 'Recorded by the app'}
        >
          <span class="truncate">
            {state().guess ? '~ ' : ''}
            {state().text}
          </span>
        </span>
      )}
    </Show>
  )
}
