import { ArrowUpRight, MessagesSquare, Send } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  ROOT,
  api,
  cn,
  formatAgo,
  keepLast,
  prettyName,
  useAction,
  useDocOf,
  useEnabled,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import type { ArtifactPage } from '../artifacts/refs.ts'
import { ListAction } from '../projects/refs.ts'
import type { RunningProject } from '../projects/refs.ts'
import { StandingAction } from '../subagents/refs.ts'
import { useShowThread } from '../threads/ui.solid.tsx'
import { conversationHref, openHere } from './dialog.solid.tsx'
import { SentDoc } from './refs.ts'
import type { Sent } from './refs.ts'

const SHOWN = 5

export function TalkedAbout(props: { page: ArtifactPage; now: number }) {
  const doc = useDocOf(() => ROOT, SentDoc)
  const [all, setAll] = createSignal(false)
  const projects = useEnabled('projects')
  const sent = createMemo(() =>
    (doc()?.sent ?? [])
      .filter(
        ({ path }) =>
          path === props.page.path || Object.values(props.page.addresses).includes(path),
      )
      .toReversed(),
  )
  const rows = () => (all() ? sent() : sent().slice(0, SHOWN))
  const elsewhere = () => sent().some((item) => item.project)
  return (
    <Show when={sent().length}>
      <section class="mt-6 border-t border-border/60 pt-5" data-artifact-talked>
        <h3 class="section-label">
          Side chats and messages <span class="text-muted-foreground/60">{sent().length}</span>
        </h3>
        <Show
          when={projects() && elsewhere()}
          fallback={<Rows now={props.now} projects={[]} rows={rows()} />}
        >
          <LinkedRows now={props.now} rows={rows()} />
        </Show>
        <Show when={!all() && sent().length > SHOWN}>
          <Button class="mt-1" onClick={() => setAll(true)} size="xs" variant="ghost">
            Show all {sent().length}
          </Button>
        </Show>
      </section>
    </Show>
  )
}

function LinkedRows(props: { rows: readonly Sent[]; now: number }) {
  const list = useAction(ListAction, null, { conversation: ROOT, onError: keepLast })
  return <Rows now={props.now} projects={list.data() ?? []} rows={props.rows} />
}

function Rows(props: { rows: readonly Sent[]; projects: readonly RunningProject[]; now: number }) {
  const show = useShowThread()
  const threads = useEnabled('threads')
  const hrefOf = (item: Sent) =>
    conversationHref(
      item.conversation,
      props.projects.find(
        (project) =>
          !project.offline && project.name === item.project && project.machine === item.machine,
      ),
    )
  const open = async (item: Sent) => {
    if (item.project) {
      const href = hrefOf(item)
      if (href) window.open(href, '_blank', 'noopener')
      return
    }
    if (item.kind === 'message' || !threads()) {
      openHere(item.conversation)
      return
    }
    const who = writerNow()
    const source = await api.action(StandingAction, { name: 'ultimate' })
    writingAs(who, () => show(source, item.conversation))
  }
  return (
    <ul class="-mx-2 mt-1.5 flex flex-col">
      <For each={props.rows} keyed={(item) => `${item.conversation}:${item.at}`}>
        {(item) => (
          <li>
            <Button
              aria-label={`Open ${item().kind === 'side-chat' ? 'side chat' : `message to ${item().to}`} #${item().conversation}: ${item().text}`}
              class="flex h-auto w-full items-start gap-2.5 rounded-md px-2 py-2 text-left font-normal whitespace-normal hover:bg-accent/40"
              disabled={!!item().project && !hrefOf(item())}
              onClick={() => open({ ...item() })}
              size={null}
              variant={null}
            >
              <span class="mt-0.5 shrink-0 text-muted-foreground">
                <Show
                  when={item().kind === 'side-chat'}
                  fallback={<Send aria-hidden="true" class="size-3.5" />}
                >
                  <MessagesSquare aria-hidden="true" class="size-3.5" />
                </Show>
              </span>
              <span class="min-w-0 flex-1">
                <span class="line-clamp-2 text-[0.8125rem] leading-5 break-words">
                  {item().text}
                </span>
                <span class="flex min-w-0 items-center gap-1 font-mono text-[0.6563rem] text-muted-foreground">
                  <span class="min-w-0 truncate">
                    {item().kind === 'side-chat' ? 'side chat' : item().to}
                    {item().project
                      ? ` · ${prettyName(item().project!)}${item().machine ? ` on ${item().machine}` : ''}`
                      : ''}
                    {` · #${item().conversation}`}
                    {item().project && !hrefOf(item()) ? ' · not reachable now' : ''}
                  </span>
                  <Show when={hrefOf(item())}>
                    <ArrowUpRight aria-hidden="true" class="size-3 shrink-0" />
                  </Show>
                </span>
              </span>
              <time class={cn('shrink-0 font-mono text-[0.6563rem] text-muted-foreground')}>
                {formatAgo(item().at, props.now, { ago: true })}
              </time>
            </Button>
          </li>
        )}
      </For>
    </ul>
  )
}
