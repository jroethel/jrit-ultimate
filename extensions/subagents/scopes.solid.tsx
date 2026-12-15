import { ChevronRight, CircleHelp } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { Show, untrack } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { useExtensionUiState } from '@/sdk/solid'
import type { FamilyView } from '../models/refs.ts'
import { overlayScope, Tag } from './definitions.solid.tsx'
import type { Definition, Discovery } from './refs.ts'

export const SCOPES = [
  { id: 'builtin', label: 'Built-in', where: 'ships with Ultimate' },
  { id: 'user', label: 'User', where: 'every project · your settings, recent' },
  {
    id: 'project',
    label: 'Project',
    where: 'this project · its saves, team settings',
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
  const top = family.setIn.at(-1)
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
  builtin: {
    label: 'built-in',
    title: "Built-in: the Ultimate clone's agents/",
  },
  user: { label: 'user', title: 'User: ~/.ultimate/agents/, in every project' },
  project: {
    label: 'project',
    title: "Project: this project's .ultimate/agents/",
  },
} as const

export function AgentScopeTags(props: { definition: Definition; discovery: Discovery }) {
  const overlay = () => overlayScope(props.definition.overlays, props.discovery)
  return (
    <>
      <span title={AGENT_SCOPE[props.definition.source].title}>
        <Tag
          class={
            props.definition.source === 'builtin'
              ? 'border-dashed text-muted-foreground/60'
              : undefined
          }
        >
          {AGENT_SCOPE[props.definition.source].label}
        </Tag>
      </span>
      <Show when={overlay()}>
        {(scope) => (
          <span title={`Override files change it:\n${props.definition.overlays?.join('\n')}`}>
            <Tag>{scope()} override</Tag>
          </span>
        )}
      </Show>
    </>
  )
}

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
        <HelpPart title="Saving">
          <ul class="grid list-disc gap-0.5 pl-4 text-muted-foreground marker:text-muted-foreground/50">
            <li>
              Saving here (edit, + Family, moving a feature) writes this project's families. The
              first save ever is also recent.
            </li>
            <li>User and team families: edit those files. To remove one, delete it there.</li>
          </ul>
        </HelpPart>
        <HelpPart title="Agent definitions">
          <ul class="grid list-disc gap-0.5 pl-4 text-muted-foreground marker:text-muted-foreground/50">
            <li>
              Three scopes: built-in (the Ultimate clone's <code>agents/</code>
              ), user (<code>~/.ultimate/agents/</code>, every project), project (
              <code>.ultimate/agents/</code>).
            </li>
            <li>A later scope wins by name. Editing a built-in writes an override file.</li>
            <li>
              The move menu writes <code>family: X</code> into the file that applies: a built-in
              gets an override in the project when its setup is trusted, else in your user folder; a
              user definition stays in your user folder.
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
