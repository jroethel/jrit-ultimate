import { Newspaper } from '@lucide/solid'
import { Show, createEffect, createRoot, createSignal, onSettled } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Header, ROOT, StatusLine, api, errorMessage, useAction, useStore } from '@/sdk/solid'
import { PageAction, SeenAction, UnreadAction } from './refs.ts'

export type View = 'all' | 'upstream' | 'fork' | 'setup'
const [wanted, setWanted] = createRoot(() => createSignal<View | undefined>(undefined))
export const showView = (view: View) => {
  setWanted(view)
}

const useUnread = () => useAction(UnreadAction, null, { conversation: ROOT, every: 60_000 })

function Count(props: { count: number }) {
  return (
    <Show when={props.count > 0}>
      <span
        class="font-mono text-[0.6875rem] text-muted-foreground"
        title="Changes you haven’t seen"
      >
        {props.count}
      </span>
    </Show>
  )
}

export function UnreadBadge() {
  const unread = useUnread()
  return <Count count={unread.data()?.ids.length ?? 0} />
}

export function ChangelogSurface() {
  const theme = useStore((state) => state.ui.theme)
  const unread = useUnread()
  const [shown, setShown] = createSignal<{ html: string; fresh: string[] } | undefined>(undefined)
  const [failure, setFailure] = createSignal('')
  const [loaded, setLoaded] = createSignal(0)
  let frame: HTMLIFrameElement | undefined
  const waiting = () => {
    const page = shown()
    return page ? (unread.data()?.ids ?? []).filter((id) => !page.fresh.includes(id)).length : 0
  }

  const load = async () => {
    setFailure('')
    try {
      const page = await api.action(PageAction, null, { conversationId: ROOT })
      setShown(page)
    } catch (error) {
      setFailure(errorMessage(error))
    }
  }
  onSettled(() => void load())
  const opened = async () => {
    setLoaded((count) => count + 1)
    const ids = shown()?.fresh
    if (!ids?.length) return
    try {
      await api.action(SeenAction, { ids })
      await unread.refetch()
    } catch (error) {
      setFailure(`These changes stay marked as new: ${errorMessage(error)}`)
    }
  }
  createEffect(
    () => ({ loaded: loaded(), view: wanted() }),
    ({ loaded: ready, view }) => {
      if (!ready || !view) return
      frame?.contentWindow?.postMessage({ view }, '*')
      setWanted(undefined)
    },
  )
  return (
    <>
      <Header>
        <span class="flex shrink-0 items-center gap-2 text-[0.8125rem] font-medium">
          <Newspaper class="size-4 text-muted-foreground" />
          Changelog
        </span>
        <Show when={waiting() > 0}>
          <Button onClick={load} size="xs" variant="outline">
            Show {waiting()} new
          </Button>
        </Show>
        <Show when={shown() && failure()}>
          <span class="truncate font-mono text-[0.6875rem] text-destructive">{failure()}</span>
        </Show>
      </Header>
      <Show
        when={shown()}
        fallback={
          <div class="m-auto flex flex-col items-center gap-3 px-6 text-center font-mono text-[0.6875rem] text-muted-foreground">
            {failure() || 'Loading the changelog…'}
            <Show when={failure()}>
              <Button onClick={load} size="xs" variant="outline">
                Try again
              </Button>
            </Show>
          </div>
        }
      >
        {(data) => (
          <iframe
            class="min-h-0 w-full flex-1 border-0"
            onLoad={() => void opened()}
            ref={(element) => (frame = element)}
            sandbox="allow-scripts"
            srcdoc={data().html.replace('<html', `<html style="color-scheme: ${theme()}"`)}
            title="What changed in Ultimate"
          />
        )}
      </Show>
      <StatusLine />
    </>
  )
}
