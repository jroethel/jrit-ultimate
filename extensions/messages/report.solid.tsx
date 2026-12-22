import type { EntryRecord } from '@earendil-works/pi-durable'
import { Send } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { Show, createMemo } from 'solid-js'
import { Card, ROOT, cn, useDocOf } from '@/sdk/solid'
import { Navigate, openMessage } from './card-parts.solid.tsx'
import { outgoingState, reportOf } from './data.web.ts'
import { MessagesDoc } from './refs.ts'
import { Address } from './ui.solid.tsx'

export function ReportText(props: { entry: EntryRecord; core: JSX.Element }) {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const sent = createMemo(() => reportOf(log()?.messages ?? [], props.entry))
  const card = createMemo(() => {
    const { conversationId, id } = props.entry
    return log()?.messages.findLast((m) => m.from === conversationId && m.full === id)
  })
  const core = () => (
    <Show fallback={props.core} when={card()}>
      {(asked) => (
        <div class="border-l-2 border-brand/40 pl-3" data-full-answer-to={asked().id}>
          <p class="mb-2 font-mono text-[0.6875rem] text-muted-foreground">
            Full answer to the questions above
          </p>
          {props.core}
          <Navigate
            aria-label={`Back to question card ${asked().id}`}
            class="mt-3 text-[0.8125rem] text-muted-foreground"
            onClick={() => openMessage(props.entry.conversationId, { entry: asked().asked! })}
          >
            Back to the questions
          </Navigate>
        </div>
      )}
    </Show>
  )
  return (
    <Show fallback={core()} when={sent()}>
      {(message) => {
        const state = () => outgoingState(message(), false, false)
        const target = () => {
          const to = message().to
          return typeof to === 'number' && message().entry !== undefined ? to : undefined
        }
        return (
          <Card data-message-report={message().id}>
            <header class="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[0.6875rem] text-muted-foreground">
              <Send class="size-3.5 text-brand" />
              <span>{message().report ? 'Report to' : 'Note to'}</span>
              <span class="flex min-w-0 text-foreground">
                <Address id={message().to} remote={message().remote} />
              </span>
              <Show when={state()}>
                {(value) => (
                  <span class={cn(value() === 'failed' && 'text-destructive')}>· {value()}</span>
                )}
              </Show>
              <Show when={target()}>
                {(destination) => (
                  <Navigate
                    aria-label={`Open #${destination()}'s report ${message().id}`}
                    class="ml-auto"
                    onClick={() => openMessage(destination(), { entry: message().entry! })}
                  >
                    Open
                  </Navigate>
                )}
              </Show>
            </header>
            <div
              class="min-w-0 px-3 py-3 [&_.code-block_pre]:break-words [&_.code-block_pre]:whitespace-pre-wrap"
              data-message-body
            >
              {core()}
            </div>
          </Card>
        )
      }}
    </Show>
  )
}
