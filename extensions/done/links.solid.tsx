import { ArrowUpRight, ExternalLink, GitBranch, GitCommitHorizontal } from '@lucide/solid'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { JSX } from '@solidjs/web'
import { For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { CopyValue } from '@/components/ui/copy-value.solid.tsx'
import { cn, elidePath, plural, showSurface, switchConversation } from '@/sdk/solid'
import type { Chip } from './items.web.ts'
import type { Item } from './refs.ts'

const chip =
  'pointer-events-auto inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded border border-border/70 bg-background/60 px-1.5 font-mono text-[0.6563rem] font-normal text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 pointer-coarse:h-7 pointer-coarse:px-2'
const ROW_CHIPS = 4

function open(id: ConversationId) {
  showSurface('agent')
  switchConversation(id)
}

function Anchor(props: {
  href: string
  name: string
  pane: boolean
  primary?: boolean
  children: JSX.Element
}) {
  return (
    <Button
      aria-label={props.name}
      class={props.pane ? undefined : chip}
      render={(attrs) => (
        <a {...attrs} href={props.href} rel="noreferrer" target="_blank">
          {props.children}
        </a>
      )}
      size={props.pane ? 'sm' : null}
      variant={props.pane ? (props.primary ? 'default' : 'outline') : null}
    />
  )
}

export function Links(props: { item: Item; chips: readonly Chip[]; pane: boolean }) {
  const name = (what: string) =>
    `${what}: ${props.item.title}${props.pane ? '' : ` (list #${props.item.id})`}`
  const icon = () => (props.pane ? 'size-3.5' : 'size-2.5 opacity-70')
  const visible = () => (props.pane ? props.chips : props.chips.slice(0, ROW_CHIPS))
  return (
    <Show when={props.chips.length > 0}>
      <div
        class={cn(
          'flex min-w-0 flex-wrap items-center',
          props.pane ? 'gap-2' : 'pointer-events-none relative z-10 gap-1',
        )}
        data-done-links={props.item.id}
      >
        <For each={visible()} keyed={false}>
          {(entry) => {
            const link = () => {
              const value = entry()
              return value.type === 'url' ? value : undefined
            }
            const text = () => {
              const value = entry()
              return value.type === 'text' ? value : undefined
            }
            const commits = () => {
              const value = entry()
              return value.type === 'commits' ? value : undefined
            }
            const conversation = () => {
              const value = entry()
              return value.type === 'conversation' ? value : undefined
            }
            const path = () => {
              const value = entry()
              return value.type === 'path' ? value : undefined
            }
            return (
              <>
                <Show when={link()}>
                  {(url) => (
                    <Anchor
                      href={url().href}
                      name={name(url().page ? 'Open page' : `Open ${url().label}`)}
                      pane={props.pane}
                      primary={url().page}
                    >
                      <ExternalLink class={icon()} />
                      <span class="truncate">
                        {url().page && props.pane ? 'Open page' : url().label}
                      </span>
                    </Anchor>
                  )}
                </Show>
                <Show when={text()}>
                  {(plain) => (
                    <span class="truncate font-mono text-[0.6875rem] text-muted-foreground">
                      {plain().label}
                    </span>
                  )}
                </Show>
                <Show when={commits()}>
                  {(range) => (
                    <Show
                      when={range().href}
                      fallback={
                        <span
                          class={cn(
                            'inline-flex items-center gap-1 font-mono text-muted-foreground',
                            props.pane ? 'px-1 text-[0.75rem]' : 'text-[0.6563rem]',
                          )}
                        >
                          <GitCommitHorizontal class={icon()} />
                          {plural(range().count, 'commit')}
                        </span>
                      }
                    >
                      {(href) => (
                        <Anchor
                          href={href()}
                          name={name(`Compare ${plural(range().count, 'commit')} on DiffsHub`)}
                          pane={props.pane}
                        >
                          <GitCommitHorizontal class={icon()} />
                          {plural(range().count, 'commit')}
                          <ArrowUpRight class="size-2.5 opacity-60" />
                        </Anchor>
                      )}
                    </Show>
                  )}
                </Show>
                <Show when={conversation()}>
                  {(target) => {
                    const words = () =>
                      props.item.kind === 'landed' && target().id === props.item.conversation
                        ? `Open in branch #${target().id}`
                        : `Open conversation #${target().id}`
                    return (
                      <Button
                        aria-label={name(words())}
                        class={props.pane ? 'text-muted-foreground' : chip}
                        onClick={() => open(target().id)}
                        size={props.pane ? 'sm' : null}
                        variant={props.pane ? 'ghost' : null}
                      >
                        <Show when={props.pane} fallback={`#${target().id}`}>
                          <GitBranch class="size-3.5" />
                          {words()}
                        </Show>
                      </Button>
                    )
                  }}
                </Show>
                <Show when={path()}>
                  {(file) => (
                    <span
                      class={cn(
                        'pointer-events-auto inline-flex max-w-full min-w-0 items-center font-mono text-muted-foreground',
                        props.pane
                          ? 'px-1 text-[0.75rem]'
                          : 'h-5 rounded border border-border/70 bg-background/60 pr-0.5 pl-1.5 text-[0.6563rem] pointer-coarse:h-7',
                      )}
                    >
                      <CopyValue field={file().label ?? 'path'} value={file().path}>
                        {elidePath(file().path, props.pane ? 64 : 32)}
                      </CopyValue>
                    </span>
                  )}
                </Show>
              </>
            )
          }}
        </For>
        <Show when={props.chips.length > visible().length}>
          <span class="font-mono text-[0.6563rem] text-muted-foreground/70">
            +{props.chips.length - visible().length}
          </span>
        </Show>
      </div>
    </Show>
  )
}
