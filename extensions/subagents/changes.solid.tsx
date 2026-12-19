import { ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { diffLines } from 'diff'
import { createMemo, For, Show } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { cn } from '@/sdk/solid'
import { DEFAULT_FAMILY } from '../../lib/families.shared.ts'
import type { Shown } from './refs.ts'

type Applied = NonNullable<Shown['definition']>

const added = (now: string[] = [], before: string[] = []) =>
  now.filter((item) => !before.includes(item))
const runsOn = (definition: Applied) =>
  definition.model
    ? `${definition.model.provider}/${definition.model.modelId}`
    : `${definition.family ?? DEFAULT_FAMILY} family`
const settings: [label: string, read: (definition: Applied) => string][] = [
  ['description', (definition) => definition.description],
  ['runs on', runsOn],
  ['thinking', (definition) => definition.thinking ?? 'inherit'],
  ['isolate', (definition) => definition.isolate ?? 'none'],
  ['standing', (definition) => (definition.resident ? 'yes' : 'no')],
  ['fast', (definition) => (definition.fast ? 'on' : 'off')],
  ['summaries', (definition) => (definition.summaries === false ? 'off' : 'on')],
]

function listChange(now: string[] | undefined, before: string[] | undefined) {
  return {
    narrows: !!now && !before,
    widens: !now && !!before,
    added: added(now, before),
    removed: now ? added(before, now) : [],
  }
}

export function definitionChanges(definition: Applied, base: Applied) {
  const tools = listChange(definition.tools, base.tools)
  const appended = definition.instructions.startsWith(base.instructions)
  return {
    settings: settings.flatMap(([label, read]) =>
      read(definition) === read(base) ? [] : [{ label, from: read(base), to: read(definition) }],
    ),
    tools: {
      ...tools,
      added: [
        ...tools.added,
        ...added(definition.addTools, base.addTools),
        ...(definition.tools ? [] : added(base.denyTools, definition.denyTools)),
      ],
      removed: [...tools.removed, ...added(definition.denyTools, base.denyTools)],
    },
    skills: listChange(definition.skills, base.skills),
    appended: appended
      ? definition.instructions
          .slice(base.instructions.length)
          .replace(/^\s*## (Project|User) additions\n/, '')
          .trim()
      : undefined,
    rewritten: appended ? undefined : diffLines(base.instructions, definition.instructions),
  }
}

function Names(props: { items: string[]; sign?: '+' | '−' }) {
  return (
    <For each={props.items}>
      {(item) => (
        <span
          class={cn(
            'rounded-sm border px-1 leading-4.5',
            props.sign === '+' && 'border-success/40 text-success',
            props.sign === '−' && 'border-error/40 text-error',
            !props.sign && 'border-border/80',
          )}
        >
          {props.sign ? `${props.sign} ${item}` : item}
        </span>
      )}
    </For>
  )
}

function Row(props: { label: string; children: JSX.Element }) {
  return (
    <>
      <dt class="pt-px text-muted-foreground">{props.label}</dt>
      <dd class="flex min-w-0 flex-wrap items-center gap-1">{props.children}</dd>
    </>
  )
}

const Struck = (props: { children: JSX.Element }) => (
  <span class="text-muted-foreground/70 line-through decoration-muted-foreground/40">
    {props.children}
  </span>
)

function ListRow(props: { label: string; every: string; change: ReturnType<typeof listChange> }) {
  return (
    <Show
      when={
        props.change.narrows ||
        props.change.widens ||
        props.change.added.length ||
        props.change.removed.length
      }
    >
      <Row label={props.label}>
        <Show
          when={props.change.narrows}
          fallback={
            <>
              <Show when={props.change.widens}>
                <Struck>only a list</Struck>
                <span class="text-muted-foreground/70">→ {props.every}</span>
              </Show>
              <Names items={props.change.added} sign="+" />
              <Names items={props.change.removed} sign="−" />
            </>
          }
        >
          <Struck>{props.every}</Struck>
          <span class="text-muted-foreground/70">
            → {props.change.added.length ? 'only' : 'none'}
          </span>
          <Names items={props.change.added} />
        </Show>
      </Row>
    </Show>
  )
}

export function DefinitionChanges(props: {
  definition: Applied
  base: Applied
  top: string
  under: string
  file: string
}) {
  const changes = createMemo(() => definitionChanges(props.definition, props.base))
  const unchanged = () =>
    !changes().settings.length &&
    !changes().tools.narrows &&
    !changes().tools.widens &&
    !changes().tools.added.length &&
    !changes().tools.removed.length &&
    !changes().skills.narrows &&
    !changes().skills.widens &&
    !changes().skills.added.length &&
    !changes().skills.removed.length
  const inherited = () => props.base.instructions.split('\n').length
  return (
    <div class="flex flex-col gap-4 font-mono text-[0.75rem]">
      <section aria-label="Settings it changes" class="flex flex-col gap-2">
        <h3 class="section-label">
          What the {props.top} changes
          <span class="normal-case text-muted-foreground/60"> · over {props.under}</span>
        </h3>
        <p class="truncate text-[0.6875rem] text-muted-foreground/70">{props.file}</p>
        <Show
          when={!unchanged()}
          fallback={<p class="text-muted-foreground/80">Settings unchanged.</p>}
        >
          <dl class="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5">
            <For each={changes().settings}>
              {(setting) => (
                <Row label={setting.label}>
                  <Struck>{setting.from}</Struck>
                  <span class="text-muted-foreground/70">→</span>
                  <span>{setting.to}</span>
                </Row>
              )}
            </For>
            <ListRow change={changes().tools} every="every tool" label="tools" />
            <ListRow change={changes().skills} every="every skill" label="skills" />
          </dl>
        </Show>
      </section>
      <section aria-label="Instructions it changes" class="flex flex-col gap-2">
        <h3 class="section-label">Instructions</h3>
        <Show
          when={changes().rewritten}
          fallback={
            <>
              <Collapsible class="group/inherited">
                <CollapsibleTrigger
                  aria-label="Show inherited instructions"
                  class="flex w-full items-center gap-1.5 rounded-sm py-0.5 text-left text-muted-foreground hover:text-foreground"
                >
                  <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/inherited:rotate-90" />
                  {inherited()} inherited line{inherited() === 1 ? '' : 's'}
                  <span class="truncate text-muted-foreground/60">· {props.under}</span>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <pre class="mt-1 border-l-2 border-border pl-3 leading-relaxed whitespace-pre-wrap text-muted-foreground/80">
                    {props.base.instructions}
                  </pre>
                </CollapsibleContent>
              </Collapsible>
              <Show
                when={changes().appended}
                fallback={<p class="text-muted-foreground/80">Instructions unchanged.</p>}
              >
                <pre class="border-l-2 border-success/60 bg-success/5 py-2 pr-2 pl-3 text-[0.7813rem] leading-relaxed whitespace-pre-wrap">
                  {changes().appended}
                </pre>
              </Show>
            </>
          }
        >
          {(parts) => (
            <pre class="leading-relaxed whitespace-pre-wrap">
              <For each={parts()}>
                {(part) => (
                  <Show
                    when={part.added || part.removed}
                    fallback={
                      <span class="block border-l-2 border-transparent pl-3 text-muted-foreground/60">
                        {part.count > 6 ? `… ${part.count} unchanged lines\n` : part.value}
                      </span>
                    }
                  >
                    <span
                      class={cn(
                        'block border-l-2 pl-3',
                        part.added
                          ? 'border-success/60 bg-success/5'
                          : 'border-error/60 bg-error/5 text-muted-foreground line-through decoration-error/40',
                      )}
                    >
                      {part.value}
                    </span>
                  </Show>
                )}
              </For>
            </pre>
          )}
        </Show>
      </section>
    </div>
  )
}
