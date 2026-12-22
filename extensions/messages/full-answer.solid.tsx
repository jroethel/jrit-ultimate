import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { ChevronRight } from '@lucide/solid'
import { Errored, Loading, Show } from 'solid-js'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { cn, useConversationSummary } from '@/sdk/solid'
import { Navigate, openMessage } from './card-parts.solid.tsx'
import { useEntryOf } from './message-images.solid.tsx'
import type { Message } from './refs.ts'

const row = 'flex min-h-8 items-center gap-1.5 px-3 py-1.5 text-[0.8125rem] text-muted-foreground'

export function FullAnswer(props: { message: Message; class: string; inline?: boolean }) {
  const from = () => (typeof props.message.from === 'number' ? props.message.from : undefined)
  const asker = useConversationSummary(from)
  const writing = () => {
    const { busy, inputAt } = asker() ?? {}
    const sameRunAsTheCard = inputAt !== undefined && inputAt <= props.message.at
    return busy && sameRunAsTheCard
  }
  return (
    <Show when={props.message.final === false && from()}>
      {(conversation) => (
        <Show
          when={props.message.full}
          fallback={
            <Show when={writing()}>
              <div class={cn(row, props.class)} data-full-answer="writing">
                <Shimmer>The full answer is being written…</Shimmer>
              </div>
            </Show>
          }
        >
          {(entry) => (
            <Show
              when={props.inline}
              fallback={
                <div class={cn(row, props.class)} data-full-answer={entry()}>
                  <Navigate
                    aria-label={`Read the full answer below question card ${props.message.id}`}
                    class="text-foreground/85"
                    onClick={() => openMessage(conversation(), { entry: entry() })}
                  >
                    Read the full answer below
                  </Navigate>
                </div>
              }
            >
              <Collapsible class={props.class} data-full-answer={entry()}>
                <CollapsibleTrigger
                  aria-label={`Read the full answer with question card ${props.message.id}`}
                  class="flex min-h-8 w-full items-center gap-1.5 px-3 py-1.5 text-left text-[0.8125rem] text-foreground/85 hover:text-foreground aria-expanded:[&>svg]:rotate-90 max-md:min-h-11"
                >
                  <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform" />
                  Read the full answer
                </CollapsibleTrigger>
                <CollapsibleContent class="max-h-[60vh] overflow-y-auto border-t border-border/60 px-3 py-3 text-[0.8125rem] leading-relaxed">
                  <AnswerText conversation={conversation()} entry={entry()} />
                </CollapsibleContent>
              </Collapsible>
            </Show>
          )}
        </Show>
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
