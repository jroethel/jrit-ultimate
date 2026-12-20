import { Bot, Check, Pin, Plus, Sparkles } from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import type { JSX } from '@solidjs/web'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import {
  ROOT,
  cn,
  errorMessage,
  notify,
  Provided,
  shortenPath,
  useAction,
  useDialog,
  useProvided,
  useSystem,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import { DEFAULT_FAMILY, familyColor, familyTitle } from '../../lib/families.shared.ts'
import {
  AddFamily,
  FamilyDot,
  FamilyPopover,
  HiddenFamilies,
  modelIdOf,
  moveFeature,
  runsOn,
  useFamilies,
} from '../models/ui.solid.tsx'
import type { FamiliesView, FamilyUser, FamilyView } from '../models/refs.ts'
import {
  definitionDialog,
  moveDefinition,
  parseError,
  Tag,
  useOpenDefinition,
} from './definitions.solid.tsx'
import { DefinitionsAction } from './refs.ts'
import { AgentRowNote, AgentsTop } from './row-note.web.ts'
import type { Definition, Discovery } from './refs.ts'
import { ScopeMove } from './scope-move.solid.tsx'
import {
  AgentScopeTags,
  familyScope,
  KindMark,
  LayerMarks,
  layerNote,
  LayersHelp,
  SCOPES,
  ScopeSection,
} from './scopes.solid.tsx'

export function AgentsSummary() {
  const families = useFamilies()
  const defaultModel = () => {
    const family = families()?.families.find((item) => item.name === DEFAULT_FAMILY)
    const model = family && runsOn(family)
    return model ? modelIdOf(model) : undefined
  }
  return (
    <Show when={families()}>
      {(view) => (
        <>
          {view().families.filter((family) => !family.alias).length} families
          <Show when={defaultModel()}>{(model) => <> · default {model()}</>}</Show>
        </>
      )}
    </Show>
  )
}

export function Agents() {
  const families = useFamilies()
  const [editing] = useDialog(definitionDialog)
  const system = useSystem()
  const { data, refetch } = useAction(DefinitionsAction, null, {
    conversation: ROOT,
    on: () => [editing(), system()?.code.sha, system()?.project.settings],
    focus: true,
  })
  const show = useOpenDefinition()
  const [wrote, setWrote] = createSignal<string>()
  const definitions = () => data()?.definitions ?? []
  const errors = () => data()?.errors ?? []
  const carrierOf = (name: string | undefined) =>
    families()?.families.find((family) => family.name === name)?.alias ?? name
  const byFamily = createMemo(() =>
    Map.groupBy(definitions(), (item) => carrierOf(item.runs?.family)),
  )
  const byScope = createMemo(() =>
    Map.groupBy(families()?.families.filter((family) => !family.alias) ?? [], familyScope),
  )
  const featuresByFamily = createMemo(() =>
    Map.groupBy(families()?.users.filter((item) => item.kind === 'feature') ?? [], (item) =>
      carrierOf(item.family),
    ),
  )

  async function moveAgent(definition: Definition, family: string) {
    const discovery = data()
    if (!discovery) return
    try {
      const path = await moveDefinition(definition.name, family, discovery)
      setWrote(
        `${definition.name} → ${familyTitle(family)} · ${shortenPath(path, { cwd: system()?.project.root, home: system()?.machine.home })}`,
      )
      await refetch()
    } catch (failure) {
      notify({ level: 'error', message: errorMessage(failure) })
    }
  }
  async function movedAgent(text: string) {
    const writer = writerNow()
    await refetch()
    writingAs(writer, () => setWrote(text))
  }
  async function moveFeatureTo(id: string, family: string) {
    const view = families()
    if (!view) return
    try {
      await moveFeature(view, id, family)
      setWrote(undefined)
    } catch (failure) {
      notify({ level: 'error', message: errorMessage(failure) })
    }
  }

  return (
    <Show when={data() && families()}>
      {(view) => (
        <div class="py-2" data-agents-overview>
          <Provided point={AgentsTop} input={{}} />
          <div class="flex items-center gap-2 px-3 pb-2 section-label">
            <span>
              {definitions().length} {definitions().length === 1 ? 'agent' : 'agents'}
              <Show when={errors().length > 0}>
                <span class="text-error"> · {errors().length} invalid</span>
              </Show>
            </span>
            <span class="ml-auto flex items-center gap-2 text-muted-foreground/70">
              <LayersHelp />
              <AddFamily view={view()} />
              <Button
                aria-label="New agent definition"
                class="h-5 gap-1 px-1.5 font-mono text-[0.6875rem] text-muted-foreground hover:text-foreground"
                onClick={() => show('')}
                size="xs"
                title="New agent definition"
                variant="ghost"
              >
                <Plus class="size-3" /> Agent
              </Button>
            </span>
          </div>
          <For each={view().errors}>
            {(problem) => (
              <p class="px-3 pb-2 font-mono text-[0.6875rem] leading-snug text-error">{problem}</p>
            )}
          </For>
          <Show when={wrote()}>
            {(text) => (
              <p
                class="truncate px-3 pb-2 font-mono text-[0.6563rem] text-muted-foreground"
                title={text()}
              >
                <span class="text-success">saved</span> {text()}
              </p>
            )}
          </Show>
          <For each={SCOPES} keyed={(scope) => scope.id}>
            {(scope) => (
              <ScopeSection count={byScope().get(scope().id)?.length ?? 0} scope={scope()}>
                <For each={byScope().get(scope().id) ?? []} keyed={(family) => family.name}>
                  {(family) => (
                    <FamilyGroup
                      agents={byFamily().get(family().name) ?? []}
                      discovery={data()!}
                      family={family()}
                      features={featuresByFamily().get(family().name) ?? []}
                      onCloneAgent={(definition) => show(definition.name, true)}
                      onMoveAgent={moveAgent}
                      onMovedAgent={movedAgent}
                      onMoveFeature={moveFeatureTo}
                      onOpen={show}
                      view={view()}
                    />
                  )}
                </For>
              </ScopeSection>
            )}
          </For>
          <Show when={byFamily().has(undefined) || featuresByFamily().has(undefined)}>
            <FamilyGroup
              agents={byFamily().get(undefined) ?? []}
              discovery={data()!}
              features={featuresByFamily().get(undefined) ?? []}
              onCloneAgent={(definition) => show(definition.name, true)}
              onMoveAgent={moveAgent}
              onMovedAgent={movedAgent}
              onMoveFeature={moveFeatureTo}
              onOpen={show}
              view={view()}
            />
          </Show>
          <Show when={errors().length > 0}>
            <section class="pt-3">
              <For each={errors()} keyed={(error) => error.path}>
                {(error) => (
                  <Button
                    aria-label={`Repair ${error().source} ${error().name} definition file`}
                    class="block w-full px-3 py-1 text-left font-normal whitespace-normal transition-colors hover:bg-accent/50"
                    onClick={() => show(error().name)}
                    size={null}
                    title={error().path}
                    variant={null}
                  >
                    <div class="flex min-w-0 items-center gap-1.5 font-mono text-[0.7188rem] text-error">
                      <Bot class="size-3.5 shrink-0" />
                      <span class="shrink-0">{error().name}</span>
                      <Tag>{error().source}</Tag>
                    </div>
                    <p class="line-clamp-3 pl-5 font-mono text-[0.6875rem] leading-snug break-words whitespace-pre-wrap text-error/80">
                      {parseError(error().error)}
                    </p>
                  </Button>
                )}
              </For>
            </section>
          </Show>
          <Show when={!definitions().length && !errors().length}>
            <p class="px-3 pt-3 font-sans text-[0.75rem] leading-relaxed text-muted-foreground/70">
              No definitions yet: add one with Agent, or Markdown files in{' '}
              <code class="font-mono">.ultimate/agents/</code>
            </p>
          </Show>
        </div>
      )}
    </Show>
  )
}

function FamilyGroup(props: {
  family?: FamilyView
  view: FamiliesView
  discovery: Discovery
  agents: Definition[]
  features: FamilyUser[]
  onOpen: (name: string) => void
  onMoveAgent: (definition: Definition, to: string) => Promise<void>
  onCloneAgent: (definition: Definition) => void
  onMovedAgent: (text: string) => void
  onMoveFeature: (id: string, to: string) => Promise<void>
}) {
  return (
    <section class="pt-3 first-of-type:pt-1">
      <Show
        when={props.family}
        fallback={
          <div class="flex items-center gap-1.5 px-3 pb-0.5 font-mono text-[0.7188rem] text-muted-foreground">
            <Pin class="size-3" /> Own model
            <span class="text-[0.6563rem] text-muted-foreground/60">· no family</span>
          </div>
        }
      >
        {(family) => {
          const model = () => runsOn(family())
          const thinking = () => family().thinking ?? family().followsThinking
          const note = () => layerNote(family())
          return (
            <>
              <FamilyPopover
                class="group/family flex w-full min-w-0 items-center gap-1.5 px-3 py-1 text-left font-mono text-[0.7188rem] transition-colors hover:bg-accent/50 data-open:bg-accent/50"
                family={family()}
                view={props.view}
              >
                <FamilyDot color={family().color} />
                <span class="shrink-0 font-medium" style={{ color: familyColor(family().color) }}>
                  {familyTitle(family().name)}
                </span>
                <KindMark family={family()} />
                <LayerMarks family={family()} />
                <span class="min-w-0 truncate text-muted-foreground">
                  <Show
                    when={family().order?.length}
                    fallback={
                      <>
                        {model() ? modelIdOf(model()!) : 'no model'}
                        <Show when={thinking()}>
                          <span class="text-muted-foreground/70"> · {thinking()}</span>
                        </Show>
                      </>
                    }
                  >
                    <For each={family().order}>
                      {(entry, index) => (
                        <>
                          <Show when={index() > 0}>
                            <span class="text-muted-foreground/50"> → </span>
                          </Show>
                          {modelIdOf(entry.model)}
                          <Show when={entry.thinking}>
                            <span class="text-muted-foreground/70"> ({entry.thinking})</span>
                          </Show>
                        </>
                      )}
                    </For>
                  </Show>
                  <Show when={family().aliases?.length}>
                    <span class="text-muted-foreground/60">
                      {' '}
                      · also {family().aliases!.join(', ')}
                    </span>
                  </Show>
                </span>
                <span class="ml-auto shrink-0 pl-2 text-[0.6563rem] text-muted-foreground/60 opacity-0 transition-opacity group-hover/family:opacity-100">
                  edit
                </span>
              </FamilyPopover>
              <Show when={note()}>
                {(text) => (
                  <p
                    class="truncate pr-3 pb-0.5 pl-6.5 font-mono text-[0.6563rem] text-muted-foreground/60"
                    title={text()}
                  >
                    {text()}
                  </p>
                )}
              </Show>
            </>
          )
        }}
      </Show>
      <div
        class={props.family ? 'ml-[1.0625rem] border-l' : undefined}
        style={{
          'border-color': props.family ? `${familyColor(props.family.color)}40` : undefined,
        }}
      >
        <For each={props.agents} keyed={(definition) => definition.path}>
          {(definition) => (
            <AgentRow
              definition={definition()}
              discovery={props.discovery}
              family={props.family}
              onClone={() => props.onCloneAgent(definition())}
              onMove={(to) => props.onMoveAgent(definition(), to)}
              onMovedScope={props.onMovedAgent}
              onOpen={() => props.onOpen(definition().name)}
              view={props.view}
            />
          )}
        </For>
        <For each={props.features} keyed={(feature) => feature.id}>
          {(feature) => (
            <Row
              description={feature().description}
              icon={Sparkles}
              label={feature().label}
              meta={!props.family && feature().pinned && modelIdOf(feature().pinned!)}
              move={
                <MoveMenu
                  current={props.family?.name}
                  disabled={!!feature().project}
                  label={feature().label}
                  row="feature"
                  onMove={(to) => props.onMoveFeature(feature().id, to)}
                  view={props.view}
                />
              }
              note={
                <Show
                  when={
                    feature().project
                      ? "The project's settings decide its family"
                      : feature().pinnedIn
                  }
                >
                  {(why) => (
                    <p class="truncate pl-4.5 font-mono text-[0.6563rem] text-muted-foreground/60">
                      {why()}
                    </p>
                  )}
                </Show>
              }
            />
          )}
        </For>
        <Show when={!props.agents.length && !props.features.length}>
          <p class="py-1 pl-2.5 font-mono text-[0.6563rem] text-muted-foreground/50">
            {props.family?.kind
              ? 'models.generateImages uses it, and the agents that call it'
              : 'nothing runs on it'}
          </p>
        </Show>
      </div>
    </section>
  )
}

function AgentRow(props: {
  definition: Definition
  discovery: Discovery
  family?: FamilyView
  view: FamiliesView
  onOpen: () => void
  onMove: (family: string) => Promise<void>
  onClone: () => void
  onMovedScope: (text: string) => void
}) {
  const definition = () => props.definition
  const thinking = () => definition().runs?.thinking ?? definition().thinking
  const familyThinking = () => props.family?.thinking ?? props.family?.followsThinking
  return (
    <Row
      description={definition().description}
      icon={Bot}
      label={definition().name}
      note={
        <Provided
          point={AgentRowNote}
          input={{ agent: definition().name, family: props.family?.name }}
        />
      }
      meta={
        <>
          {!props.family && definition().model && modelIdOf(`/${definition().model?.modelId}`)}
          <Show when={thinking() && thinking() !== familyThinking()}>
            <span> · {thinking()}</span>
          </Show>
        </>
      }
      move={
        <span class="flex items-center gap-0.5">
          <Button
            aria-label={`Clone agent ${definition().name}`}
            class={rowAction}
            onClick={() => props.onClone()}
            size={null}
            title={`Start a new agent from ${definition().name}: name it, choose where it lives, then save`}
            variant={null}
          >
            clone
          </Button>
          <ScopeMove
            definition={definition()}
            discovery={props.discovery}
            onMoved={props.onMovedScope}
          />
          <MoveMenu
            current={props.family?.name}
            label={definition().name}
            row="agent"
            onMove={props.onMove}
            view={props.view}
          />
        </span>
      }
      onOpen={props.onOpen}
      openTitle={[
        definition().path,
        definition().model && `pins ${definition().model?.provider}/${definition().model?.modelId}`,
        `tools: ${definition().tools?.join(', ') ?? 'inherited'}`,
      ]
        .filter(Boolean)
        .join('\n')}
      tags={
        <>
          <AgentScopeTags definition={definition()} discovery={props.discovery} />
          <Show when={definition().isolate === 'worktree'}>
            <Tag>worktree</Tag>
          </Show>
        </>
      }
    />
  )
}

function Row(props: {
  icon: typeof Bot
  label: string
  description: string
  note?: JSX.Element
  tags?: JSX.Element
  meta?: JSX.Element
  move: JSX.Element
  onOpen?: () => void
  openTitle?: string
}) {
  const body = (
    <>
      <div class="flex min-w-0 items-center gap-1.5 font-mono text-[0.7188rem]">
        <Dynamic component={props.icon} class="size-3 shrink-0 text-muted-foreground/70" />
        <span class="shrink-0 text-foreground/85">{props.label}</span>
        {props.tags}
        <Show when={props.meta}>
          <span class="min-w-0 truncate text-[0.6563rem] text-muted-foreground/70">
            {props.meta}
          </span>
        </Show>
      </div>
      <p class="line-clamp-1 pl-4.5 font-sans text-[0.7188rem] leading-snug text-muted-foreground/80">
        {props.description}
      </p>
      {props.note}
    </>
  )
  return (
    <div class="group/row flex min-w-0 items-start transition-colors hover:bg-accent/40">
      <Show when={props.onOpen} fallback={<div class="min-w-0 flex-1 py-1 pl-2.5">{body}</div>}>
        {(open) => (
          <Button
            aria-label={`Configure ${props.label} agent definition`}
            class="block min-w-0 flex-1 py-1 pl-2.5 text-left font-normal"
            onClick={() => open()()}
            title={props.openTitle}
            size={null}
            variant={null}
          >
            {body}
          </Button>
        )}
      </Show>
      <div class="shrink-0 pt-1 pr-2">{props.move}</div>
    </div>
  )
}

const rowAction =
  'flex h-5 items-center gap-1 rounded px-1 font-mono text-[0.6563rem] text-muted-foreground/35 transition-colors group-hover/row:text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:text-muted-foreground disabled:pointer-events-none data-open:bg-accent data-open:text-foreground pointer-coarse:text-muted-foreground'

function MoveMenu(props: {
  current?: string
  view: FamiliesView
  label: string
  row: 'agent' | 'feature'
  disabled?: boolean
  onMove: (family: string) => Promise<void>
}) {
  const family = () => props.view.families.find((item) => item.name === props.current)
  const hidden = useProvided(HiddenFamilies, () => null)
  return (
    <DropdownMenu onAction={(value) => (value === props.current ? undefined : props.onMove(value))}>
      <DropdownMenuTrigger
        aria-label={`Move ${props.row} ${props.label} to another family`}
        class={rowAction}
        disabled={props.disabled}
        title={props.disabled ? "The project's settings decide it" : 'Run it on another family'}
      >
        family
        <Show when={family()} fallback={<Pin class="size-2.5" />}>
          {(item) => <FamilyDot class="size-1.5" color={item().color} />}
        </Show>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="w-64 font-mono">
        <DropdownMenuGroup>
          <DropdownMenuLabel class="section-label">Run {props.label} on</DropdownMenuLabel>
          <For
            each={props.view.families.filter(
              (item) =>
                item.name === props.current ||
                (!item.alias && !item.kind && !hidden()?.has(item.name)),
            )}
            keyed={(item) => item.name}
          >
            {(item) => (
              <DropdownMenuItem
                aria-label={`Assign ${props.row} ${props.label} to the ${familyTitle(item().name)} family`}
                class="gap-2 py-1 text-[0.75rem]"
                value={item().name}
              >
                <Check
                  class={cn('size-3.5', item().name === props.current ? 'text-brand' : 'opacity-0')}
                />
                <FamilyDot color={item().color} />
                <span style={{ color: familyColor(item().color) }}>
                  {familyTitle(item().name)}
                </span>{' '}
                <span class="sr-only">family destination</span>{' '}
                <span
                  aria-hidden="true"
                  class="ml-auto truncate text-[0.6563rem] text-muted-foreground"
                >
                  {runsOn(item()) ? modelIdOf(runsOn(item())!) : ''}
                </span>
              </DropdownMenuItem>
            )}
          </For>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
