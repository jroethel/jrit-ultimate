import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { ArrowDown, ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { Errored, Loading, Show, untrack } from 'solid-js'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { cn, events, plural, useConversationSummary } from '@/sdk/solid'
import { openMessage } from './card-parts.solid.tsx'
import { answerBeingWritten } from './data.web.ts'
import { useEntryOf } from './message-images.solid.tsx'
import type { Message } from './refs.ts'

const row = 'flex min-h-8 items-center gap-1.5 text-[0.8125rem] text-muted-foreground'

function useBeingWritten(message: () => Message | undefined) {
  const from = () => {
    const asker = message()?.from
    return typeof asker === 'number' ? asker : undefined
  }
  const asker = useConversationSummary(from)
  return () => !!message() && answerBeingWritten(message()!, asker())
}

export function QuestionPlace(props: { message?: Message; children: JSX.Element }) {
  const writing = useBeingWritten(() => props.message)
  const count = () => plural(props.message?.questions?.length ?? 1, 'question')
  return (
    <Show
      when={props.message?.full}
      fallback={
        <Show when={writing()} fallback={props.children}>
          <div class={row} data-full-answer="writing">
            <Shimmer>{`Writing the answer, then ${count()}…`}</Shimmer>
            <Button
              aria-label={`Answer question card ${props.message!.id} in the Inbox now`}
              class="h-auto p-0 text-[length:inherit] font-normal underline underline-offset-2 hover:text-foreground max-md:min-h-11"
              onClick={() => events.emit('inbox:open', { message: props.message!.id })}
              size={null}
              variant={null}
            >
              Answer now in the Inbox
            </Button>
          </div>
        </Show>
      }
    >
      {(entry) => (
        <div class={row} data-full-answer={entry()}>
          <Button
            aria-label={`Go to question card ${props.message!.id} below the answer`}
            class="h-auto gap-1.5 p-0 text-[length:inherit] font-normal hover:text-foreground max-md:min-h-11"
            onClick={() =>
              openMessage(props.message!.from as ConversationId, {
                entry: entry(),
                call: props.message!.call,
              })
            }
            size={null}
            variant={null}
          >
            <ArrowDown class="size-3.5" />
            {count()} below the answer
          </Button>
        </div>
      )}
    </Show>
  )
}

export function FullAnswer(props: { message: Message; class: string }) {
  return (
    <Show when={props.message.id} keyed>
      {(_id) => <AnswerFold {...props} />}
    </Show>
  )
}

function AnswerFold(props: { message: Message; class: string }) {
  const writing = useBeingWritten(() => props.message)
  const readyWhenOpened = untrack(() => props.message.full !== undefined)
  return (
    <Show
      when={props.message.full}
      fallback={
        <Show when={writing()}>
          <div class={cn(row, 'px-3 py-1.5', props.class)} data-full-answer="writing">
            <Shimmer>The full answer is being written…</Shimmer>
          </div>
        </Show>
      }
    >
      {(entry) => (
        <Collapsible class={props.class} data-full-answer={entry()} defaultOpen={readyWhenOpened}>
          <CollapsibleTrigger
            aria-label={`Full answer with question card ${props.message.id}`}
            class="flex min-h-8 w-full items-center gap-1.5 px-3 py-1.5 text-left text-[0.8125rem] text-foreground/85 hover:text-foreground aria-expanded:[&>svg]:rotate-90 max-md:min-h-11"
          >
            <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform" />
            Full answer
          </CollapsibleTrigger>
          <CollapsibleContent class="border-t border-border/60 px-3 py-3 text-[0.8125rem] leading-relaxed">
            <AnswerText conversation={props.message.from as ConversationId} entry={entry()} />
          </CollapsibleContent>
        </Collapsible>
      )}
    </Show>
  )
}

function AnswerText(props: { conversation: ConversationId; entry: EntryId }) {
  const entry = useEntryOf(props)
  const text = () => {
    const answer = entry()?.model?.[0]
    return answer?.role === 'assistant'
      ? answer.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n')
      : ''
  }
  return (
    <Errored
      fallback={<p class="text-error">Could not load the full answer; open it in the branch.</p>}
    >
      <Loading
        fallback={<Shimmer>Loading the full answer…</Shimmer>}
        on={[props.conversation, props.entry]}
      >
        <Markdown text={text()} />
      </Loading>
    </Errored>
  )
}
