import type { JSX } from '@solidjs/web'
import { Show, createMemo } from 'solid-js'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import {
  ComposerRedirect,
  api,
  useConversation,
  useExtensionUiState,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import type { ComposerTarget } from '@/sdk/solid'

type Mode = 'queue' | 'steer'

export function Steer(props: { children: JSX.Element }) {
  const conversation = useConversation()
  const [mode, setMode] = useExtensionUiState<Mode>('send', 'queue')
  const target = createMemo((): ComposerTarget | undefined => {
    const id = conversation().id
    if (!conversation().busy || id === undefined) return undefined
    return {
      placeholder:
        mode() === 'steer'
          ? 'Steer the agent now: it reads this before its next step…'
          : 'Queue a message: it goes to the agent when this run ends…',
      name: mode() === 'steer' ? 'steering the agent' : 'the queue',
      images: true,
      send: (text, images) => {
        const who = writerNow()
        return writingAs(who, () =>
          api.submit(text, mode() === 'steer' ? 'steer' : 'followUp', id, [...images]),
        )
      },
    }
  })
  return (
    <div class="relative flex min-h-0 flex-1 flex-col">
      <Show when={conversation().busy}>
        <div class="flex shrink-0 items-center gap-2 px-3 pt-2 font-mono text-[0.6875rem] text-muted-foreground">
          <span class="size-1.5 animate-pulse-dot rounded-full bg-brand" />
          working · your message
          <SegmentedControl
            aria-label="While the agent works"
            bind={[mode, setMode]}
            class="ml-auto"
          >
            <SegmentedControlItem
              title="Wait for the current run to finish, then send"
              value="queue"
            >
              queues
            </SegmentedControlItem>
            <SegmentedControlItem
              title="Send now: the agent reads it before its next step"
              value="steer"
            >
              steers
            </SegmentedControlItem>
          </SegmentedControl>
        </div>
      </Show>
      <ComposerRedirect value={target}>{props.children}</ComposerRedirect>
    </div>
  )
}
