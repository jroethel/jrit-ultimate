import type { EntryRecord } from '@earendil-works/pi-durable'
import { ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { For, Show, createMemo } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { ROOT, useCompact, useConversationId, useDocOf } from '@/sdk/solid'
import { Bubble } from './bubble.solid.tsx'
import { answeredMessages, reportOf, sentBy } from './data.web.ts'
import { MessagesDoc } from './refs.ts'
import { Address } from './ui.solid.tsx'

export const HiddenEntry = () => null

type AnswerProps = { entry: EntryRecord; core: JSX.Element; blocks?: readonly number[] }
const triggerClass =
  'flex items-center gap-1.5 font-mono text-[0.6875rem] text-muted-foreground/70 hover:text-muted-foreground'

export function CompactAnswer(props: AnswerProps) {
  const compact = useCompact()
  const tools = createMemo(() => {
    const item = props.entry.model?.[0]
    if (!compact() || item?.role !== 'assistant' || item.stopReason === 'stop') return []
    const { content } = item
    return (props.blocks ?? content.map((_, index) => index)).flatMap((index) => {
      const block = content[index]
      return block?.type === 'toolCall' ? [block] : []
    })
  })
  const endsTheEntry = () => {
    const item = props.entry.model?.[0]
    return (
      !props.blocks ||
      (item?.role === 'assistant' && props.blocks.includes(item.content.length - 1))
    )
  }
  return (
    <Show
      fallback={
        <>
          {props.core}
          <Show when={endsTheEntry()}>
            <QuestionsUnder entry={props.entry} />
          </Show>
        </>
      }
      when={tools().some((tool) => tool.name === 'codemode')}
    >
      <ScriptMessages core={props.core} entry={props.entry} shown={tools()} />
    </Show>
  )
}

function QuestionsUnder(props: { entry: EntryRecord }) {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const asked = createMemo(() => {
    const { conversationId, id } = props.entry
    return (log()?.messages ?? []).filter((m) => m.from === conversationId && m.full === id)
  })
  return (
    <For each={asked()} keyed={(message) => message.id}>
      {(message) => (
        <div class="-mt-2" data-tool-call-id={message().call}>
          <Bubble
            entry={props.entry}
            from={props.entry.conversationId}
            message={message()}
            running={false}
            text={message().text}
          />
        </div>
      )}
    </For>
  )
}

function ScriptMessages(props: {
  entry: EntryRecord
  core: JSX.Element
  shown: readonly { id: string; name: string }[]
}) {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const sent = createMemo(() =>
    props.shown.flatMap((block) =>
      block.name === 'codemode' ? sentBy(log()?.messages ?? [], block.id) : [],
    ),
  )
  return (
    <Show fallback={props.core} when={sent().length}>
      <div class="flex min-w-0 flex-col gap-3">
        <Show fallback={props.core} when={props.shown.every((block) => block.name === 'codemode')}>
          <Collapsible class="group/script">
            <CollapsibleTrigger
              aria-label={`Show codemode script from entry ${props.entry.id}`}
              class={triggerClass}
            >
              sent with codemode
              <ChevronRight class="size-3 transition-transform group-data-open/script:rotate-90" />
            </CollapsibleTrigger>
            <CollapsibleContent class="mt-3">{props.core}</CollapsibleContent>
          </Collapsible>
        </Show>
        <For each={sent()} keyed={(item) => item.id}>
          {(message) => (
            <Bubble
              entry={props.entry}
              from={props.entry.conversationId}
              message={message()}
              running={false}
              text={message().text}
            />
          )}
        </For>
      </div>
    </Show>
  )
}

export function MessageAnswerLabel(props: { entry: EntryRecord }) {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const conversation = useConversationId()
  const answers = createMemo(() => {
    const id = conversation()
    if (id === undefined) return []
    const messages = log()?.messages ?? []
    const report = reportOf(messages, props.entry)
    return answeredMessages(messages, id, props.entry.id).filter(
      (message) => message.reply || message.from !== report?.to,
    )
  })
  return (
    <For each={answers()} keyed={(message) => message.id}>
      {(message) => (
        <span class="inline-flex max-w-full min-w-0 flex-wrap items-center gap-1 text-muted-foreground">
          {message().reply ? '↩ sent to' : 'not sent · one-way from'}{' '}
          <Address id={message().from} remote={message().remote} />
        </span>
      )}
    </For>
  )
}
