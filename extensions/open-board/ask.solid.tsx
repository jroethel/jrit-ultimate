import type { ConversationId } from '@earendil-works/pi-durable'
import { MessageCircleQuestion, X } from '@lucide/solid'
import { Show, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Textarea } from '@/components/ui/input.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import {
  api,
  errorMessage,
  showSurface,
  switchConversation,
  useExtensionUiState,
  useSendHint,
  writerNow,
  writingAs,
} from '@/sdk/solid'

export type AskItem = {
  key: string
  conversation: ConversationId
  goal: number
  kind: 'criterion' | 'phase'
  n: number
  text: string
}

export function questionText(item: AskItem, question: string) {
  return `About goal ${item.goal}, ${item.kind} ${item.n}:\n> ${item.text.replaceAll('\n', '\n> ')}\n\n${question.trim()}`
}

export function useAsked() {
  return useExtensionUiState<Record<string, number>>('asked', {})
}

export function AskButton(props: { item: AskItem }) {
  const [open, setOpen] = createSignal(false)
  const [question, setQuestion] = createSignal('')
  const [error, setError] = createSignal<string>()
  const [, setAsked] = useAsked()
  const keys = useSendHint()
  const send = async () => {
    setError(undefined)
    const who = writerNow()
    const { key, conversation } = props.item
    const text = questionText(props.item, question())
    try {
      await writingAs(who, () => api.submit(text, 'followUp', conversation))
      writingAs(who, () => setAsked((all) => ({ ...all, [key]: Date.now() })))
      setQuestion('')
      setOpen(false)
    } catch (failed) {
      setError(errorMessage(failed))
    }
  }
  return (
    <Popover onOpenChange={setOpen} open={open()}>
      <PopoverTrigger
        aria-label={`Ask about ${props.item.kind} ${props.item.n} of goal ${props.item.goal}`}
        class="mt-px shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity group-focus-within/item:opacity-100 group-hover/item:opacity-100 hover:text-foreground focus-visible:opacity-100 data-open:opacity-100 pointer-coarse:opacity-60"
        title={`Ask #${props.item.conversation} about this ${props.item.kind}`}
      >
        <MessageCircleQuestion class="size-3" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        class="flex w-80 flex-col gap-2 p-2.5"
        data-open-ask={props.item.key}
        initialFocus="textarea"
        side="bottom"
      >
        <div class="flex min-w-0 items-center gap-1.5 font-mono text-[0.6875rem] text-muted-foreground">
          <span class="min-w-0 truncate">
            {props.item.kind} {props.item.n} · to #{props.item.conversation}
          </span>
          <Button
            aria-label="Close the question"
            class="ml-auto shrink-0"
            onClick={() => void setOpen(false)}
            size="icon"
            variant="ghost"
          >
            <X class="size-3.5" />
          </Button>
        </div>
        <p class="line-clamp-3 border-l-2 border-border pl-2 text-[0.75rem] leading-snug text-foreground/70">
          {props.item.text}
        </p>
        <Form class="flex flex-col gap-2">
          <Textarea
            aria-label={`Your question about ${props.item.kind} ${props.item.n}`}
            autoResize
            autofocus
            class="max-h-40 min-h-16"
            onValueChange={setQuestion}
            placeholder="Your question…"
            submits
            value={question()}
          />
          <Show when={error()}>
            <p class="font-mono text-[0.6875rem] text-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="flex items-center gap-2">
            <span class="font-mono text-[0.6875rem] text-muted-foreground">
              <Kbd>{keys.send()}</Kbd> send · <Kbd>esc</Kbd> close
            </span>
            <Button
              class="ml-auto"
              disabled={!question().trim()}
              onClick={send}
              size="xs"
              type="submit"
            >
              Send to #{props.item.conversation}
            </Button>
          </div>
        </Form>
      </PopoverContent>
    </Popover>
  )
}

export function AskedLink(props: { item: AskItem }) {
  const [asked] = useAsked()
  return (
    <Show when={asked()[props.item.key]}>
      <Button
        aria-label={`Open the answer to your question on ${props.item.kind} ${props.item.n} in #${props.item.conversation}`}
        class="ml-4.5 h-auto self-start px-0 py-0 font-mono text-[0.625rem] font-normal text-brand hover:underline"
        onClick={() => {
          showSurface('agent')
          switchConversation(props.item.conversation)
        }}
        size={null}
        variant={null}
      >
        question sent · answer in #{props.item.conversation}
      </Button>
    </Show>
  )
}
