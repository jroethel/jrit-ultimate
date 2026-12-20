import { ChevronRight, CircleHelp } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { For, Show, untrack } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { cn, useExtensionUiState } from '@/sdk/solid'
import { IMAGE_FAMILY_NOTE } from '../../lib/families.shared.ts'
import type { FamilyView } from '../models/refs.ts'
import { Tag } from './definitions.solid.tsx'
import type { Definition, Discovery } from './refs.ts'

export const SCOPES = [
  { id: 'builtin', label: 'Built-in', where: 'ships with Ultimate' },
  { id: 'user', label: 'User', where: 'every project · your Macs via home push' },
  {
    id: 'project',
    label: 'This project',
    where: 'this project only · yours, or the team settings',
  },
] as const
type ScopeId = (typeof SCOPES)[number]['id']
type Layer = FamilyView['setIn'][number]

const LAYER_LABEL: Record<Layer, string> = {
  user: 'your settings',
  recent: 'recent',
  team: 'team settings',
  project: "this project's save",
}

export function familyScope(family: FamilyView): ScopeId {
  const top = family.modelIn ?? (family.builtin ? undefined : family.setIn.at(-1))
  return top === undefined ? 'builtin' : top === 'user' || top === 'recent' ? 'user' : 'project'
}

const markClass =
  'shrink-0 rounded-sm border border-border/80 px-0.5 text-[0.5938rem] leading-3.5 text-muted-foreground'

export function LayerMarks(props: { family: FamilyView }) {
  return (
    <>
      <Show when={props.family.setIn.includes('recent')}>
        <span
          class={markClass}
          title="R: from recent, the first families you saved. Every project without its own save starts from them."
        >
          R
        </span>
      </Show>
      <Show when={props.family.setIn.includes('team')}>
        <span
          class={markClass}
          title="T: from team, modelFamilies in the project's committed .ultimate/settings.json."
        >
          T
        </span>
      </Show>
    </>
  )
}

export function KindMark(props: { family: FamilyView }) {
  return (
    <Show when={props.family.kind}>
      {(kind) => (
        <span class={markClass} title={IMAGE_FAMILY_NOTE}>
          {kind()}
        </span>
      )}
    </Show>
  )
}

export function layerNote(family: FamilyView) {
  return family.setIn.length > 1
    ? `set in ${family.setIn.map((layer) => LAYER_LABEL[layer]).join(', then ')}`
    : undefined
}

export function ScopeSection(props: {
  scope: (typeof SCOPES)[number]
  count: number
  children: JSX.Element
}) {
  const open = useExtensionUiState(`scope.${untrack(() => props.scope.id)}`, true)
  return (
    <Collapsible bind={open} class="pt-2">
      <CollapsibleTrigger
        aria-label={`${props.scope.label} families`}
        class="group/scope flex w-full items-center gap-1 px-3 py-1 section-label outline-none hover:text-foreground focus-visible:text-foreground"
      >
        <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/scope:rotate-90" />
        <span class="text-foreground/80">{props.scope.label}</span>
        <span class="text-muted-foreground/60">· {props.count}</span>
        <span class="ml-auto truncate pl-2 text-[0.6563rem] text-muted-foreground/50 normal-case">
          {props.scope.where}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent class="pb-1">
        <Show
          when={props.count}
          fallback={
            <p class="py-1 pl-7 font-mono text-[0.6563rem] text-muted-foreground/50">
              no families set here
            </p>
          }
        >
          {props.children}
        </Show>
      </CollapsibleContent>
    </Collapsible>
  )
}

const AGENT_SCOPE = {
  builtin: "the Ultimate clone's agents/",
  user: '~/.ultimate/agents/, in every project, your Macs via home push',
  project: "this project's .ultimate/agents/, the team via git",
} as const

export function AgentScopeTags(props: { definition: Definition; discovery: Discovery }) {
  const layers = () =>
    props.definition.layers ?? [
      { source: props.definition.source, path: props.definition.path, role: 'applies' as const },
    ]
  return (
    <span
      class="flex shrink-0 items-center gap-0.5"
      title={layers()
        .map((layer) => `${layer.source} ${ROLE[layer.role]}: ${layer.path}`)
        .join('\n')}
    >
      <For each={layers()} keyed={(layer) => layer.path}>
        {(layer, index) => (
          <>
            <Show when={index() > 0}>
              <span class="text-[0.5938rem] text-muted-foreground/40">›</span>
            </Show>
            <span title={`${layer().source}: ${AGENT_SCOPE[layer().source]}`}>
              <Tag
                class={cn(
                  layer().role === 'hidden' &&
                    'border-dashed text-muted-foreground/50 line-through',
                  layer().role === 'override' && 'border-dashed',
                  layer().role === 'applies' && 'border-foreground/30 text-foreground/80',
                )}
              >
                {sourceLabel(layer().source)}
                {layer().role === 'override' ? ' override' : ''}
              </Tag>
            </span>
          </>
        )}
      </For>
    </span>
  )
}

const ROLE = {
  applies: 'applies',
  override: 'override, merged over it',
  hidden: 'hidden by a later copy',
}
const sourceLabel = (source: Definition['source']) => (source === 'builtin' ? 'built-in' : source)

export function LayersHelp() {
  return (
    <Popover>
      <PopoverTrigger
        aria-label="How families and agents are layered"
        class="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-open:bg-accent data-open:text-foreground"
        title="Where families and agents come from"
      >
        <CircleHelp class="size-3.5" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Where families and agents come from"
        class="grid w-88 gap-3 p-3 text-[0.75rem] leading-snug"
      >
        <HelpPart title="Families merge field by field">
          <p class="text-muted-foreground">
            Model, thinking and color each come from the last layer that sets them:
          </p>
          <ol class="grid gap-0.5 pt-1">
            <HelpLayer name="built-in">ships with Ultimate</HelpLayer>
            <HelpLayer name="user">
              <code>modelFamilies</code> in <code>~/.ultimate/settings.json</code>, every project
            </HelpLayer>
            <HelpLayer mark="R" name="recent">
              your first save; the start for projects without their own
            </HelpLayer>
            <HelpLayer mark="T" name="team">
              <code>modelFamilies</code> in the project's <code>.ultimate/settings.json</code>
            </HelpLayer>
            <HelpLayer name="project">
              this project's saves, in <code>~/.ultimate/model-families.json</code>
            </HelpLayer>
          </ol>
          <p class="pt-1 text-muted-foreground">
            Once this project has its own save, it replaces recent and applies over team.
          </p>
        </HelpPart>
        <HelpPart title="Where a family lives">
          <ul class="grid list-disc gap-0.5 pl-4 text-muted-foreground marker:text-muted-foreground/50">
            <li>
              A family sits under the layer that sets its model; color or thinking alone don't move
              it.
            </li>
            <li>
              Saving here writes this project's families, only for you. Move in a family's editor
              puts it in user (every project) or the repo, back too.
            </li>
            <li>
              A family moved to the repo changes its settings file and waits for your commit; then
              it applies to everyone who uses the repo.
            </li>
          </ul>
        </HelpPart>
        <HelpPart title="Agent definitions">
          <ul class="grid list-disc gap-0.5 pl-4 text-muted-foreground marker:text-muted-foreground/50">
            <li>
              A row shows every file of its name: the one that applies, overrides merged over it,
              and struck-through copies it hides.
            </li>
            <li>
              Saving a built-in writes an override with only your changes, so later built-in updates
              still reach it.
            </li>
            <li>
              scope on a row moves its file to user or project, or removes it, and says first what
              it writes and removes. family on a row changes the model family.
            </li>
          </ul>
        </HelpPart>
      </PopoverContent>
    </Popover>
  )
}

function HelpPart(props: { title: string; children: JSX.Element }) {
  return (
    <section class="grid gap-1 [&_code]:font-mono [&_code]:text-[0.6875rem] [&_code]:text-foreground/85">
      <h3 class="section-label text-foreground/85">{props.title}</h3>
      {props.children}
    </section>
  )
}

function HelpLayer(props: { name: string; mark?: string; children: JSX.Element }) {
  return (
    <li class="grid grid-cols-[4.5rem_1fr] gap-2">
      <span class="font-mono text-[0.6875rem] text-foreground/85">
        {props.name}
        <Show when={props.mark}>
          <span class="text-muted-foreground/70"> {props.mark}</span>
        </Show>
      </span>
      <span class="text-muted-foreground">{props.children}</span>
    </li>
  )
}
