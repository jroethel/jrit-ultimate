import { RotateCcw } from '@lucide/solid'
import { renderEntry } from '@/sdk/solid'
import { RestartedEntry } from './entries.shared.ts'

export const Restarted = renderEntry(RestartedEntry, (props) => (
  <div
    class="flex items-center gap-3 font-mono text-[0.6875rem] text-muted-foreground/80 before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70"
    data-watchdog-restarted
    title={`The attempt above on ${props.entry.data.from} had only read before its provider failed. It stays readable here; the model no longer sees it.`}
  >
    <span class="flex max-w-[80%] min-w-0 items-center gap-1.5">
      <RotateCcw class="size-3 shrink-0" />
      <span class="min-w-0 truncate">started over on {props.entry.data.to}</span>
    </span>
  </div>
))
