import { SquareTerminalIcon } from '@lucide/solid'
import { For, Show, createMemo } from 'solid-js'

import { AnsiOutput } from '@/components/ai/ansi-output.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  ROOT,
  Conversation,
  Dock,
  Header,
  actionRef,
  StatusLine,
  api,
  cn,
  defineWebExtension,
  keepLast,
  useAction,
  useExtensionUiState,
  usePageVisible,
  useSurface,
} from '@/sdk/solid'
type RexSession = { id: string; label: string }
type RexSessions = { status: 'ok'; sessions: RexSession[] } | { status: 'setup'; reason: string }

const SessionsAction = actionRef<null, RexSessions>('rex', 'sessions')
const ScreenAction = actionRef<{ session: string }, { vt: string }>('rex', 'screen')
const SendAction = actionRef<{ session: string; text?: string; keys?: string[] }, null>(
  'rex',
  'send',
)

const SURFACE = 'rex'

const named: Record<string, string> = {
  Enter: 'enter',
  Tab: 'tab',
  Escape: 'escape',
  Backspace: 'backspace',
  Delete: 'delete',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  ' ': 'space',
}

function sent(event: KeyboardEvent): { text: string } | { keys: string[] } | undefined {
  if (event.metaKey || event.isComposing) return undefined
  const plain = !event.ctrlKey && !event.altKey
  if (plain && event.key.length === 1) return { text: event.key }
  const key =
    named[event.key] ??
    (/^F\d{1,2}$/.test(event.key) ? event.key.toLowerCase() : undefined) ??
    (/^[a-z0-9]$/i.test(event.key) ? event.key.toLowerCase() : undefined)
  if (!key) return undefined
  const modifiers = [
    event.ctrlKey && 'ctrl',
    event.altKey && 'alt',
    event.shiftKey && (key.length > 1 || !plain) && 'shift',
  ].filter(Boolean)
  return { keys: [[...modifiers, key].join('+')] }
}

function Screen(props: { session: RexSession; live: boolean }) {
  const screen = useAction(ScreenAction, () => ({ session: props.session.id }), {
    conversation: ROOT,
    onError: keepLast,
    every: () => (props.live ? 500 : undefined),
  })
  let sending = Promise.resolve()
  const send = (input: { text: string } | { keys: string[] }) => {
    const session = props.session.id
    sending = sending
      .then(() => api.action(SendAction, { session, ...input }, { conversationId: ROOT }))
      .then(async () => {
        await screen.refetch()
      })
      .catch(keepLast)
  }
  return (
    <main class="flex min-w-0 flex-1 flex-col bg-terminal">
      <div class="flex items-center gap-3 border-b border-border/70 px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
        <span class="text-foreground/85">{props.session.label}</span>
        <span>{props.session.id.slice(-6)}</span>
        <Show when={screen.error()}>
          {(error) => <span class="truncate text-destructive">{error().message}</span>}
        </Show>
        <span class="ml-auto text-muted-foreground/70">click the screen to type</span>
      </div>
      <div class="min-h-0 flex-1 overflow-auto p-3">
        <Button
          aria-label={`Terminal of Rex session ${props.session.label}`}
          class="block h-auto rounded-sm border border-transparent p-0 text-left font-normal focus:border-brand/60 focus-visible:ring-0"
          data-agent-confirm="Types into a terminal on this machine"
          onKeyDown={(event: KeyboardEvent) => {
            const input = sent(event)
            if (!input) return
            event.preventDefault()
            send(input)
          }}
          onKeyUp={(event: KeyboardEvent) => event.preventDefault()}
          size={null}
          variant={null}
        >
          <pre class="font-mono text-[12px] leading-[1.25] text-foreground/90">
            <AnsiOutput output={screen.data()?.vt ?? ''} />
          </pre>
        </Button>
      </div>
    </main>
  )
}

function Rex() {
  const surface = useSurface()
  const visible = usePageVisible()
  const live = () => surface() === SURFACE && visible()
  const list = useAction(SessionsAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: () => (live() ? 5000 : undefined),
  })
  const [selected, setSelected] = useExtensionUiState<string | null>('session', null)
  const sessions = () => {
    const data = list.data()
    return data?.status === 'ok' ? data.sessions : []
  }
  const session = createMemo(
    () => sessions().find((item) => item.id === selected()) ?? sessions()[0],
    {
      equals: (a: RexSession | undefined, b: RexSession | undefined) =>
        a?.id === b?.id && a?.label === b?.label,
    },
  )
  const setup = () => {
    const data = list.data()
    return data?.status === 'setup' ? data.reason : undefined
  }
  return (
    <>
      <Header />
      <div class="flex min-h-0 flex-1">
        <nav class="w-56 shrink-0 overflow-y-auto border-r border-border/70 bg-sidebar py-1">
          <p class="section-label px-3 py-1.5">Rex sessions</p>
          <For each={sessions()} keyed={(item) => item.id}>
            {(item) => (
              <Button
                aria-label={`Show Rex session ${item().label}`}
                class={cn(
                  'flex w-full items-baseline gap-2 px-3 py-1.5 text-left font-normal hover:bg-accent/60',
                  item().id === session()?.id && 'bg-accent',
                )}
                data-selected={item().id === session()?.id ? '' : undefined}
                onClick={() => setSelected(item().id)}
                size={null}
                variant={null}
              >
                <span class="min-w-0 flex-1 truncate text-[13px]">{item().label}</span>
                <span class="font-mono text-[11px] text-muted-foreground">
                  {item().id.slice(-6)}
                </span>
              </Button>
            )}
          </For>
        </nav>
        <Show
          keyed
          when={session()}
          fallback={
            <main class="min-w-0 flex-1 px-6 py-5 font-mono text-[12px] text-muted-foreground">
              {list.data() === undefined
                ? 'loading…'
                : (setup() ?? 'No Rex sessions. Start one: rex new <name>')}
            </main>
          }
        >
          {(shown) => <Screen live={live()} session={shown} />}
        </Show>
        <Dock>
          <Conversation variant="dock" />
        </Dock>
      </div>
      <StatusLine />
    </>
  )
}

export default defineWebExtension({
  surfaces: [
    {
      id: SURFACE,
      title: 'Rex',
      icon: SquareTerminalIcon,
      description: 'Your Rex terminal sessions, live, with keys sent back',
      order: 30,
      component: Rex,
    },
  ],
})
