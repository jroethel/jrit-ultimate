import { ArrowDown, ArrowUp, ChevronDown, Plus, X } from '@lucide/solid'
import { createSignal, For, Show, untrack } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { api, errorMessage, Provided, ROOT, useAction, useModels, writingAs } from '@/sdk/solid'
import {
  BUILTIN_FAMILIES,
  FAMILY_COLORS,
  FEATURES,
  familyColor,
  familyTitle,
  isFamilyName,
} from '../../lib/families.shared.ts'
import { refreshFamilies } from './families.solid.tsx'
import { modelIdOf } from './family-state.web.ts'
import { ModelSelect } from './model-select.solid.tsx'
import type { ModelInfo } from './state.web.ts'
import { FastMode } from './options.web.ts'
import {
  ImageModelsAction,
  MoveFamilyAction,
  RenameFamilyAction,
  SaveFamiliesAction,
} from './refs.ts'
import type { FamiliesView, FamilyView, SaveFamilies } from './refs.ts'

const colors = Object.keys(FAMILY_COLORS)
const control =
  'h-7 w-full min-w-0 rounded-md border border-border/80 bg-background px-2 font-mono text-[0.7188rem] outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40'
type Spec = SaveFamilies['families'][string]
type Entry = NonNullable<Spec['order']>[number]
const specOf = ({ kind, model, thinking, order, aliases, color, fast }: FamilyView): Spec =>
  order ? { kind, order, aliases, color, fast } : { kind, model, thinking, aliases, color, fast }
const specsOf = (view: FamiliesView) =>
  Object.fromEntries(
    view.families.filter((family) => !family.alias).map((family) => [family.name, specOf(family)]),
  )
const UPSTREAM = new Set(Object.keys(BUILTIN_FAMILIES))
const assignmentsOf = (view: FamiliesView) =>
  Object.fromEntries(Object.entries(view.assign).filter(([id]) => Object.hasOwn(FEATURES, id)))

async function saveFamilies(view: FamiliesView, change: Partial<SaveFamilies>) {
  await api.action(SaveFamiliesAction, {
    families: specsOf(view),
    assign: assignmentsOf(view),
    unpin: [],
    ...change,
  })
  await refreshFamilies()
}

export function moveFeature(view: FamiliesView, id: string, family: string) {
  const user = view.users.find((item) => item.id === id)
  return saveFamilies(view, {
    assign: { ...assignmentsOf(view), [id]: family },
    unpin: user?.pinnedIn?.startsWith('user') ? [id] : [],
  })
}

export function FamilyPopover(props: {
  family: FamilyView
  view: FamiliesView
  class?: string
  title?: string
  children: JSX.Element
}) {
  const [open, setOpen] = createSignal(false)
  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Edit ${props.family.name} model family`}
        class={props.class}
        title={props.title}
      >
        {props.children}
      </PopoverTrigger>
      <PopoverContent align="start" class="w-[27rem] max-w-[95vw] p-0">
        <Show when={open()}>
          <Show
            when={props.family.alias}
            fallback={
              <FamilyForm close={() => setOpen(false)} family={props.family} view={props.view} />
            }
          >
            {(alias) => <AliasNote alias={alias()} family={props.family} />}
          </Show>
        </Show>
      </PopoverContent>
    </Popover>
  )
}

function AliasNote(props: { family: FamilyView; alias: string }) {
  return (
    <div class="grid gap-1.5 p-3 font-mono text-[0.6875rem] leading-snug text-muted-foreground">
      <span class="text-[0.7813rem] font-medium text-foreground">
        {familyTitle(props.family.name)}
      </span>
      <p>
        A name <span class="text-foreground/85">{familyTitle(props.alias)}</span> carries, so
        whatever names {props.family.name} runs on {familyTitle(props.alias)}.
      </p>
      <p>To change what it runs, edit {familyTitle(props.alias)}.</p>
    </div>
  )
}

const iconButton =
  'size-5 rounded p-0 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30'

function EntryThinking(props: { entry: Entry; label: string; onChange: (entry: Entry) => void }) {
  const models = useModels()
  const levels = () => {
    const info = models()?.models.find(
      (item) => `${item.provider}/${item.id}` === props.entry.model,
    )
    return info?.reasoning ? info.thinkingLevels : []
  }
  return (
    <Show when={levels().length}>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Thinking for ${props.label}`}
          class="flex h-6 shrink-0 items-center gap-0.5 rounded px-1 font-mono text-[0.6563rem] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {props.entry.thinking ?? 'inherit'}
          <ChevronDown class="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="font-mono">
          <DropdownMenuRadioGroup
            bind={[
              () => props.entry.thinking ?? 'inherit',
              (value) =>
                props.onChange({
                  model: props.entry.model,
                  ...(value === 'inherit' ? {} : { thinking: value as Entry['thinking'] }),
                }),
            ]}
          >
            <For each={['inherit', ...levels()]}>
              {(level) => (
                <DropdownMenuRadioItem aria-label={`Set ${props.label} to ${level}`} value={level}>
                  {level}
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </Show>
  )
}

type OrderProps = {
  name: string
  order: Entry[]
  kind?: FamilyView['kind']
  onChange: (order: Entry[]) => void
}

function OrderField(props: OrderProps) {
  const chat = useModels()
  return (
    <Show
      when={props.kind}
      fallback={<OrderList {...props} catalog={chat()?.models} images={undefined} />}
    >
      <ImageOrderList {...props} />
    </Show>
  )
}

function ImageOrderList(props: OrderProps) {
  const images = useAction(ImageModelsAction, null, { conversation: ROOT })
  return <OrderList {...props} catalog={images.data()} images={images.data() ?? []} />
}

function OrderList(
  props: OrderProps & { catalog: ModelInfo[] | undefined; images: ModelInfo[] | undefined },
) {
  const catalog = () => props.catalog
  const [adding, setAdding] = createSignal(false)
  const missing = (model: string) =>
    !catalog()?.some((item) => `${item.provider}/${item.id}` === model && item.available)
  const move = (from: number, to: number) => {
    const next = [...props.order]
    const [entry] = next.splice(from, 1)
    next.splice(to, 0, entry)
    props.onChange(next)
  }
  return (
    <div class="flex flex-col gap-1">
      <div class="section-label">Runs on, in order</div>
      <ol class="flex flex-col gap-0.5 rounded-md border border-border/80 p-1 font-mono text-[0.7188rem]">
        <For each={props.order}>
          {(entry, index) => (
            <li class="flex min-w-0 items-center gap-1 rounded px-1 py-0.5 hover:bg-accent/40">
              <span class="w-3 shrink-0 text-right text-muted-foreground/60">{index() + 1}</span>
              <span class="min-w-0 truncate" title={entry.model}>
                <span class="text-muted-foreground">
                  {entry.model.slice(0, entry.model.indexOf('/'))} ·{' '}
                </span>
                {modelIdOf(entry.model)}
              </span>
              <Show when={missing(entry.model)}>
                <span class="shrink-0 text-[0.6563rem] text-warning" title="No login here: skipped">
                  no login
                </span>
              </Show>
              <span class="ml-auto flex shrink-0 items-center gap-0.5">
                <EntryThinking
                  entry={entry}
                  label={`${modelIdOf(entry.model)} in ${props.name}`}
                  onChange={(next) =>
                    props.onChange(props.order.map((each, at) => (at === index() ? next : each)))
                  }
                />
                <Button
                  aria-label={`Move ${modelIdOf(entry.model)} up in ${props.name}`}
                  class={iconButton}
                  disabled={index() === 0}
                  onClick={() => move(index(), index() - 1)}
                  size={null}
                  title="Earlier: tried first"
                  variant={null}
                >
                  <ArrowUp class="mx-auto size-3" />
                </Button>
                <Button
                  aria-label={`Move ${modelIdOf(entry.model)} down in ${props.name}`}
                  class={iconButton}
                  disabled={index() === props.order.length - 1}
                  onClick={() => move(index(), index() + 1)}
                  size={null}
                  title="Later: tried when the ones above can't run"
                  variant={null}
                >
                  <ArrowDown class="mx-auto size-3" />
                </Button>
                <Button
                  aria-label={`Remove ${modelIdOf(entry.model)} from ${props.name}`}
                  class={iconButton}
                  disabled={props.order.length === 1}
                  onClick={() => props.onChange(props.order.filter((_, at) => at !== index()))}
                  size={null}
                  title={
                    props.order.length === 1
                      ? 'A family runs on at least one model'
                      : 'Remove from the order'
                  }
                  variant={null}
                >
                  <X class="mx-auto size-3" />
                </Button>
              </span>
            </li>
          )}
        </For>
        <Show
          when={adding()}
          fallback={
            <Button
              aria-label={`Add a model to ${props.name}`}
              class="h-6 justify-start gap-1 px-1.5 font-mono text-[0.6875rem] font-normal text-muted-foreground"
              onClick={() => setAdding(true)}
              size={null}
              variant="ghost"
            >
              <Plus class="size-3" /> add a model
            </Button>
          }
        >
          <ModelSelect
            catalog={props.images}
            class={control}
            compact={!!props.kind}
            name={`the next model of ${props.name}`}
            onChange={(model) => {
              setAdding(false)
              if (model && !props.order.some((entry) => entry.model === model))
                props.onChange([...props.order, { model }])
            }}
            placeholder="Pick a provider + model"
            value={undefined}
          />
        </Show>
      </ol>
      <p class="text-[0.6563rem] leading-snug text-muted-foreground">
        <Show
          when={props.kind}
          fallback={
            <>
              Every agent on {props.name} starts on the first one that can run here, and moves down
              on no login, a switch turned off or a usage limit.
            </>
          }
        >
          Image generation uses the first one with a login here. No agent runs on {props.name}; the
          images agent and scripts call it. No video model exists yet.
        </Show>
      </p>
    </div>
  )
}

function FamilyForm(props: { family: FamilyView; view: FamiliesView; close: () => void }) {
  const initial = untrack(() => {
    const spec = specOf(props.family)
    const own = spec.model
      ? [{ model: spec.model, ...(spec.thinking ? { thinking: spec.thinking } : {}) }]
      : []
    return { ...spec, order: spec.order ?? own }
  })
  const [draft, setDraft] = createSignal(initial)
  const [name, setName] = createSignal(untrack(() => props.family.name))
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const original = () => props.family.name
  const aliases = () => draft().aliases ?? []
  const nameProblem = () =>
    name() === original()
      ? undefined
      : !isFamilyName(name())
        ? 'Lowercase letters, digits, - and . only'
        : props.view.families.some((family) => family.name === name())
          ? `${name()} exists already`
          : undefined
  const set = (change: Partial<Spec>) => {
    setDraft((previous) => ({ ...previous, ...change }))
    setError(undefined)
  }
  const changed = () => JSON.stringify(draft()) !== JSON.stringify(initial) || name() !== original()
  async function apply(next?: Spec) {
    if (pending()) return
    setPending(true)
    setError(undefined)
    const families = specsOf(props.view)
    if (next) {
      const { model: _model, thinking: _thinking, order, ...rest } = next
      families[original()] = order?.length ? { ...rest, order } : rest
    } else delete families[original()]
    try {
      await saveFamilies(props.view, { families })
      if (next && name() !== original())
        await api.action(RenameFamilyAction, { from: original(), to: name() })
      await refreshFamilies()
      props.close()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setPending(false)
    }
  }
  return (
    <Form class="flex flex-col gap-3 p-3">
      <div class="flex items-center gap-2">
        <Input
          aria-invalid={nameProblem() ? 'true' : undefined}
          aria-label={`Name of the ${original()} family`}
          class={`${control} w-36 font-medium`}
          onValueChange={(value) => {
            setName(value.trim().toLowerCase())
            setError(undefined)
          }}
          title="Rename it: the old name stays as one it carries, so agents that name it keep running on it"
          value={name()}
        />
        <Show when={props.family.project}>
          <span class="section-label">· the project's settings change it</span>
        </Show>
        <SegmentedControl
          aria-label={`Choose ${original()} family palette`}
          bind={[() => draft().color, (color) => set({ color })]}
          class="ml-auto gap-1 border-0 p-0"
        >
          <For each={colors}>
            {(color) => (
              <SegmentedControlItem
                aria-label={`${color} swatch for ${original()} family`}
                class="size-3 rounded-full p-0 ring-offset-1 ring-offset-popover hover:ring-1 hover:ring-foreground/40 data-checked:ring-1 data-checked:ring-foreground/70"
                style={{ 'background-color': familyColor(color) }}
                title={color}
                value={color}
              />
            )}
          </For>
        </SegmentedControl>
      </div>
      <Show when={nameProblem()}>
        <p class="text-[0.6875rem] text-error">{nameProblem()}</p>
      </Show>
      <OrderField
        kind={props.family.kind}
        name={original()}
        onChange={(order) => set({ order })}
        order={draft().order ?? []}
      />
      <Show when={aliases().length}>
        <div class="flex flex-col gap-1">
          <div class="section-label">Also answers to</div>
          <div class="flex flex-wrap gap-1 font-mono text-[0.6875rem]">
            <For each={aliases()}>
              {(alias) => (
                <span class="inline-flex items-center gap-1 rounded border border-border/80 px-1.5 py-0.5">
                  {alias}
                  <Show
                    when={!UPSTREAM.has(alias)}
                    fallback={
                      <span
                        class="text-[0.6563rem] text-muted-foreground/70"
                        title="Upstream's agents and features name it, so it stays"
                      >
                        upstream
                      </span>
                    }
                  >
                    <Button
                      aria-label={`Stop ${original()} answering to ${alias}`}
                      class="size-4 rounded p-0 text-muted-foreground hover:text-foreground"
                      onClick={() => set({ aliases: aliases().filter((each) => each !== alias) })}
                      size={null}
                      title={`Agents or conversations that still name ${alias} would fall back to the Ultimate family`}
                      variant={null}
                    >
                      <X class="mx-auto size-3" />
                    </Button>
                  </Show>
                </span>
              )}
            </For>
          </div>
        </div>
      </Show>
      <Show when={draft().order?.[0]?.model}>
        {(selected) => (
          <Provided
            point={FastMode}
            input={{
              model: selected(),
              familyFast: draft().fast,
              setFamilyFast: (fast) => set({ fast: fast === !!initial.fast ? initial.fast : fast }),
              disabled: pending(),
            }}
          />
        )}
      </Show>
      <FamilyScope close={props.close} family={props.family} view={props.view} />
      <Show when={error()}>
        <p class="font-mono text-[0.6875rem] break-words text-error">{error()}</p>
      </Show>
      <div class="flex items-center gap-1 border-t border-border/70 pt-2.5">
        <Show
          when={
            !Object.hasOwn(BUILTIN_FAMILIES, original()) &&
            !aliases().some((alias) => UPSTREAM.has(alias))
          }
        >
          <Button
            aria-label={`Remove ${original()} family`}
            class="h-7 px-2 text-[0.75rem] text-muted-foreground hover:text-error"
            data-agent-confirm={`Remove ${original()}? What runs on it goes back to the Ultimate family.`}
            disabled={pending()}
            onClick={() => apply()}
            size="sm"
            title="What runs on it goes back to the Ultimate family"
            variant="ghost"
          >
            Remove
          </Button>
        </Show>
        <Button
          aria-label={`Discard changes to ${original()} family`}
          class="ml-auto h-7 px-2 text-[0.75rem]"
          onClick={() => props.close()}
          size="sm"
          variant="ghost"
        >
          Cancel
        </Button>
        <Button
          aria-label={`Save changes to ${original()} family`}
          class="h-7 px-3 text-[0.75rem]"
          disabled={!changed() || !!nameProblem() || pending()}
          onClick={() => apply(draft())}
          title="Writes this project's families in ~/.ultimate/model-families.json, only for you. New runs take it; a running one keeps its model until its next first input"
          size="sm"
          type="submit"
        >
          {pending() ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </Form>
  )
}

const scopeName = { user: 'user', recent: 'user', team: 'team', project: 'this project' } as const

type MoveLayer = 'user' | 'project' | 'team'
const moveName = { user: 'user', project: 'this project', team: 'the repo' } as const
const moveEffect = {
  user: {
    writes: '~/.ultimate/settings.json modelFamilies (every project)',
    reaches: 'every project · only you, your Macs after home push',
  },
  project: {
    writes: "this project's entry in ~/.ultimate/model-families.json",
    reaches: 'only this project · only you, your Macs after home push',
  },
  team: {
    writes: "the repo's .ultimate/settings.json modelFamilies · changed, waits for your commit",
    reaches: 'everyone who uses this repo, once committed',
  },
} as const
const moveRemoves = {
  user: '~/.ultimate/settings.json, so other projects go back to theirs or the built-in',
  project: "this project's entry",
  team: "the repo's .ultimate/settings.json · changed, waits for your commit",
} as const

function FamilyScope(props: { family: FamilyView; view: FamiliesView; close: () => void }) {
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [picked, setPicked] = createSignal<MoveLayer>()
  const from = (): MoveLayer | undefined =>
    props.view.from === 'project' && props.family.setIn.includes('project')
      ? 'project'
      : props.family.setIn.includes('team')
        ? 'team'
        : props.family.setIn.includes('user')
          ? 'user'
          : undefined
  const targets = () =>
    from()
      ? (['user', 'project', 'team'] as const).filter(
          (layer) => layer !== from() && (layer !== 'team' || props.view.repo),
        )
      : []
  const target = () => (targets().includes(picked()!) ? picked() : targets()[0])
  const where = () => props.family.modelIn ?? props.family.setIn.at(-1)
  async function move(writer: string) {
    const source = from()
    const to = target()
    if (!source || !to || pending()) return
    const close = props.close
    setPending(true)
    setError(undefined)
    try {
      await api.action(MoveFamilyAction, { name: props.family.name, from: source, to })
      await refreshFamilies()
      writingAs(writer, close)
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setPending(false)
    }
  }
  return (
    <div class="grid gap-1 border-t border-border/70 pt-2.5 font-mono text-[0.6563rem] leading-snug text-muted-foreground">
      <div class="flex items-center gap-2">
        <span class="section-label">Lives in</span>
        <span class="text-foreground/80">
          {where() ? scopeName[where()!] : 'built-in'}
          <Show when={props.family.setIn.length > 1}>
            <span class="text-muted-foreground">
              {' '}
              · set in {props.family.setIn.map((layer) => scopeName[layer]).join(' › ')}
            </span>
          </Show>
        </span>
        <Show when={target()}>
          {(to) => (
            <Button
              aria-label={`Move ${props.family.name} family to ${moveName[to()]}`}
              class="ml-auto h-6 px-2 text-[0.6875rem]"
              data-agent-confirm={`Move the ${props.family.name} family to ${moveName[to()]}?`}
              disabled={pending()}
              onClick={(_, details) => move(details.source)}
              size="sm"
              variant="outline"
            >
              Move to {moveName[to()]}
            </Button>
          )}
        </Show>
      </div>
      <Show when={targets().length > 1}>
        <SegmentedControl
          aria-label={`Where to move the ${props.family.name} family`}
          bind={[() => target() ?? '', (layer) => setPicked(layer as MoveLayer)]}
          class="self-start"
        >
          <For each={targets()}>
            {(layer) => (
              <SegmentedControlItem
                aria-label={`Move target ${moveName[layer]} for ${props.family.name}`}
                class="rounded-[5px] px-2 py-0.5 text-[0.6875rem] data-checked:bg-accent"
                value={layer}
              >
                {moveName[layer]}
              </SegmentedControlItem>
            )}
          </For>
        </SegmentedControl>
      </Show>
      <Show when={target()}>
        {(to) => (
          <ul class="grid gap-0.5">
            <li>
              <span class="text-foreground/80">writes</span> {moveEffect[to()].writes}
            </li>
            <li>
              <span class="text-warning">removes</span> it from {moveRemoves[from()!]}
            </li>
            <li>
              <span class="text-foreground/80">reaches</span> {moveEffect[to()].reaches}
            </li>
          </ul>
        )}
      </Show>
      <Show when={props.family.setIn.includes('team')}>
        <p>
          The team's value is in the repo's .ultimate/settings.json: change it there, or move it.
        </p>
      </Show>
      <Show when={error()}>
        <p class="break-words text-error">{error()}</p>
      </Show>
    </div>
  )
}

export function AddFamily(props: { view: FamiliesView }) {
  const [open, setOpen] = createSignal(false)
  const [name, setName] = createSignal('')
  const [order, setOrder] = createSignal<Entry[]>([])
  const [error, setError] = createSignal<string>()
  const problem = () => {
    if (!name()) return undefined
    if (!isFamilyName(name())) return 'Lowercase letters, digits, - and . only'
    if (props.view.families.some((family) => family.name === name()))
      return `${familyTitle(name())} exists already`
    return undefined
  }
  function reset() {
    setName('')
    setOrder([])
    setError(undefined)
  }
  async function add() {
    if (!name() || !order().length || problem()) return
    const view = props.view
    try {
      await saveFamilies(view, {
        families: {
          ...specsOf(view),
          [name()]: {
            order: order(),
            color: colors[view.families.filter((family) => !family.alias).length % colors.length],
          },
        },
      })
      reset()
      setOpen(false)
    } catch (failure) {
      setError(errorMessage(failure))
    }
  }
  return (
    <Popover
      open={open()}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) reset()
      }}
    >
      <PopoverTrigger
        aria-label="Open new model family form"
        class="inline-flex h-5 items-center gap-1 rounded-md px-1.5 font-mono text-[0.6875rem] font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        title="A new model family: a kind of work, with the provider + models it runs on, in order"
      >
        <Plus class="size-3" /> Family
      </PopoverTrigger>
      <PopoverContent align="end" class="w-96 p-3">
        <Form class="flex flex-col gap-3">
          <div class="section-label">New family</div>
          <div class="flex flex-col gap-1">
            <div class="section-label">Name</div>
            <Input
              aria-invalid={problem() ? 'true' : undefined}
              aria-label="Name of the new family"
              class={control}
              onValueChange={(value) => {
                setName(value.trim().toLowerCase())
                setError(undefined)
              }}
              placeholder="a kind of work: lead, visual, cheap…"
              value={name()}
            />
          </div>
          <OrderField name={name() || 'the new family'} onChange={setOrder} order={order()} />
          <Show when={problem() ?? error()}>
            <p class="text-[0.6875rem] text-error">{problem() ?? error()}</p>
          </Show>
          <Button
            class="h-7 w-full text-[0.75rem]"
            disabled={!name() || !order().length || !!problem()}
            onClick={add}
            size="sm"
            type="submit"
            variant="outline"
          >
            {name() && !problem() ? `Add ${familyTitle(name())}` : 'Add family'}
          </Button>
        </Form>
      </PopoverContent>
    </Popover>
  )
}
