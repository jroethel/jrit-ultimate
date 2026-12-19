import { ChevronDown, Plus } from '@lucide/solid'
import { createMemo, createSignal, For, Show, untrack } from 'solid-js'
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
import { api, errorMessage, Provided, useModels, writingAs } from '@/sdk/solid'
import {
  BUILTIN_FAMILIES,
  DEFAULT_FAMILY,
  FAMILY_COLORS,
  FEATURES,
  familyColor,
  familyTitle,
  isFamilyName,
} from '../../lib/families.shared.ts'
import { refreshFamilies } from './families.solid.tsx'
import { modelIdOf } from './family-state.web.ts'
import { ModelSelect } from './model-select.solid.tsx'
import { FastMode } from './options.web.ts'
import { MoveFamilyAction, SaveFamiliesAction } from './refs.ts'
import type { FamiliesView, FamilyView, SaveFamilies } from './refs.ts'

const colors = Object.keys(FAMILY_COLORS)
const modelFamilyOf = (modelId: string) =>
  modelId
    .replace(/^claude-/, '')
    .replace(/-\d+(-\d+)*$/, '')
    .replace(/[^a-z0-9.-]/g, '-') || modelId
const providerOf = (name: string) =>
  name.includes('.') ? name.slice(0, name.indexOf('.')) : undefined
const control =
  'h-7 w-full min-w-0 rounded-md border border-border/80 bg-background px-2 font-mono text-[0.7188rem] outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40'

type Spec = SaveFamilies['families'][string]
const specOf = ({ model, thinking, color, fast }: FamilyView): Spec => ({
  model,
  thinking,
  color,
  fast,
})
const specsOf = (view: FamiliesView) =>
  Object.fromEntries(view.families.map((family) => [family.name, specOf(family)]))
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
      <PopoverContent align="start" class="w-80 p-0">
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
        An alias of <span class="text-foreground/85">{familyTitle(props.alias)}</span>. Upstream's
        own agents and features name it, so it can't be edited, moved or removed here.
      </p>
      <p>To change what it runs, change {familyTitle(props.alias)}.</p>
    </div>
  )
}

function FamilyForm(props: { family: FamilyView; view: FamiliesView; close: () => void }) {
  const models = useModels()
  const initial = untrack(() => specOf(props.family))
  const [draft, setDraft] = createSignal(initial)
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const name = () => props.family.name
  const model = () => draft().model ?? props.family.follows
  const info = createMemo(() =>
    models()?.models.find((item) => `${item.provider}/${item.id}` === model()),
  )
  const levels = createMemo(() => {
    const choices = new Set<NonNullable<Spec['thinking']> | ''>()
    if (!BUILTIN_FAMILIES[name()]?.thinking) choices.add('')
    const selected = draft().thinking
    const entry = info()
    for (const level of entry?.reasoning ? entry.thinkingLevels : entry ? ['off' as const] : [])
      choices.add(level)
    if (selected) choices.add(selected)
    return [...choices]
  })
  const followsThinking = () => name() === DEFAULT_FAMILY && props.family.followsThinking
  const thinkingLabel = (value: string) =>
    value || (followsThinking() ? `Pi's default · ${followsThinking()}` : 'inherit')
  const follows = () => props.family.follows
  const defaultModel = () => follows() && `Pi's default · ${modelIdOf(follows()!)}`
  const set = (change: Partial<Spec>) => {
    setDraft((previous) => ({ ...previous, ...change }))
    setError(undefined)
  }
  async function apply(next?: Spec) {
    if (pending()) return
    setPending(true)
    setError(undefined)
    const families = specsOf(props.view)
    if (next) families[name()] = next
    else delete families[name()]
    try {
      await saveFamilies(props.view, { families })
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
        <span class="font-mono text-[0.7813rem] font-medium">{familyTitle(name())}</span>
        <Show when={props.family.project}>
          <span class="section-label">· the project's settings change it</span>
        </Show>
        <SegmentedControl
          aria-label={`Choose ${name()} family palette`}
          bind={[() => draft().color, (color) => set({ color })]}
          class="ml-auto gap-1 border-0 p-0"
        >
          <For each={colors}>
            {(color) => (
              <SegmentedControlItem
                aria-label={`${color} swatch for ${name()} family`}
                class="size-3 rounded-full p-0 ring-offset-1 ring-offset-popover hover:ring-1 hover:ring-foreground/40 data-checked:ring-1 data-checked:ring-foreground/70"
                style={{ 'background-color': familyColor(color) }}
                title={color}
                value={color}
              />
            )}
          </For>
        </SegmentedControl>
      </div>
      <Show when={providerOf(name())}>
        {(provider) => (
          <div class="flex flex-col gap-1">
            <div class="section-label">Provider</div>
            <p class="font-mono text-[0.7188rem] text-foreground/80">{provider()}</p>
            <p class="text-[0.6563rem] leading-snug text-muted-foreground">
              Another provider is another family: add it with + Family, then move agents to it with
              their family menu.
            </p>
          </div>
        )}
      </Show>
      <div class="flex flex-col gap-1">
        <div class="section-label">Model</div>
        <ModelSelect
          class={control}
          inherit={name() === DEFAULT_FAMILY && draft().model ? defaultModel() : undefined}
          name={`${name()} family`}
          onChange={(next) => set({ model: next })}
          placeholder={defaultModel()}
          provider={providerOf(name())}
          value={draft().model}
        />
        <Show when={model() && (!info() || !info()?.available)}>
          <p class="text-[0.6875rem] text-warning">
            {info() ? `No ${info()?.provider} login: ` : 'Not in the model list: '}
            what runs on it takes the default model until there is one.
          </p>
        </Show>
      </div>
      <div class="flex flex-col gap-1">
        <div class="section-label">Thinking</div>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Reasoning level for ${name()} family`}
            class={`${control} flex items-center justify-between`}
          >
            {thinkingLabel(draft().thinking ?? '')}
            <ChevronDown class="size-3 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="font-mono">
            <DropdownMenuRadioGroup
              bind={[
                () => draft().thinking ?? 'inherit',
                (value) =>
                  set({ thinking: value === 'inherit' ? undefined : (value as Spec['thinking']) }),
              ]}
            >
              <For each={levels()}>
                {(level) => (
                  <DropdownMenuRadioItem
                    aria-label={`Set ${name()} family to ${thinkingLabel(level)}`}
                    value={level || 'inherit'}
                  >
                    {thinkingLabel(level)}
                  </DropdownMenuRadioItem>
                )}
              </For>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <Show when={model()}>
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
        <Show when={!Object.hasOwn(BUILTIN_FAMILIES, name())}>
          <Button
            aria-label={`Remove ${name()} family`}
            class="h-7 px-2 text-[0.75rem] text-muted-foreground hover:text-error"
            data-agent-confirm={`Remove ${name()}? What runs on it goes back to the Ultimate family.`}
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
          aria-label={`Discard changes to ${name()} family`}
          class="ml-auto h-7 px-2 text-[0.75rem]"
          onClick={() => props.close()}
          size="sm"
          variant="ghost"
        >
          Cancel
        </Button>
        <Button
          aria-label={`Save changes to ${name()} family`}
          class="h-7 px-3 text-[0.75rem]"
          disabled={JSON.stringify(draft()) === JSON.stringify(initial) || pending()}
          onClick={() => apply(draft())}
          title="Writes this project's families in ~/.ultimate/model-families.json, only for you. New conversations take it; open ones keep their model"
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

function FamilyScope(props: { family: FamilyView; view: FamiliesView; close: () => void }) {
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const own = () => props.view.from === 'project' && props.family.setIn.includes('project')
  const inUser = () => props.family.setIn.includes('user')
  const target = () => (own() ? 'user' : inUser() ? 'project' : undefined)
  const where = () => props.family.modelIn ?? props.family.setIn.at(-1)
  async function move(writer: string) {
    const to = target()
    if (!to || pending()) return
    const close = props.close
    setPending(true)
    setError(undefined)
    try {
      await api.action(MoveFamilyAction, { name: props.family.name, to })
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
              aria-label={`Move ${props.family.name} family to ${to() === 'user' ? 'user' : 'this project'}`}
              class="ml-auto h-6 px-2 text-[0.6875rem]"
              data-agent-confirm={`Move the ${props.family.name} family to ${to()}?`}
              disabled={pending()}
              onClick={(_, details) => move(details.source)}
              size="sm"
              variant="outline"
            >
              Move to {to() === 'user' ? 'user' : 'this project'}
            </Button>
          )}
        </Show>
      </div>
      <Show when={target()}>
        {(to) => (
          <ul class="grid gap-0.5">
            <li>
              <span class="text-foreground/80">writes</span>{' '}
              {to() === 'user'
                ? '~/.ultimate/settings.json modelFamilies (every project)'
                : "this project's entry in ~/.ultimate/model-families.json"}
            </li>
            <li>
              <span class="text-warning">removes</span> it from{' '}
              {to() === 'user'
                ? "this project's entry"
                : '~/.ultimate/settings.json, so other projects go back to theirs or the built-in'}
            </li>
            <li>
              <span class="text-foreground/80">reaches</span>{' '}
              {to() === 'user' ? 'every project' : 'only this project'} · only you, your Macs after
              home push
            </li>
          </ul>
        )}
      </Show>
      <Show when={props.family.setIn.includes('team')}>
        <p>The team's value is in the repo's .ultimate/settings.json: change it there.</p>
      </Show>
      <Show when={error()}>
        <p class="break-words text-error">{error()}</p>
      </Show>
    </div>
  )
}

export function AddFamily(props: { view: FamiliesView }) {
  const models = useModels()
  const [open, setOpen] = createSignal(false)
  const [picking, setPicking] = createSignal(false)
  const [provider, setProvider] = createSignal<string>()
  const [model, setModel] = createSignal<string>()
  const [typed, setTyped] = createSignal<string>()
  const [thinking, setThinking] = createSignal<Spec['thinking']>()
  const [error, setError] = createSignal<string>()
  const providers = createMemo(() => {
    const listed = models()?.models ?? []
    const loggedIn = new Set(listed.filter((item) => item.available).map((item) => item.provider))
    return [...new Set(listed.map((item) => item.provider))].toSorted(
      (a, b) => Number(loggedIn.has(b)) - Number(loggedIn.has(a)) || a.localeCompare(b),
    )
  })
  const loggedIn = (id: string) =>
    (models()?.models ?? []).some((item) => item.provider === id && item.available)
  const info = createMemo(() =>
    models()?.models.find((item) => `${item.provider}/${item.id}` === model()),
  )
  const suggested = () => (model() ? modelFamilyOf(modelIdOf(model()!)) : '')
  const part = () => (typed() ?? suggested()).trim().toLowerCase()
  const name = () => (provider() && part() ? `${provider()}.${part()}` : '')
  const problem = () => {
    if (!name()) return undefined
    if (!isFamilyName(name())) return 'Lowercase letters, digits, - and . only'
    if (props.view.families.some((family) => family.name === name()))
      return `${familyTitle(name())} exists already`
    return undefined
  }
  const levels = () => {
    const entry = info()
    return entry?.reasoning ? entry.thinkingLevels : []
  }
  function reset() {
    setProvider(undefined)
    setModel(undefined)
    setTyped(undefined)
    setThinking(undefined)
    setError(undefined)
  }
  async function add() {
    if (!name() || !model() || problem()) return
    const view = props.view
    try {
      await saveFamilies(view, {
        families: {
          ...specsOf(view),
          [name()]: {
            model: model(),
            ...(thinking() ? { thinking: thinking() } : {}),
            color: colors[view.families.length % colors.length],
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
        title="A new model family: a provider and one of its models"
      >
        <Plus class="size-3" /> Family
      </PopoverTrigger>
      <PopoverContent align="end" class="w-80 p-3">
        <Form class="flex flex-col gap-3">
          <div class="section-label">New family</div>
          <div class="flex flex-col gap-1">
            <div class="section-label">Provider</div>
            <DropdownMenu open={picking()} onOpenChange={setPicking}>
              <DropdownMenuTrigger
                aria-label="Provider of the new family"
                class={`${control} flex items-center justify-between`}
              >
                <span class={provider() ? undefined : 'text-muted-foreground'}>
                  {provider() ?? 'Pick a provider'}
                </span>
                <ChevronDown class="size-3 text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" class="max-h-[40vh] overflow-y-auto font-mono">
                <DropdownMenuRadioGroup
                  bind={[
                    () => provider() ?? '',
                    (value) => {
                      setPicking(false)
                      if (value === provider()) return
                      setProvider(value)
                      setModel(undefined)
                      setTyped(undefined)
                      setThinking(undefined)
                    },
                  ]}
                >
                  <For each={providers()}>
                    {(id) => (
                      <DropdownMenuRadioItem aria-label={`Provider ${id}`} value={id}>
                        <span class={loggedIn(id) ? undefined : 'text-muted-foreground'}>{id}</span>
                        <Show when={!loggedIn(id)}>
                          <span class="ml-auto pl-3 text-[0.6563rem] text-muted-foreground/70">
                            no login
                          </span>
                        </Show>
                      </DropdownMenuRadioItem>
                    )}
                  </For>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Show when={provider()}>
            {(id) => (
              <div class="flex flex-col gap-1">
                <div class="section-label">Model</div>
                <ModelSelect
                  class={control}
                  name="the new family"
                  onChange={(next) => {
                    setModel(next)
                    setTyped(undefined)
                    setThinking(undefined)
                  }}
                  placeholder={`Pick a ${id()} model`}
                  provider={id()}
                  value={model()}
                />
              </div>
            )}
          </Show>
          <Show when={model()}>
            <div class="flex flex-col gap-1">
              <div class="section-label">Name</div>
              <div class="flex items-center gap-1 font-mono text-[0.7188rem]">
                <span class="shrink-0 text-muted-foreground">{provider()} ·</span>
                <Input
                  aria-invalid={problem() ? 'true' : undefined}
                  aria-label="Model family part of the new family's name"
                  class={control}
                  onValueChange={(value) => {
                    setTyped(value)
                    setError(undefined)
                  }}
                  value={typed() ?? suggested()}
                />
              </div>
            </div>
            <Show when={levels().length}>
              <div class="flex flex-col gap-1">
                <div class="section-label">Thinking</div>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    aria-label="Reasoning level for the new family"
                    class={`${control} flex items-center justify-between`}
                  >
                    {thinking() ?? 'inherit'}
                    <ChevronDown class="size-3 text-muted-foreground" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" class="font-mono">
                    <DropdownMenuRadioGroup
                      bind={[
                        () => thinking() ?? 'inherit',
                        (value) =>
                          setThinking(
                            value === 'inherit' ? undefined : (value as Spec['thinking']),
                          ),
                      ]}
                    >
                      <For each={['inherit', ...levels()]}>
                        {(level) => (
                          <DropdownMenuRadioItem
                            aria-label={`Set the new family to ${level}`}
                            value={level}
                          >
                            {level}
                          </DropdownMenuRadioItem>
                        )}
                      </For>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </Show>
          </Show>
          <Show when={problem() ?? error()}>
            <p class="text-[0.6875rem] text-error">{problem() ?? error()}</p>
          </Show>
          <Button
            class="h-7 w-full text-[0.75rem]"
            disabled={!name() || !model() || !!problem()}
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
