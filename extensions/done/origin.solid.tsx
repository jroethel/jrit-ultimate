import { ChevronDown, ExternalLink, User, WifiOff } from '@lucide/solid'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import {
  ROOT,
  api,
  cn,
  events,
  formatTime,
  keepLast,
  plural,
  showSurface,
  switchConversation,
  useAction,
  useConversationsById,
  useNow,
  useSystem,
  useUiState,
} from '@/sdk/solid'
import { KindIcon, useDone } from './chrome.solid.tsx'
import { FILTER, SELECTED, asFilter, dayWord } from './items.web.ts'
import type { Filter, Said, Selection } from './items.web.ts'
import { JritTag } from './jrit-tag.solid.tsx'
import { local, messageKey, siblingsOf, spans } from './origin.shared.ts'
import { WithProjects, link, meta, placeOf } from './place.solid.tsx'
import { MessageAction, ReadAction, SettingsAction } from './refs.ts'
import type { Item, Quote, Reply, Verbosity } from './refs.ts'

const none = {}
const useSettings = () => useAction(SettingsAction, none, { conversation: ROOT, onError: keepLast })
const useMessage = (of: () => { conversation: number; entry: number }) =>
  useAction(MessageAction, () => ({ conversation: of().conversation, entry: of().entry }), {
    conversation: ROOT,
    onError: keepLast,
  })

function openAt(conversation: Quote['conversation'], entry: number) {
  events.emit('messages:open', { conversation, entry })
  showSurface('agent')
  switchConversation(conversation)
}

const bubble =
  'block rounded-lg border border-border/70 bg-secondary/60 px-3 py-2 text-[0.8125rem] leading-5 break-words text-foreground'
const quiet = cn(meta, 'inline-flex h-auto items-center gap-1 font-normal hover:text-foreground')

export function VerbosityControl(props: { class?: string }) {
  const settings = useSettings()
  const set = async (lineage: Verbosity) => {
    await api.action(SettingsAction, { lineage })
    await settings.refetch()
  }
  return (
    <span class={cn('flex items-center gap-1.5', props.class)}>
      <JritTag />
      <SegmentedControl<Verbosity>
        aria-label="Lineage detail"
        bind={[() => settings.data()?.lineage ?? 'concise', (value) => void set(value)]}
        class="border-0 p-0"
      >
        <SegmentedControlItem class="h-4 px-1 text-[0.625rem]" value="concise">
          Concise
        </SegmentedControlItem>
        <SegmentedControlItem class="h-4 px-1 text-[0.625rem]" value="verbose">
          Verbose
        </SegmentedControlItem>
      </SegmentedControl>
    </span>
  )
}

function Head(props: { label: string; at?: number; count?: number; small?: boolean }) {
  const now = useNow(60_000)
  return (
    <div class={cn(meta, 'flex items-center gap-2', props.small ? 'h-5' : 'h-8')}>
      <span
        class={cn(
          'grid shrink-0 place-items-center border bg-muted',
          props.small ? 'size-4 rounded' : 'size-5 rounded-md',
          props.at === undefined && 'border-dashed bg-background',
        )}
      >
        <User aria-hidden="true" class={props.small ? 'size-2.5' : 'size-3'} />
      </span>
      <span class="text-foreground">{props.label}</span>
      <Show when={props.at}>
        {(at) => (
          <time
            class={cn('shrink-0 tabular-nums', props.small ? 'before:content-["·_"]' : 'ml-auto')}
            datetime={new Date(at()).toISOString()}
            title={new Date(at()).toLocaleString()}
          >
            {props.small && dayWord(at(), now()) === 'Today' ? '' : `${dayWord(at(), now())} `}
            {formatTime(at())}
          </time>
        )}
      </Show>
      <Show when={props.count}>
        {(count) => <span class="ml-auto opacity-70">{plural(count(), 'row')}</span>}
      </Show>
    </div>
  )
}

export function SaidHead(props: { said: Said; class?: string }) {
  return (
    <div class={props.class} data-done-said={props.said.key}>
      <Head
        at={props.said.key ? (props.said.at ?? props.said.items[0].at) : undefined}
        count={props.said.items.length}
        label={props.said.key ? 'you said' : 'origin not recorded'}
        small
      />
      <Show when={props.said.key}>
        <p class={cn(bubble, 'mt-1 px-2.5 py-1.5 text-[0.7813rem] leading-[1.125rem]')}>
          <span class="line-clamp-2">{props.said.excerpts.join(' … ')}</span>
        </p>
      </Show>
    </div>
  )
}

function Whole(props: { quote: Quote; excerpts: string[] }) {
  const message = useMessage(() => props.quote)
  return (
    <Show
      when={message.data()}
      fallback={
        <span class="text-muted-foreground">
          {message.error() ? 'This message can no longer be read.' : 'Reading…'}
        </span>
      }
    >
      {(data) => (
        <For each={spans(data().text, props.excerpts)} keyed={false}>
          {(part) => (
            <span class={part().quoted ? undefined : 'text-muted-foreground/80'}>
              {part().text}
            </span>
          )}
        </For>
      )}
    </Show>
  )
}

function Excerpts(props: { excerpts: string[] }) {
  return (
    <For each={props.excerpts} keyed={false}>
      {(excerpt) => <span class="line-clamp-3">{excerpt()}</span>}
    </For>
  )
}

function Elsewhere(props: { item: Item; quote: Quote }) {
  const system = useSystem()
  return (
    <WithProjects remote>
      {(projects) => {
        const place = () => placeOf(props.quote, projects(), system()?.machine.hostname)
        return (
          <div class={cn(meta, 'flex flex-wrap items-center gap-x-2 pt-1.5')}>
            <Show when={place().href} fallback={<span>in {props.quote.project}</span>}>
              {(href) => (
                <Button
                  aria-label={`Open your message in ${props.quote.project} (origin of Done #${props.item.id})`}
                  class={link}
                  render={(attrs) => (
                    <a
                      {...attrs}
                      href={href() + props.quote.conversation}
                      rel="noreferrer"
                      target="_blank"
                    >
                      open in {props.quote.project}
                      <ExternalLink class="ml-1 inline size-2.5 align-[-1px]" />
                    </a>
                  )}
                  size={null}
                  variant={null}
                />
              )}
            </Show>
            <Show when={place().state === 'offline'}>
              <span class="ml-auto inline-flex items-center gap-1 text-warning">
                <WifiOff aria-hidden="true" class="size-3" />
                {place().down === props.quote.project ? 'offline' : `${place().down} offline`}
              </span>
              <span class="basis-full pt-1 text-muted-foreground/85">
                Your words are kept with this row. The link returns when {place().down} is back.
              </span>
            </Show>
          </div>
        )
      }}
    </WithProjects>
  )
}

function Message(props: { item: Item; quotes: Quote[] }) {
  const quote = () => props.quotes[0]
  const excerpts = () => props.quotes.map((each) => each.excerpt)
  const [whole, setWhole] = createSignal(false)
  const byId = useConversationsById()
  const standing = () => {
    const summary = byId().get(quote().conversation)
    return summary?.label === 'agent' ? summary.title : undefined
  }
  const name = () => `#${quote().conversation}/${quote().entry}`
  return (
    <div class="not-first:mt-2" data-origin-quote={quote().entry}>
      <Head at={quote().at} label="you said" />
      <Show
        when={local(quote())}
        fallback={
          <>
            <p class={cn(bubble, 'flex flex-col gap-1.5')}>
              <Excerpts excerpts={excerpts()} />
            </p>
            <Elsewhere item={props.item} quote={quote()} />
          </>
        }
      >
        <div class="relative">
          <Button
            aria-label={`Open your message ${name()} (origin of Done #${props.item.id})`}
            class="group/said flex h-auto w-full flex-col items-stretch gap-1.5 text-left font-normal whitespace-normal"
            onClick={() => openAt(quote().conversation, quote().entry)}
            size={null}
            variant={null}
          >
            <span
              class={cn(
                bubble,
                'flex flex-col gap-1.5 transition-colors group-hover/said:bg-accent/60',
                whole() && 'block max-h-80 overflow-y-auto whitespace-pre-wrap',
              )}
            >
              <Show when={whole()} fallback={<Excerpts excerpts={excerpts()} />}>
                <Whole excerpts={excerpts()} quote={quote()} />
              </Show>
            </span>
            <span class="flex items-center gap-1 self-start font-mono text-[0.6563rem] leading-4 text-foreground underline decoration-muted-foreground/60 underline-offset-2 group-hover/said:decoration-foreground">
              open in {standing() ?? `#${quote().conversation}`}
              <ExternalLink aria-hidden="true" class="size-2.5" />
            </span>
          </Button>
          <Button
            aria-expanded={whole() ? 'true' : 'false'}
            aria-label={`Whole message ${name()}`}
            class={cn(quiet, 'absolute right-0 bottom-0')}
            onClick={() => setWhole(!whole())}
            size={null}
            variant={null}
          >
            {whole() ? 'excerpt only' : 'whole message'}
            <ChevronDown aria-hidden="true" class={cn('size-3', whole() && 'rotate-180')} />
          </Button>
        </div>
      </Show>
    </div>
  )
}

function ReplyRow(props: { reply: Reply }) {
  const message = useMessage(() => props.reply)
  return (
    <li class="flex min-w-0 gap-2">
      <time class="shrink-0 tabular-nums" datetime={new Date(props.reply.at).toISOString()}>
        {formatTime(props.reply.at)}
      </time>
      <Button
        aria-label={`Open your reply #${props.reply.conversation}/${props.reply.entry}`}
        class={cn(link, 'block min-w-0 truncate text-left leading-5')}
        onClick={() => openAt(props.reply.conversation, props.reply.entry)}
        size={null}
        variant={null}
      >
        {message.data()?.text.trim().split('\n')[0] || 'reply'}
      </Button>
    </li>
  )
}

function Replies(props: { item: Item; replies: Reply[] }) {
  const [open, setOpen] = createSignal(false)
  return (
    <div class="mt-2.5" data-origin-replies>
      <Button
        aria-expanded={open() ? 'true' : 'false'}
        aria-label={`Your later replies about Done #${props.item.id}`}
        class={quiet}
        onClick={() => setOpen(!open())}
        size={null}
        variant={null}
      >
        then you replied {plural(props.replies.length, 'time')}
        <ChevronDown aria-hidden="true" class={cn('size-3', open() && 'rotate-180')} />
      </Button>
      <Show when={open()}>
        <ol class={cn(meta, 'flex flex-col pt-0.5 leading-5')}>
          <For each={props.replies} keyed={false}>
            {(reply) => <ReplyRow reply={reply()} />}
          </For>
        </ol>
      </Show>
    </div>
  )
}

export function Origin(props: { item: Item; class?: string; tail?: boolean }) {
  const { items } = useDone()
  const settings = useSettings()
  const byId = useConversationsById()
  const [, setSelected] = useUiState<Selection>(SELECTED, null)
  const [filter, setFilter] = useUiState<Filter>(FILTER, 'all')
  const messages = createMemo(() => {
    const byMessage = new Map<string, Quote[]>()
    for (const quote of props.item.origin?.quotes ?? [])
      byMessage.set(messageKey(quote), [...(byMessage.get(messageKey(quote)) ?? []), quote])
    return [...byMessage.values()]
  })
  const siblings = createMemo(() => siblingsOf(props.item, items()))
  const replies = () =>
    settings.data()?.lineage === 'verbose' ? (props.item.origin?.replies ?? []) : []
  const branch = () =>
    props.item.conversation === undefined
      ? undefined
      : byId().get(props.item.conversation)?.branchOf
  const select = (item: Item) => {
    if (![item.kind, 'all'].includes(asFilter(filter()))) setFilter('all')
    setSelected({ id: item.id, open: true })
    if (!item.read) void api.action(ReadAction, { id: item.id })
  }
  return (
    <section aria-label="Where this came from" class={props.class} data-origin={props.item.id}>
      <For
        each={messages()}
        fallback={
          <>
            <Head label="your message" />
            <p class={cn(bubble, 'border-dashed bg-transparent text-muted-foreground')}>
              Not recorded for this row.
              <span class={cn(meta, 'mt-0.5 block')}>None is guessed.</span>
            </p>
            <Show when={branch()}>
              {(from) => (
                <p class={cn(meta, 'pt-1.5')}>
                  The earliest exact point known:{' '}
                  <Button
                    aria-label={`Open #${from().conversationId} where the branch of Done #${props.item.id} was started`}
                    class={link}
                    onClick={() => openAt(from().conversationId, from().at)}
                    size={null}
                    variant={null}
                  >
                    where the branch was started
                    <ExternalLink aria-hidden="true" class="ml-1 inline size-2.5 align-[-1px]" />
                  </Button>
                </p>
              )}
            </Show>
          </>
        }
        keyed={false}
      >
        {(quotes) => <Message item={props.item} quotes={quotes()} />}
      </For>
      <Show when={siblings().length > 0}>
        <p class={cn(meta, 'mt-2.5')}>same message also led to</p>
        <ul class="-mx-1 flex flex-col">
          <For each={siblings()} keyed={(sibling) => sibling.id}>
            {(sibling) => (
              <li>
                <Button
                  aria-label={`Read ${sibling().title} (Done #${sibling().id}, from the same message)`}
                  class="grid h-auto w-full grid-cols-[1.125rem_minmax(0,1fr)_auto] items-start rounded px-1 py-[0.1875rem] text-left font-normal whitespace-normal hover:bg-accent/60"
                  onClick={() => select(sibling())}
                  size={null}
                  variant={null}
                >
                  <KindIcon class="mt-[0.1875rem] text-muted-foreground" kind={sibling().kind} />
                  <span class="line-clamp-2 text-[0.7813rem] leading-[1.125rem] text-foreground/90">
                    {sibling().title}
                  </span>
                  <time class={cn(meta, 'pl-2 leading-[1.125rem] tabular-nums')}>
                    {formatTime(sibling().at)}
                  </time>
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={replies().length > 0}>
        <Replies item={props.item} replies={replies()} />
      </Show>
      <Show when={props.tail}>
        <div class="mt-1.5 ml-[0.5625rem] h-2.5 border-l border-muted-foreground/40" />
      </Show>
    </section>
  )
}
