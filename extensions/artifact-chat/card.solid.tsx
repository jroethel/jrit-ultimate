import type { UserMessage } from '@earendil-works/pi-ai'
import { ExternalLink, FileText } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import { Message, MessageContent } from '@/components/ai/message.solid.tsx'
import { ToolImage } from '@/components/ai/tool.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  MessageActions,
  ROOT,
  UserText,
  cn,
  formatAgo,
  keepLast,
  useAction,
  useEnabled,
  useNow,
} from '@/sdk/solid'
import type { SolidEntryProps } from '@/sdk/solid'
import { ListAction } from '../artifacts/refs.ts'
import { useOpenArtifact } from '../done/ui.solid.tsx'
import { HereAction } from '../projects/refs.ts'
import { takeReference } from './reference.shared.ts'
import type { Reference } from './reference.shared.ts'

const textOf = (content: UserMessage['content']) =>
  typeof content === 'string'
    ? content
    : content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')

export function PageMessage(props: SolidEntryProps) {
  const message = () => {
    const first = props.entry.model?.[0]
    return first?.role === 'user' ? first : undefined
  }
  const found = createMemo(() => {
    const sent = message()
    return sent && takeReference(textOf(sent.content))
  })
  const images = () => {
    const content = message()?.content
    return Array.isArray(content) ? content.filter((part) => part.type === 'image') : []
  }
  return (
    <Show when={found()} fallback={props.core}>
      {(sent) => (
        <Message class="group/message mt-3 first:mt-0" from="user">
          <MessageContent>
            <Show when={sent().words}>{(words) => <UserText text={words()} />}</Show>
            <Show when={images().length}>
              <div class="flex flex-wrap gap-2">
                <For each={images()}>
                  {(image, index) => (
                    <ToolImage alt={`Attached image ${index() + 1}`} image={image} />
                  )}
                </For>
              </div>
            </Show>
            <PageCard reference={sent().reference} />
          </MessageContent>
          <MessageActions
            class="-mt-1 justify-end"
            entry={props.entry}
            text={sent().words}
            timestamp={message()!.timestamp}
          />
        </Message>
      )}
    </Show>
  )
}

function PageCard(props: { reference: Reference }) {
  const projects = useEnabled('projects')
  return (
    <Show when={projects()} fallback={<Card reference={props.reference} />}>
      <CardHere reference={props.reference} />
    </Show>
  )
}

function CardHere(props: { reference: Reference }) {
  const here = useAction(HereAction, null, { conversation: ROOT, onError: keepLast })
  return (
    <Show
      when={here.data()?.machine === props.reference.machine}
      fallback={<Card reference={props.reference} />}
    >
      <OwnCard reference={props.reference} />
    </Show>
  )
}

function OwnCard(props: { reference: Reference }) {
  const open = useOpenArtifact()
  const list = useAction(ListAction, null, { conversation: ROOT, onError: keepLast })
  const now = useNow(60_000)
  const page = () =>
    list
      .data()
      ?.pages.find(
        (item) =>
          item.path === props.reference.path ||
          Object.values(item.addresses).includes(props.reference.path),
      )
  const note = () => {
    if (!list.data()) return undefined
    const found = page()
    if (!found) {
      const gone = list.data()!.trash.find((item) => item.path === props.reference.path)?.gone
      return gone
        ? `${gone.why} ${formatAgo(gone.at, now(), { ago: true })}, still in the trash`
        : 'no longer published'
    }
    if (found.unavailable) return 'not on this machine now'
    if (props.reference.updated !== undefined && (found.updated ?? 0) > props.reference.updated)
      return `updated since, ${formatAgo(found.updated!, now(), { ago: true })}`
    return undefined
  }
  return (
    <Card
      gone={!!list.data() && !page()}
      note={note()}
      onOpen={() => open(page()?.path ?? props.reference.path)}
      reference={props.reference}
    />
  )
}

function Card(props: { reference: Reference; note?: string; gone?: boolean; onOpen?: () => void }) {
  return (
    <div
      class="flex min-w-0 items-center gap-2.5 rounded-md border border-border/70 bg-background/50 py-1.5 pr-1.5 pl-3"
      data-artifact-reference={props.reference.path}
    >
      <FileText aria-hidden="true" class="size-4 shrink-0 text-brand" />
      <span class="min-w-0 flex-1">
        <Show
          when={props.onOpen && !props.gone}
          fallback={
            <span
              class={cn(
                'block truncate text-[0.8125rem] leading-5',
                props.gone && 'text-muted-foreground',
              )}
            >
              {props.reference.title}
            </span>
          }
        >
          <Button
            aria-label={`Show ${props.reference.title} on the Artifacts tab`}
            class="block h-auto max-w-full truncate text-left text-[0.8125rem] leading-5 font-normal text-link"
            onClick={() => props.onOpen?.()}
            size={null}
            title="Show it on the Artifacts tab"
            variant={null}
          >
            {props.reference.title}
          </Button>
        </Show>
        <span class="block font-mono text-[0.6563rem] leading-4 break-words text-muted-foreground">
          {props.reference.from ? `sent from ${props.reference.from} · ` : ''}published page
          {props.reference.project ? ` · ${props.reference.project}` : ''}
          {props.onOpen ? '' : ` · on ${props.reference.machine}`}
          <Show when={props.note}>
            <span class="text-warning"> · {props.note}</span>
          </Show>
          {props.reference.keepOut ? ' · told to keep it out of the repo' : ''}
        </span>
      </span>
      <Show when={!props.gone && props.reference.link}>
        {(href) => (
          <Button
            aria-label={`Open page: ${props.reference.title}`}
            render={(attrs) => (
              <a {...attrs} href={href()} rel="noreferrer" target="_blank">
                <ExternalLink class="size-3.5" />
              </a>
            )}
            size="icon"
            title="Open the page in a new tab"
            variant="ghost"
          />
        )}
      </Show>
    </div>
  )
}
