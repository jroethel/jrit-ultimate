import { ChevronDown, Library, Play, Trash2, X } from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { For, Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input, Textarea } from '@/components/ui/input.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import {
  Conversation,
  Dock,
  Header,
  ROOT,
  StatusLine,
  api,
  cn,
  errorMessage,
  keepLast,
  showSurface,
  useAction,
  useConversation,
  useConversationId,
  useDocOf,
  useExtensionUiState,
  useSendHint,
  useStore,
  useViewport,
  writingAs,
} from '@/sdk/solid'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { ListAction } from '../artifacts/refs.ts'
import type { ArtifactPage } from '../artifacts/refs.ts'
import { kinds } from './kinds.solid.tsx'
import { where } from './pins.shared.ts'
import { CanvasDoc, DraftAction, EditAction, PageAction, SendAction } from './refs.ts'
import { PIN_TYPES } from './types.shared.ts'
import type { Anchor, Box, FromFrame, Pin, PinType, ToFrame } from './refs.ts'
import { focusPin, focusedPin, useAnswer, useCanvasPage } from './state.solid.tsx'
import { Steer } from './steer.solid.tsx'

const meta = 'font-mono text-[0.6875rem] text-muted-foreground'
const fileOf = (page: ArtifactPage) => `${page.path}${page.pages[0] ?? ''}`
const frameWindow = () =>
  document.querySelector<HTMLIFrameElement>('iframe[data-canvas-frame]')?.contentWindow
const post = (message: ToFrame) =>
  frameWindow()?.postMessage(JSON.parse(JSON.stringify(message)) as ToFrame, '*')

type Popup =
  | { mode: 'new'; anchor: Anchor; box: Box }
  | { mode: 'selection'; anchor: Anchor; box: Box }
  | { mode: 'pin'; n: number; box: Box }

function PagePicker(props: { path: string | null; onPick: (path: string) => void }) {
  const list = useAction(ListAction, null, { conversation: ROOT })
  const pages = () => (list.data()?.pages ?? []).filter((page) => !page.unavailable)
  const title = () =>
    pages().find((page) => props.path?.startsWith(page.path))?.title ?? 'Pick a page'
  return (
    <DropdownMenu onAction={(value) => props.onPick(value)}>
      <DropdownMenuTrigger
        aria-label="Pick the page on the canvas"
        class="flex h-7 max-w-[28rem] min-w-0 items-center gap-1.5 rounded-md px-2 text-[0.8125rem] font-medium hover:bg-accent"
      >
        <Library class="size-4 shrink-0 text-muted-foreground" />
        <span class="min-w-0 truncate">{title()}</span>
        <ChevronDown class="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" class="max-h-[60vh] w-80 overflow-y-auto">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Published pages</DropdownMenuLabel>
          <For each={pages()} keyed={(page) => page.path}>
            {(page) => (
              <DropdownMenuItem value={fileOf(page())}>
                <span class="min-w-0 truncate">{page().title}</span>
              </DropdownMenuItem>
            )}
          </For>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function TypeChoice(props: { value: PinType; onChange: (type: PinType) => void }) {
  return (
    <SegmentedControl
      aria-label="What this pin asks for"
      bind={[() => props.value, (value) => props.onChange(value)]}
      class="w-full"
    >
      <For each={PIN_TYPES}>
        {(type) => (
          <SegmentedControlItem
            class="flex-1 justify-center gap-1 px-1 font-sans text-[0.75rem] whitespace-nowrap"
            title={kinds[type].hint}
            value={type}
          >
            <Dynamic class="size-3.5" component={kinds[type].icon} />
            {kinds[type].label}
          </SegmentedControlItem>
        )}
      </For>
    </SegmentedControl>
  )
}

function PinPopup(props: {
  path: string
  popup: Popup
  pin?: Pin
  box: Box
  frame: DOMRect
  onClose: () => void
}) {
  const fresh = () => props.popup.mode !== 'pin'
  const keys = useSendHint()
  const [type, setType] = createSignal<PinType>(() => props.pin?.type ?? 'question')
  const [note, setNote] = createSignal(() => props.pin?.note ?? '')
  const [error, setError] = createSignal<string>()
  const queued = () => !props.pin || (props.pin.by === 'you' && !props.pin.sent)
  const spot = () =>
    props.popup.mode === 'pin' ? props.pin?.anchor : (props.popup as { anchor: Anchor }).anchor
  const anchor = () => ({
    getBoundingClientRect: () =>
      new DOMRect(
        props.frame.left + props.box.left,
        props.frame.top + props.box.top,
        props.box.width,
        props.box.height,
      ),
  })
  const save = async () => {
    setError(undefined)
    try {
      if (props.popup.mode === 'pin')
        await api.action(EditAction, {
          path: props.path,
          n: props.popup.n,
          note: note(),
          type: type(),
        })
      else {
        const { n } = await api.action(DraftAction, {
          path: props.path,
          anchor: (props.popup as { anchor: Anchor }).anchor,
          type: type(),
          note: note(),
        })
        focusPin(n)
      }
      props.onClose()
    } catch (failed) {
      setError(errorMessage(failed))
    }
  }
  return (
    <Popover onOpenChange={(open) => !open && props.onClose()} open>
      <PopoverContent
        align="start"
        anchor={anchor()}
        class="flex w-[24rem] flex-col gap-2 p-2.5"
        data-canvas-popup={props.popup.mode}
        initialFocus={queued() ? 'textarea' : undefined}
        sideOffset={10}
      >
        <div class="flex min-w-0 items-center gap-1.5">
          <Show when={props.pin}>
            {(pin) => (
              <span
                class={cn(
                  'shrink-0 rounded-full px-1.5 text-[0.6875rem] leading-4 font-semibold text-white',
                  pin().by === 'agent' ? 'bg-teal-500' : 'bg-violet-500',
                )}
              >
                {pin().n}
              </span>
            )}
          </Show>
          <span class={cn(meta, 'min-w-0 truncate')}>{spot() ? where(spot()!) : ''}</span>
          <Show when={props.pin && !queued()}>
            <span class={cn(meta, 'shrink-0')}>
              {props.pin!.by === 'agent' ? '· from the agent' : '· sent'}
            </span>
          </Show>
          <Button
            aria-label="Close the note"
            class="ml-auto shrink-0"
            onClick={() => props.onClose()}
            size="icon"
            variant="ghost"
          >
            <X class="size-3.5" />
          </Button>
        </div>
        <Show
          when={queued()}
          fallback={
            <div class="flex max-h-[24rem] flex-col gap-2 overflow-y-auto">
              <p class="px-0.5 text-[0.8125rem] leading-relaxed whitespace-pre-wrap">
                {props.pin?.note}
              </p>
              <Show when={props.pin?.by === 'you'}>
                <Answer n={props.pin!.n} />
              </Show>
            </div>
          }
        >
          <Form class="flex flex-col gap-2">
            <TypeChoice
              onChange={(next) => {
                setType(next)
                document.querySelector<HTMLTextAreaElement>('[data-canvas-popup] textarea')?.focus()
              }}
              value={type()}
            />
            <Textarea
              aria-label="Note on this spot"
              autoResize
              autofocus
              class="max-h-40 min-h-16 text-[0.8125rem]"
              onValueChange={setNote}
              placeholder={kinds[type()].hint + '…'}
              submits
              value={note()}
            />
            <Show when={error()}>
              <p class="font-mono text-[0.6875rem] text-error" role="alert">
                {error()}
              </p>
            </Show>
            <div class="flex items-center gap-2">
              <Show when={!fresh()}>
                <Button
                  aria-label={`Remove pin ${props.pin?.n}`}
                  class="text-muted-foreground hover:text-error"
                  onClick={() =>
                    api
                      .action(EditAction, { path: props.path, n: props.pin!.n, remove: true })
                      .then(() => props.onClose())
                  }
                  size="xs"
                  variant="ghost"
                >
                  <Trash2 class="size-3" />
                  Remove
                </Button>
              </Show>
              <span class={cn(meta, 'ml-auto')}>
                <Kbd>{keys.send()}</Kbd> {fresh() ? 'add to queue' : 'save'}
              </span>
              <Button disabled={!note().trim()} onClick={save} size="xs" type="submit">
                {fresh() ? 'Queue' : 'Save'}
              </Button>
            </div>
          </Form>
        </Show>
      </PopoverContent>
    </Popover>
  )
}

function Answer(props: { n: number }) {
  const answer = useAnswer(() => props.n)
  return (
    <div class="border-t border-border/70 pt-2" data-canvas-answer={props.n}>
      <p class={cn(meta, 'pb-1')}>Answer</p>
      <Show
        when={answer()}
        fallback={
          <p class="text-[0.8125rem] text-muted-foreground">
            No answer cites this pin yet. It shows here once the agent writes `pin {props.n}`.
          </p>
        }
      >
        {(text) => <Markdown class="text-[0.8125rem]" text={text()} />}
      </Show>
    </div>
  )
}

function Frame(props: { path: string; pins: Pin[]; onMessage: (message: FromFrame) => void }) {
  const theme = useStore((state) => state.ui.theme)
  const page = useAction(PageAction, () => ({ path: props.path, scheme: theme() }), {
    onError: keepLast,
  })
  const [loaded, setLoaded] = createSignal(0)
  onSettled(() => {
    const deliver = props.onMessage
    const listen = (event: MessageEvent<FromFrame>) => {
      if (event.source !== frameWindow() || !event.data || typeof event.data !== 'object') return
      const data = event.data
      writingAs('person', () => deliver(data))
    }
    addEventListener('message', listen)
    return () => removeEventListener('message', listen)
  })
  createEffect(
    () => ({
      loaded: loaded(),
      pins: props.pins.map((pin) => ({
        n: pin.n,
        by: pin.by,
        type: pin.type,
        anchor: { ...pin.anchor },
        queued: pin.by === 'you' && !pin.sent,
      })),
    }),
    (state) => {
      if (state.loaded) post({ canvas: 'pins', pins: state.pins })
    },
  )
  createEffect(
    () => ({ loaded: loaded(), focus: focusedPin() }),
    ({ loaded: ready, focus }) => {
      if (ready) post({ canvas: 'focus', n: focus?.n ?? null, scroll: !!focus })
    },
  )
  return (
    <Show
      when={page.data()}
      fallback={
        <p class={cn(meta, 'm-auto px-6 text-center')}>
          {page.error() ? errorMessage(page.error()) : 'Loading the page…'}
        </p>
      }
    >
      {(data) => (
        <iframe
          class="min-h-0 w-full flex-1 border-0"
          data-canvas-frame={props.path}
          onLoad={() => setLoaded((count) => count + 1)}
          sandbox="allow-scripts"
          srcdoc={data().html}
          style={{ 'color-scheme': theme() }}
          title={data().title}
        />
      )}
    </Show>
  )
}

function QueueRow(props: { pin: Pin; page?: string; onOpen: () => void }) {
  return (
    <li>
      <Button
        aria-label={`Open pin ${props.pin.n}: ${props.pin.note}`}
        class="flex h-auto w-full items-start gap-2 rounded-md px-2 py-1.5 text-left font-normal hover:bg-accent/60"
        onClick={() => props.onOpen()}
        size={null}
        variant={null}
      >
        <span
          class={cn(
            'mt-0.5 shrink-0 rounded-full px-1.5 text-[0.6875rem] leading-4 font-semibold text-white',
            props.pin.by === 'agent' ? 'bg-teal-500' : 'bg-violet-500',
          )}
        >
          {props.pin.n}
        </span>
        <Dynamic
          class="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
          component={kinds[props.pin.type ?? 'question'].icon}
        />
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="line-clamp-2 text-[0.8125rem] leading-snug">{props.pin.note}</span>
          <Show when={props.page}>
            <span class={cn(meta, 'truncate')}>
              {props.page}
              {props.pin.by === 'agent' ? ' · agent' : props.pin.sent ? ' · sent' : ' · queued'}
            </span>
          </Show>
        </span>
      </Button>
    </li>
  )
}

function AllPins(props: { onOpen: (path: string, pin: Pin) => void }) {
  const doc = useDocOf(() => ROOT, CanvasDoc)
  const list = useAction(ListAction, null, { conversation: ROOT })
  const [query, setQuery] = createSignal('')
  const titleOf = (path: string) =>
    list.data()?.pages.find((page) => path.startsWith(page.path))?.title ?? path
  const rows = createMemo(() => {
    const words = query().toLowerCase().split(/\s+/).filter(Boolean)
    return Object.entries(doc()?.pages ?? {})
      .flatMap(([path, page]) => page.pins.map((pin) => ({ path, pin })))
      .filter(({ path, pin }) => {
        const text = [
          pin.note,
          pin.type,
          pin.anchor.quote,
          pin.anchor.label,
          titleOf(path),
          `pin ${pin.n}`,
        ]
          .join(' ')
          .toLowerCase()
        return words.every((word) => text.includes(word))
      })
      .toSorted((a, b) => b.pin.n - a.pin.n)
  })
  return (
    <>
      <div class="px-2 pb-1.5">
        <Input
          aria-label="Search pins"
          onValueChange={setQuery}
          placeholder="search notes, quotes, pages"
          value={query()}
        />
      </div>
      <Show when={rows().length} fallback={<p class={cn(meta, 'px-3 pb-3')}>No pins match.</p>}>
        <ol class="min-h-0 overflow-y-auto px-1.5 pb-2">
          <For each={rows()} keyed={(row) => row.pin.n}>
            {(row) => (
              <QueueRow
                onOpen={() => props.onOpen(row().path, row().pin)}
                page={titleOf(row().path)}
                pin={row().pin}
              />
            )}
          </For>
        </ol>
      </Show>
    </>
  )
}

function Queue(props: {
  path: string
  pins: Pin[]
  onOpen: (pin: Pin) => void
  onOpenAny: (path: string, pin: Pin) => void
}) {
  const conversation = useConversationId()
  const [view, setView] = useExtensionUiState<'queue' | 'all'>('dockView', 'queue')
  const queued = () => props.pins.filter((pin) => pin.by === 'you' && !pin.sent)
  const [error, setError] = createSignal<string>()
  const process = async () => {
    setError(undefined)
    const id = conversation()
    if (id === undefined) {
      setError('No conversation is shown to process the pins in.')
      return
    }
    try {
      await api.action(SendAction, { path: props.path, conversation: id })
    } catch (failed) {
      setError(errorMessage(failed))
    }
  }
  return (
    <section class="flex max-h-[45%] shrink-0 flex-col border-b border-border/70">
      <div class="flex h-9 shrink-0 items-center gap-2 pr-1.5 pl-2">
        <SegmentedControl aria-label="Pins shown" bind={[view, setView]}>
          <SegmentedControlItem class="font-sans text-[0.75rem]" value="queue">
            Queue {queued().length || ''}
          </SegmentedControlItem>
          <SegmentedControlItem class="font-sans text-[0.75rem]" value="all">
            All pins
          </SegmentedControlItem>
        </SegmentedControl>
        <Button
          class="ml-auto"
          disabled={!queued().length}
          onClick={process}
          size="xs"
          title="Send the queued pins to the agent, which groups them and works through one group at a time"
        >
          <Play class="size-3" />
          Process {queued().length || ''}
        </Button>
      </div>
      <Show when={error()}>
        <p class="px-3 pb-2 font-mono text-[0.6875rem] text-error" role="alert">
          {error()}
        </p>
      </Show>
      <Show when={view() === 'all'}>
        <AllPins onOpen={props.onOpenAny} />
      </Show>
      <Show
        when={view() === 'queue' && queued().length}
        fallback={
          <Show when={view() === 'queue'}>
            <p class="px-3 pb-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
              <Kbd>⌥</Kbd> click or right-click anything on the page to pin it, or select text. Pins
              wait here until you process them.
            </p>
          </Show>
        }
      >
        <ol class="min-h-0 overflow-y-auto px-1.5 pb-2">
          <For each={queued()} keyed={(pin) => pin.n}>
            {(pin) => <QueueRow onOpen={() => props.onOpen(pin())} pin={pin()} />}
          </For>
        </ol>
      </Show>
    </section>
  )
}

function Empty() {
  return (
    <div class="m-auto flex max-w-md flex-col items-center px-6 text-center">
      <span class="flex size-10 items-center justify-center rounded-full bg-muted/60">
        <Library class="size-5 text-muted-foreground" />
      </span>
      <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em]">Review a page</h2>
      <p class="mt-1 text-[0.875rem] text-muted-foreground">
        Pick a published page above, or open one from Artifacts.
      </p>
      <Button class="mt-4" onClick={() => showSurface('artifacts')} size="xs" variant="outline">
        Open Artifacts
      </Button>
    </div>
  )
}

export function CanvasSurface() {
  const [path, setPath] = useCanvasPage()
  const doc = useDocOf(() => ROOT, CanvasDoc)
  const pins = createMemo(() => doc()?.pages[path() ?? '']?.pins ?? [])
  const viewport = useViewport()
  const conversation = useConversation()
  const [popup, setPopup] = createSignal<Popup | null>(null)
  const [box, setBox] = createSignal<Box | null>(null)
  const [frame, setFrame] = createSignal<DOMRect | null>(null)
  let area: HTMLDivElement | undefined
  const measure = () => {
    const rect = area?.getBoundingClientRect()
    if (rect) setFrame(rect)
  }
  onSettled(() => {
    const observer = new ResizeObserver(measure)
    if (area) observer.observe(area)
    return () => observer.disconnect()
  })
  const open = (next: Popup | null) => {
    setPopup(next)
    setBox(next?.box ?? null)
    measure()
    const pin = next?.mode === 'pin' ? pins().find((found) => found.n === next.n) : undefined
    post({
      canvas: 'active',
      anchor: next?.mode === 'pin' ? (pin?.anchor ?? null) : (next?.anchor ?? null),
    })
  }
  const onMessage = (message: FromFrame) => {
    if (message.canvas === 'active') return setBox(message.box)
    if (message.canvas === 'selection') {
      if (!message.anchor) return popup()?.mode === 'selection' && open(null)
      return open({ mode: 'selection', anchor: message.anchor, box: message.box! })
    }
    if (message.canvas === 'select') {
      const shown = popup()
      if (shown?.mode === 'pin' && shown.n === message.n) return open(null)
      focusPin(message.n)
      return open({ mode: 'pin', n: message.n, box: message.box })
    }
    const same = pins().find(
      (pin) => pin.anchor.kind === 'element' && pin.anchor.selector === message.anchor.selector,
    )
    if (same) {
      focusPin(same.n)
      return open({ mode: 'pin', n: same.n, box: message.box })
    }
    open({ mode: 'new', anchor: message.anchor, box: message.box })
  }
  const openPin = (pin: Pin) => {
    focusPin(pin.n)
    open({ mode: 'pin', n: pin.n, box: { left: 16, top: 16, width: 0, height: 0 } })
  }
  const openAny = (target: string, pin: Pin) => {
    if (target !== path()) {
      open(null)
      setPath(target)
    }
    openPin(pin)
  }
  return (
    <div class="flex min-h-0 flex-1">
      <main class="flex min-w-0 flex-1 flex-col">
        <Header>
          <PagePicker
            onPick={(next) => {
              open(null)
              setPath(next)
              focusPin(null)
            }}
            path={path()}
          />
          <Show when={path() && viewport() !== 'phone'}>
            <span class={cn(meta, 'hidden items-center gap-1 lg:flex')}>
              <Kbd>⌥</Kbd> click or right-click to pin · select text to quote it
            </span>
          </Show>
        </Header>
        <div class="flex min-h-0 flex-1">
          <div class="relative flex min-w-0 flex-1 flex-col" ref={(element) => (area = element)}>
            <Show when={path()} fallback={<Empty />}>
              {(shown) => <Frame onMessage={onMessage} path={shown()} pins={pins()} />}
            </Show>
          </div>
          <Show when={viewport() !== 'phone'}>
            <Dock title={conversation().busy ? 'agent · working' : 'agent'}>
              <Show when={path()}>
                {(shown) => (
                  <Queue onOpen={openPin} onOpenAny={openAny} path={shown()} pins={pins()} />
                )}
              </Show>
              <Steer>
                <Conversation variant="dock" />
              </Steer>
            </Dock>
          </Show>
        </div>
        <StatusLine />
      </main>
      <Show when={path() && popup() && box() && frame()}>
        <PinPopup
          box={box()!}
          frame={frame()!}
          onClose={() => open(null)}
          path={path()!}
          pin={(() => {
            const shown = popup()
            return shown?.mode === 'pin' ? pins().find((pin) => pin.n === shown.n) : undefined
          })()}
          popup={popup()!}
        />
      </Show>
    </div>
  )
}
