import {
  ChevronRight,
  CircleCheck,
  ExternalLink,
  GitBranch,
  GitMerge,
  MessageSquare,
  PanelLeft,
  PanelRight,
  User,
  WifiOff,
} from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { For, Show, createMemo } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  ROOT,
  cn,
  events,
  formatTime,
  plural,
  showSurface,
  switchConversation,
  useConversationsById,
  useDocOf,
  useSystem,
} from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { MessagesDoc } from '../messages/refs.ts'
import type { Message } from '../messages/refs.ts'
import { chainFrom } from './chain.shared.ts'
import { Origin, VerbosityControl } from './origin.solid.tsx'
import { WithProjects, link, meta, placeOf } from './place.solid.tsx'
import { RAIL, ResizeHandle, createWidth, useRailSide } from './resize.solid.tsx'
import type { Place, Projects } from './place.solid.tsx'
import type { Item, Step } from './refs.ts'

type Group = { project?: string; machine?: string; steps: Step[] }

const icons: Record<string, typeof User> = {
  you: User,
  message: MessageSquare,
  received: MessageSquare,
  answer: CircleCheck,
  landed: GitMerge,
  coordinator: GitBranch,
}
const finished = (role: string) => role === 'landed' || role === 'answer'

function groupsOf(steps: readonly Step[]): Group[] {
  const groups: Group[] = []
  for (const step of steps) {
    const last = groups.at(-1)
    if (last && last.project === step.project && last.machine === step.machine)
      last.steps.push(step)
    else
      groups.push({
        project: step.project,
        machine: step.machine,
        steps: [step],
      })
  }
  return groups
}

function useLineage(item: () => Item) {
  const byId = useConversationsById()
  const derived = createMemo(() => {
    const row = item()
    if (row.chain?.length || row.conversation === undefined) return []
    return chainFrom(
      row.conversation,
      [...byId().values()].map((summary) => ({
        id: summary.id,
        up: summary.parentConversationId ?? summary.branchOf?.conversationId,
        owned: summary.parentConversationId !== undefined,
        label: summary.label,
        title: summary.title,
      })),
    )
  })
  const stored = () => !!item().chain?.length
  const groups = createMemo(() => groupsOf(stored() ? item().chain! : derived()))
  return {
    groups,
    derived: () => !stored() && groups().length > 0,
    count: () => groups().reduce((sum, group) => sum + group.steps.length, 0),
    remote: () => groups().some((group) => group.project),
  }
}

function targetOf(step: Step, messages: readonly Message[] | undefined) {
  if (step.entry !== undefined) return { entry: step.entry }
  const sent = step.message === undefined ? undefined : messages?.find((m) => m.id === step.message)
  return sent?.entry !== undefined && sent.to === step.conversation
    ? { entry: sent.entry }
    : undefined
}

function open(step: Step, id: NonNullable<Step['conversation']>, messages?: readonly Message[]) {
  const target = targetOf(step, messages)
  if (target) events.emit('messages:open', { conversation: id, ...target })
  showSurface('agent')
  switchConversation(id)
}

const line = 'absolute left-[0.5625rem] border-l border-muted-foreground/40'
function StepRow(props: {
  step: Step
  place: Place
  first: boolean
  last: boolean
  pad: string
  item: Item
}) {
  const gone = () => props.place.state === 'offline'
  const log = useDocOf(() => ROOT, MessagesDoc)
  const letter = () => props.step.role.replace(/^@/, '').charAt(0).toUpperCase()
  const node = () => (
    <span
      class={cn(
        'absolute top-1.5 left-0 grid size-5 place-items-center rounded-md border bg-muted font-mono text-[0.625rem] font-semibold text-muted-foreground',
        props.step.nested && 'top-[0.4375rem] size-4 rounded text-[0.5625rem]',
        props.step.role.startsWith('@') && 'border-brand/60 text-brand',
        finished(props.step.role) && 'border-success/55 text-success',
        gone() && 'border-dashed border-muted-foreground/50 bg-background text-muted-foreground',
      )}
    >
      <Show when={icons[props.step.role]} fallback={letter()}>
        {(icon) => <Dynamic aria-hidden="true" class="size-3" component={icon()} />}
      </Show>
    </span>
  )
  return (
    <li
      class={cn('grid grid-cols-[1.75rem_minmax(0,1fr)]', props.pad)}
      data-lineage-step={props.step.role}
    >
      <span class="relative">
        <span
          class={cn(
            line,
            props.first ? 'top-4' : 'top-0',
            props.last ? (props.first ? 'hidden' : 'h-4') : 'bottom-0',
            gone() && 'border-dashed',
          )}
        />
        <Show when={!props.step.nested}>{node()}</Show>
      </span>
      <div class={cn('relative min-w-0 pt-1.5 pb-2', props.step.nested && 'pl-6')}>
        <Show when={props.step.nested}>
          <span class="absolute top-[0.9375rem] -left-[1.1875rem] w-[1.1875rem] border-t border-muted-foreground/40" />
          {node()}
        </Show>
        <div class={cn(meta, 'flex items-baseline gap-2')}>
          <span>{props.step.role}</span>
          <Show when={props.step.at}>
            {(at) => (
              <time
                class="ml-auto shrink-0 tabular-nums"
                datetime={new Date(at()).toISOString()}
                title={new Date(at()).toLocaleString()}
              >
                {formatTime(at())}
              </time>
            )}
          </Show>
        </div>
        <Show when={props.step.title}>
          <p
            class={cn(
              'mt-px text-[0.8125rem] leading-[1.4] font-medium break-words',
              gone() && 'text-muted-foreground',
            )}
          >
            {props.step.title}
          </p>
        </Show>
        <div class={cn(meta, 'mt-0.5 flex flex-wrap items-center gap-x-2 leading-5')}>
          <Show when={props.step.message}>
            <span>message {props.step.message}</span>
          </Show>
          <Show when={props.step.conversation}>
            {(id) => (
              <Show
                when={props.place.state === 'here'}
                fallback={
                  <>
                    <span>#{id()}</span>
                    <Show when={props.place.href}>
                      {(href) => (
                        <Button
                          aria-label={`Open #${id()} in ${props.step.project}: ${props.step.role} (lineage of Done #${props.item.id})`}
                          class={link}
                          render={(attrs) => (
                            <a {...attrs} href={href() + id()} rel="noreferrer" target="_blank">
                              open in {props.step.project}
                              <ExternalLink class="ml-1 inline size-2.5 align-[-1px]" />
                            </a>
                          )}
                          size={null}
                          variant={null}
                        />
                      )}
                    </Show>
                  </>
                }
              >
                <Button
                  aria-label={`Open conversation #${id()}: ${props.step.role} (lineage of Done #${props.item.id})`}
                  class="h-auto max-w-full min-w-0 rounded-sm font-mono text-[0.6563rem] leading-5 font-normal text-foreground underline decoration-muted-foreground/60 underline-offset-2 hover:decoration-foreground focus-visible:ring-1 focus-visible:ring-ring"
                  onClick={() => open(props.step, id(), log()?.messages)}
                  size={null}
                  variant={null}
                >
                  <ConversationRef id={id()} title="" />
                </Button>
              </Show>
            )}
          </Show>
        </div>
      </div>
    </li>
  )
}

function Chain(props: { item: Item; groups: Group[]; projects: Projects; pad: string }) {
  const system = useSystem()
  const places = createMemo(() =>
    props.groups.map((group) => placeOf(group, props.projects, system()?.machine.hostname)),
  )
  const heads = () => props.groups.length > 1
  return (
    <ol class="flex flex-col" data-lineage={props.item.id}>
      <For each={props.groups} keyed={false}>
        {(group, at) => {
          const place = () => places()[at]
          const gone = () => place().state === 'offline'
          const crossed = () => group().machine !== props.groups[at - 1]?.machine
          return (
            <>
              <Show when={at > 0}>
                <li
                  class={cn(
                    'grid min-h-10 grid-cols-[1.75rem_minmax(0,1fr)] border-y border-border/70 bg-[repeating-linear-gradient(135deg,var(--muted)_0_6px,transparent_6px_12px)]',
                    props.pad,
                  )}
                  data-lineage-border
                  title={group().steps[0].key && `key ${group().steps[0].key}`}
                >
                  <span class="relative">
                    <span
                      class={cn(line, 'inset-y-0', gone() ? 'border-dashed' : 'border-brand')}
                    />
                    <span
                      class={cn(
                        'absolute top-1/2 left-[0.375rem] -mt-[0.21875rem] size-[0.4375rem] rounded-full ring-[3px] ring-background',
                        gone()
                          ? 'border border-dashed border-muted-foreground bg-background'
                          : 'bg-brand',
                      )}
                    />
                  </span>
                  <div class={cn(meta, 'flex flex-col justify-center py-1.5')}>
                    <span class="text-foreground">
                      {group().project ? `crosses to ${group().project}` : 'back in this project'}
                    </span>
                    <Show
                      when={!gone()}
                      fallback={<span class="text-warning">other end not reachable</span>}
                    >
                      <span>
                        {crossed() ? (group().machine ?? 'this machine') : 'same machine'}
                      </span>
                    </Show>
                  </div>
                </li>
              </Show>
              <li
                class={cn(
                  'flex flex-col',
                  group().project && !gone() && 'bg-muted/40',
                  group().project && 'pb-1.5',
                )}
              >
                <Show when={heads()}>
                  <div
                    class={cn('grid min-h-9 grid-cols-[1.75rem_minmax(0,1fr)]', props.pad)}
                    data-lineage-project={group().project ?? ''}
                  >
                    <span class="relative self-stretch">
                      <span
                        class={cn(
                          line,
                          'bottom-0',
                          at === 0 ? 'top-4' : 'top-0',
                          gone() && 'border-dashed',
                        )}
                      />
                      <span
                        class={cn(
                          'absolute top-[0.8125rem] left-[0.3125rem] size-[0.5625rem] rounded-[3px]',
                          group().project
                            ? gone()
                              ? 'bg-muted-foreground/50'
                              : 'bg-brand'
                            : 'bg-success',
                        )}
                      />
                    </span>
                    <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 pt-2 pb-1">
                      <b
                        class={cn(
                          'text-[0.75rem] font-semibold break-words',
                          gone() && 'text-muted-foreground',
                        )}
                      >
                        {group().project ?? place().name ?? 'This project'}
                      </b>
                      <Show when={gone()}>
                        <span class={cn(meta, 'inline-flex items-center gap-1 text-warning')}>
                          <WifiOff aria-hidden="true" class="size-3" />
                          {place().down === group().project ? 'offline' : `${place().down} offline`}
                        </span>
                        <span class={cn(meta, 'basis-full')}>
                          its steps open when {place().down} is back
                        </span>
                      </Show>
                      <Show when={place().href}>
                        {(href) => (
                          <Button
                            aria-label={`Open ${group().project} (lineage of Done #${props.item.id})`}
                            class={cn(link, 'ml-auto')}
                            render={(attrs) => (
                              <a {...attrs} href={href()} rel="noreferrer" target="_blank">
                                open
                                <ExternalLink class="ml-1 inline size-2.5 align-[-1px]" />
                              </a>
                            )}
                            size={null}
                            variant={null}
                          />
                        )}
                      </Show>
                    </div>
                  </div>
                </Show>
                <ol class="flex flex-col">
                  <For each={group().steps} keyed={false}>
                    {(step, index) => (
                      <StepRow
                        first={!heads() && index === 0}
                        item={props.item}
                        last={
                          at === props.groups.length - 1 &&
                          group()
                            .steps.slice(index + 1)
                            .every((later) => later.nested)
                        }
                        pad={props.pad}
                        place={place()}
                        step={step()}
                      />
                    )}
                  </For>
                </ol>
              </li>
            </>
          )
        }}
      </For>
    </ol>
  )
}

function Steps(props: { item: Item; groups: Group[]; remote: boolean; pad: string }) {
  return (
    <WithProjects remote={props.remote}>
      {(projects) => (
        <Chain groups={props.groups} item={props.item} pad={props.pad} projects={projects()} />
      )}
    </WithProjects>
  )
}

function Size(props: { count: number; groups: Group[]; derived: boolean }) {
  const crossing = () => props.groups.find((group) => group.project)?.project
  return (
    <>
      {plural(props.count, 'step')}
      <Show when={crossing()}>
        {(project) => <span class="text-brand"> · crosses to {project()}</span>}
      </Show>
      <Show when={props.derived}> · from this project's records</Show>
    </>
  )
}

export function LineageRail(props: { item: Item }) {
  const lineage = useLineage(() => props.item)
  const [side, setSide] = useRailSide()
  const width = createWidth(RAIL, () => (side() === 'right' ? 'left' : 'right'))
  const other = () => (side() === 'left' ? 'right' : 'left')
  return (
    <div
      class={cn(
        'relative hidden shrink-0 border-border/70 @[38rem]:flex',
        side() === 'left' ? 'order-first border-r' : 'border-l',
      )}
      data-rail-side={side()}
      style={width.style()}
    >
      <ResizeHandle label="Resize the lineage" width={width} />
      <aside
        aria-label={`Lineage of ${props.item.title}`}
        class="flex min-w-0 flex-1 flex-col overflow-y-auto pb-4"
        data-lineage-rail={props.item.id}
      >
        <header class="shrink-0 px-4 pt-3.5 pb-2">
          <div class="flex items-center gap-2">
            <h3 class="section-label">Lineage</h3>
            <VerbosityControl class="ml-auto" />
            <Button
              aria-label={`Move lineage to the ${other()}`}
              class="-mr-1 text-muted-foreground"
              onClick={() => setSide(other())}
              size="icon-xs"
              title={`Move lineage to the ${other()}`}
              variant="ghost"
            >
              <Show when={side() === 'left'} fallback={<PanelLeft />}>
                <PanelRight />
              </Show>
            </Button>
          </div>
          <Show when={lineage.count() > 0}>
            <p class={cn(meta, 'mt-0.5 text-muted-foreground/70')}>
              {plural(lineage.count(), 'step')}
              <Show when={lineage.derived()}> · from this project's records</Show>
            </p>
          </Show>
        </header>
        <Origin class="px-4" item={props.item} tail={lineage.count() > 0} />
        <Show
          when={lineage.count() > 0}
          fallback={
            <p class="px-4 pt-3 text-[0.8125rem] leading-5 text-muted-foreground">
              No chain recorded for this row.
            </p>
          }
        >
          <Steps groups={lineage.groups()} item={props.item} pad="px-4" remote={lineage.remote()} />
        </Show>
      </aside>
    </div>
  )
}

export function LineageFold(props: { item: Item; class?: string }) {
  const lineage = useLineage(() => props.item)
  return (
    <div class={cn('flex flex-col gap-3', props.class)}>
      <Origin item={props.item} />
      <Show when={lineage.count() > 0}>
        <Collapsible
          class="group/lineage overflow-hidden rounded-md border border-border/70"
          data-lineage-fold={props.item.id}
        >
          <CollapsibleTrigger
            aria-label={`Lineage of ${props.item.title}`}
            class="flex w-full items-baseline gap-1.5 rounded-md px-3 py-2 text-left section-label hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
          >
            <ChevronRight
              aria-hidden="true"
              class="size-3 shrink-0 self-center transition-transform group-data-open/lineage:rotate-90"
            />
            <span>
              Lineage
              <span class="text-muted-foreground/60">
                {' · '}
                <Size
                  count={lineage.count()}
                  derived={lineage.derived()}
                  groups={lineage.groups()}
                />
              </span>
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div class="border-t border-border/60 py-1">
              <Steps
                groups={lineage.groups()}
                item={props.item}
                pad="px-3"
                remote={lineage.remote()}
              />
              <VerbosityControl class="justify-end px-3 pt-1 pb-1.5" />
            </div>
          </CollapsibleContent>
        </Collapsible>
      </Show>
    </div>
  )
}
