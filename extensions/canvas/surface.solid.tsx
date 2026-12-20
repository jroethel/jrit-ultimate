import { ChevronDown, Crosshair, Library, MousePointer2, Send, Trash2 } from '@lucide/solid'
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import { Textarea } from '@/components/ui/input.solid.tsx'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import {
  Conversation,
  Dock,
  Header,
  ROOT,
  Sidebar,
  StatusLine,
  api,
  cn,
  errorMessage,
  keepLast,
  showSurface,
  useAction,
  useConversationId,
  useDocOf,
  useViewport,
  writingAs,
} from '@/sdk/solid'
import { debounce } from '../../lib/timers.shared.ts'
import { ListAction } from '../artifacts/refs.ts'
import type { ArtifactPage } from '../artifacts/refs.ts'
import { where } from './pins.shared.ts'
import { CanvasDoc, DraftAction, EditAction, PageAction, SendAction } from './refs.ts'
import type { FromFrame, Pin, ToFrame } from './refs.ts'
import { focusPin, focusedPin, useCanvasPage } from './state.solid.tsx'

const meta = 'font-mono text-[0.6875rem] text-muted-foreground'

const fileOf = (page: ArtifactPage) => `${page.path}${page.pages[0] ?? ''}`

function PagePicker(props: { path: string | null; onPick: (path: string) => void }) {
  const list = useAction(ListAction, null, { conversation: ROOT })
  const pages = () => list.data()?.pages ?? []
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

const frameWindow = () =>
  document.querySelector<HTMLIFrameElement>('iframe[data-canvas-frame]')?.contentWindow

function Frame(props: { path: string; pins: Pin[]; point: boolean }) {
  const page = useAction(PageAction, () => ({ path: props.path }), { onError: keepLast })
  let frame: HTMLIFrameElement | undefined
  const [loaded, setLoaded] = createSignal(0)
  const post = (message: ToFrame) => frame?.contentWindow?.postMessage(message, '*')
  createEffect(
    () => ({
      loaded: loaded(),
      point: props.point,
      pins: props.pins.map((pin) => ({
        n: pin.n,
        by: pin.by,
        anchor: { ...pin.anchor },
        draft: !pin.sent,
      })),
    }),
    (state) => {
      if (!state.loaded) return
      post({ canvas: 'point', on: state.point })
      post({ canvas: 'pins', pins: state.pins })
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
          class="min-h-0 w-full flex-1 border-0 bg-white"
          data-canvas-frame={props.path}
          onLoad={() => setLoaded((count) => count + 1)}
          ref={(element) => (frame = element)}
          sandbox="allow-scripts"
          srcdoc={data().html}
          title={data().title}
        />
      )}
    </Show>
  )
}

function PinRow(props: { pin: Pin; path: string; selected: boolean }) {
  const [note, setNote] = createSignal(() => props.pin.note)
  const write = (path: string, n: number, text: string) =>
    void api.action(EditAction, { path, n, note: text })
  let pending: [string, number, string] | undefined
  const save = debounce(600, () => pending && write(...pending))
  onCleanup(() => save.flush())
  const draft = () => !props.pin.sent && props.pin.by === 'you'
  return (
    <li
      class={cn(
        'rounded-md border border-border/70 bg-secondary/60 px-2.5 py-2',
        props.selected && 'border-ring',
      )}
      data-canvas-pin={props.pin.n}
    >
      <Button
        aria-label={`Show pin ${props.pin.n} on the page`}
        class="flex h-auto w-full items-center gap-1.5 text-left font-normal"
        onClick={() => focusPin(props.pin.n)}
        size={null}
        variant={null}
      >
        <span
          class={cn(
            'shrink-0 rounded-full px-1.5 font-mono text-[0.6875rem] leading-4 font-semibold text-white',
            props.pin.by === 'agent' ? 'bg-[#2f9e8f]' : 'bg-brand',
          )}
        >
          {props.pin.n}
        </span>
        <span class={cn(meta, 'min-w-0 truncate')}>{where(props.pin.anchor)}</span>
        <span class={cn(meta, 'ml-auto shrink-0 text-muted-foreground/70')}>
          {props.pin.by === 'agent' ? 'agent' : draft() ? 'draft' : 'sent'}
        </span>
      </Button>
      <Show
        when={draft()}
        fallback={
          <p class="mt-1 text-[0.8125rem] leading-relaxed break-words whitespace-pre-wrap">
            {props.pin.note}
          </p>
        }
      >
        <div class="mt-1.5 flex items-start gap-1">
          <Textarea
            aria-label={`Note on pin ${props.pin.n}`}
            autoResize
            autofocus={props.selected}
            class="max-h-32 min-h-9 flex-1 text-[0.8125rem]"
            onBlur={() => save.flush()}
            onValueChange={(value) => {
              setNote(value)
              pending = [props.path, props.pin.n, value]
              save()
            }}
            placeholder="What about this spot?"
            value={note()}
          />
          <Button
            aria-label={`Delete pin ${props.pin.n}`}
            class="text-muted-foreground hover:text-error"
            onClick={() => api.action(EditAction, { path: props.path, n: props.pin.n })}
            size="icon"
            variant="ghost"
          >
            <Trash2 class="size-3.5" />
          </Button>
        </div>
      </Show>
    </li>
  )
}

function Pins(props: { path: string; pins: Pin[]; selected: number | undefined }) {
  const conversation = useConversationId()
  const drafts = () => props.pins.filter((pin) => pin.by === 'you' && !pin.sent)
  const [error, setError] = createSignal<string>()
  const [open, setOpen] = createSignal(true)
  const send = async () => {
    setError(undefined)
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
    const id = conversation()
    if (id === undefined) {
      setError('No conversation is shown to send to.')
      return
    }
    try {
      for (const pin of drafts()) {
        const box = document.querySelector<HTMLTextAreaElement>(
          `[data-canvas-pin="${pin.n}"] textarea`,
        )
        if (box && box.value !== pin.note)
          await api.action(EditAction, {
            path: props.path,
            n: pin.n,
            note: box.value,
          })
      }
      await api.action(SendAction, { path: props.path, conversation: id })
    } catch (failed) {
      setError(errorMessage(failed))
    }
  }
  return (
    <section class="flex max-h-[45%] shrink-0 flex-col border-b border-border/70">
      <div class="flex h-9 shrink-0 items-center gap-2 pr-1 pl-3">
        <Button
          aria-label={open() ? 'Hide pins' : 'Show pins'}
          class={cn(meta, 'flex items-center gap-1 font-normal')}
          onClick={() => setOpen(!open())}
          size={null}
          variant={null}
        >
          <ChevronDown class={cn('size-3 transition-transform', !open() && '-rotate-90')} />
          pins · {props.pins.length}
        </Button>
        <Button
          class="ml-auto"
          disabled={!drafts().length}
          onClick={send}
          size="xs"
          title="Send your draft pins to the conversation below as one message"
        >
          <Send class="size-3" />
          Send {drafts().length || ''}
        </Button>
      </div>
      <Show when={error()}>
        <p class="px-3 pb-2 font-mono text-[0.6875rem] text-error" role="alert">
          {error()}
        </p>
      </Show>
      <Show when={open()}>
        <Show
          when={props.pins.length}
          fallback={
            <p class={cn(meta, 'px-3 pb-3')}>
              Click anything on the page, or select some text, to pin it.
            </p>
          }
        >
          <ol class="flex min-h-0 flex-col gap-1.5 overflow-y-auto px-2 pb-2">
            <For each={props.pins.toReversed()} keyed={(pin) => pin.n}>
              {(pin) => (
                <PinRow path={props.path} pin={pin()} selected={props.selected === pin().n} />
              )}
            </For>
          </ol>
        </Show>
      </Show>
    </section>
  )
}

function Empty() {
  return (
    <div class="m-auto flex max-w-md flex-col items-center px-6 text-center">
      <span class="flex size-10 items-center justify-center rounded-full bg-muted/60">
        <Crosshair class="size-5 text-muted-foreground" />
      </span>
      <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em]">Point at a page</h2>
      <p class="mt-1 text-[0.875rem] text-muted-foreground">
        Pick a published page above, or open one from Artifacts. Click a spot or select text to pin
        it, write what you think, and send your pins to the conversation beside it.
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
  const [point, setPoint] = createSignal(true)
  const viewport = useViewport()
  onSettled(() => {
    const listen = (event: MessageEvent<FromFrame>) => {
      if (event.source !== frameWindow() || !event.data || typeof event.data !== 'object') return
      const data = event.data
      if (data.canvas === 'pick' || data.canvas === 'select')
        writingAs('person', () => void pick(data))
    }
    addEventListener('message', listen)
    return () => removeEventListener('message', listen)
  })
  const pick = async (message: FromFrame) => {
    const shown = path()
    if (!shown) return
    if (message.canvas === 'select') {
      focusPin(message.n)
      return
    }
    const same = pins().find(
      (pin) =>
        pin.anchor.selector === message.anchor.selector &&
        pin.anchor.kind === message.anchor.kind &&
        pin.anchor.quote === message.anchor.quote,
    )
    if (same) {
      focusPin(same.n)
      return
    }
    const { n } = await api.action(DraftAction, {
      path: shown,
      anchor: message.anchor,
      note: '',
    })
    focusPin(n)
  }
  return (
    <div class="flex min-h-0 flex-1">
      <Sidebar />
      <main class="flex min-w-0 flex-1 flex-col">
        <Header>
          <PagePicker
            onPick={(next) => {
              setPath(next)
              focusPin(null)
            }}
            path={path()}
          />
          <Show when={path()}>
            <Toggle
              aria-label="Point to pin"
              bind={[point, setPoint]}
              class="h-7 gap-1.5 px-2 font-mono text-[0.6875rem]"
              size={null}
              title="On: a click or a text selection on the page drops a pin. Off: use the page as usual."
            >
              <MousePointer2 class="size-3.5" />
              {point() ? 'pointing' : 'browsing'}
            </Toggle>
          </Show>
        </Header>
        <div class="flex min-h-0 flex-1">
          <div class="flex min-w-0 flex-1 flex-col bg-muted/30">
            <Show when={path()} fallback={<Empty />}>
              {(shown) => <Frame path={shown()} pins={pins()} point={point()} />}
            </Show>
          </div>
          <Show when={viewport() !== 'phone'}>
            <Dock title="pins and conversation">
              <Show when={path()}>
                {(shown) => <Pins path={shown()} pins={pins()} selected={focusedPin()?.n} />}
              </Show>
              <Conversation variant="dock" />
            </Dock>
          </Show>
        </div>
        <StatusLine />
      </main>
    </div>
  )
}
