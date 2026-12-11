import { ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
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
  ['new chapter', (definition) => definition.chapters ?? 'continue'],
  ['fast', (definition) => (definition.fast ? 'on' : 'off')],
  ['summaries', (definition) => (definition.summaries === false ? 'off' : 'on')],
]

export function overlayChanges(definition: Applied, base: Applied) {
  return {
    settings: settings.flatMap(([label, read]) =>
      read(definition) === read(base) ? [] : [{ label, from: read(base), to: read(definition) }],
    ),
    tools: {
      added: [...added(definition.tools, base.tools), ...added(definition.addTools, base.addTools)],
      removed: added(definition.denyTools, base.denyTools),
    },
    skills: {
      narrowsEverySkill: !!definition.skills && !base.skills,
      added: added(definition.skills, base.skills),
      removed: added(base.skills, definition.skills),
    },
    instructions: definition.instructions.startsWith(base.instructions)
      ? definition.instructions
          .slice(base.instructions.length)
          .replace(/^\s*## (Project|User) additions\n/, '')
          .trim()
      : '',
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

export function OverlayChanges(props: {
  definition: Applied
  base: Applied
  scope: string
  file: string
  over: string
}) {
  const changes = createMemo(() => overlayChanges(props.definition, props.base))
  const tools = () => changes().tools
  const skills = () => changes().skills
  const unchanged = () =>
    !changes().settings.length &&
    !tools().added.length &&
    !tools().removed.length &&
    !skills().narrowsEverySkill &&
    !skills().added.length &&
    !skills().removed.length
  const inherited = () => props.base.instructions.split('\n').length
  return (
    <div class="flex flex-col gap-4 font-mono text-[12px]">
      <section aria-label="Settings the overlay changes" class="flex flex-col gap-2">
        <h3 class="section-label">
          What the {props.scope} overlay changes
          <span class="text-muted-foreground/60"> · {props.file}</span>
        </h3>
        <Show
          when={!unchanged()}
          fallback={<p class="text-muted-foreground/80">Settings unchanged.</p>}
        >
          <dl class="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5">
            <For each={changes().settings}>
              {(setting) => (
                <Row label={setting.label}>
                  <span class="text-muted-foreground/70 line-through decoration-muted-foreground/40">
                    {setting.from}
                  </span>
                  <span class="text-muted-foreground/70">→</span>
                  <span>{setting.to}</span>
                </Row>
              )}
            </For>
            <Show when={tools().added.length || tools().removed.length}>
              <Row label="tools">
                <Names items={tools().added} sign="+" />
                <Names items={tools().removed} sign="−" />
              </Row>
            </Show>
            <Show
              when={skills().narrowsEverySkill || skills().added.length || skills().removed.length}
            >
              <Row label="skills">
                <Show
                  when={skills().narrowsEverySkill}
                  fallback={
                    <>
                      <Names items={skills().added} sign="+" />
                      <Names items={skills().removed} sign="−" />
                    </>
                  }
                >
                  <span class="text-muted-foreground/70 line-through decoration-muted-foreground/40">
                    every skill
                  </span>
                  <span class="text-muted-foreground/70">
                    → {skills().added.length ? 'only' : 'none'}
                  </span>
                  <Names items={skills().added} />
                </Show>
              </Row>
            </Show>
          </dl>
        </Show>
      </section>
      <section aria-label="Instructions the overlay adds" class="flex flex-col gap-2">
        <h3 class="section-label">Instructions</h3>
        <Collapsible class="group/inherited">
          <CollapsibleTrigger
            aria-label="Show inherited instructions"
            class="flex w-full items-center gap-1.5 rounded-sm py-0.5 text-left text-muted-foreground hover:text-foreground"
          >
            <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/inherited:rotate-90" />
            {inherited()} inherited line{inherited() === 1 ? '' : 's'}
            <span class="truncate text-muted-foreground/60">· {props.over}</span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre class="mt-1 border-l-2 border-border pl-3 text-[12px] leading-relaxed whitespace-pre-wrap text-muted-foreground/80">
              {props.base.instructions}
            </pre>
          </CollapsibleContent>
        </Collapsible>
        <Show
          when={changes().instructions}
          fallback={
            <p class="text-muted-foreground/80">
              Instructions unchanged: this overlay adds no text.
            </p>
          }
        >
          <pre class="border-l-2 border-success/60 bg-success/5 py-2 pr-2 pl-3 text-[12.5px] leading-relaxed whitespace-pre-wrap">
            {changes().instructions}
          </pre>
        </Show>
      </section>
    </div>
  )
}
