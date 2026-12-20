import { createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { api, errorMessage, shortenPath, useSystem, writingAs } from '@/sdk/solid'
import { DeleteDefinitionAction, MoveDefinitionAction } from './refs.ts'
import type { Definition, Discovery, Scope, Source } from './refs.ts'
import { EffectLine } from './effect.solid.tsx'
import type { Effect } from './effect.solid.tsx'

type Layer = NonNullable<Definition['layers']>[number]
type Choice = {
  id: string
  label: string
  effect: Effect
  blocked?: string
  run: () => Promise<string>
}

const label: Record<Source, string> = { builtin: 'built-in', user: 'user', project: 'project' }

export function ScopeMove(props: {
  definition: Definition
  discovery: Discovery
  onMoved: (text: string) => void
}) {
  const system = useSystem()
  const [open, setOpen] = createSignal(false)
  const [picked, setPicked] = createSignal<string>()
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const display = (path: string) =>
    shortenPath(path, { cwd: system()?.project.root, home: system()?.machine.home })
  const name = () => props.definition.name
  const layers = (): Layer[] =>
    props.definition.layers ?? [
      { source: props.definition.source, path: props.definition.path, role: 'applies' },
    ]
  const projectScope = () =>
    props.discovery.projectSetup === 'trusted' &&
    props.discovery.scopes.project !== props.discovery.scopes.user
  const top = () => layers().findLast((layer) => layer.source !== 'builtin')
  const below = (layer: Layer) => layers().slice(0, layers().indexOf(layer))
  const describe = (rest: Layer[]) => {
    const base =
      rest.findLast((layer) => layer.role !== 'override' && layer.role !== 'hidden') ??
      rest.findLast((layer) => layer.role !== 'override')
    if (!base) return `nothing: ${name()} is gone`
    const overrides = rest
      .filter((layer) => layer.role === 'override')
      .map((layer) => label[layer.source])
    return `the ${label[base.source]} ${name()}${overrides.length ? ` + ${overrides.join(' + ')} override` : ''}`
  }
  const choices = (): Choice[] => {
    const from = top()
    if (!from) return []
    const scope = from.source as Scope
    const kind = from.role === 'override' ? 'override' : 'full copy'
    const other: Scope = scope === 'user' ? 'project' : 'user'
    const target = `${props.discovery.scopes[other]}/${name()}.md`
    const occupied = layers().find((layer) => layer.source === other)
    const after = [...below(from).filter((layer) => layer !== occupied), { ...from, source: other }]
    const ordered = after.toSorted((a, b) => order(a.source) - order(b.source))
    const move: Choice = {
      id: `to-${other}`,
      label: `Move to ${other}`,
      effect: {
        writes: { path: target, kind },
        removes: from.path,
        applies: describe(ordered),
        reaches: other,
      },
      ...(other === 'project' && !projectScope()
        ? { blocked: "This project's setup isn't trusted: choose it in the Extensions panel first" }
        : occupied
          ? { blocked: `${display(occupied.path)} exists: remove it first, then move` }
          : {}),
      run: async () => {
        const { path } = await api.action(MoveDefinitionAction, {
          name: name(),
          from: scope,
          to: other,
        })
        return `${name()} → ${other} · ${display(path)}`
      },
    }
    const rest = below(from)
    const remove: Choice = {
      id: 'remove',
      label: rest.length ? `Back to ${label[rest.at(-1)!.source]}` : 'Delete',
      effect: { removes: from.path, applies: describe(rest), reaches: scope },
      run: async () => {
        await api.action(DeleteDefinitionAction, { name: name(), scope })
        return `${name()}: removed ${display(from.path)}`
      },
    }
    return [move, remove]
  }
  const chosen = () => choices().find((choice) => choice.id === picked())

  async function run(choice: Choice, writer: string) {
    const moved = props.onMoved
    setPending(true)
    setError(undefined)
    try {
      const text = await writingAs(writer, () => choice.run())
      writingAs(writer, () => {
        setOpen(false)
        moved(text)
      })
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <Popover
      open={open()}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setPicked(undefined)
          setError(undefined)
        }
      }}
    >
      <PopoverTrigger
        aria-label={`Move agent ${name()} to another scope`}
        class={rowAction}
        title="Where it lives: move it to user or project, or remove this file"
      >
        scope
      </PopoverTrigger>
      <PopoverContent align="end" class="grid w-96 gap-2.5 p-3 text-[0.75rem]">
        <div class="section-label">Where {name()} lives</div>
        <Show
          when={top()}
          fallback={
            <p class="text-muted-foreground">
              Only the built-in file. Open it and save to user or project: that writes an override
              with only your changes, and later built-in updates still reach it.
            </p>
          }
        >
          <ol class="grid gap-0.5 font-mono text-[0.6875rem]">
            <For each={layers()} keyed={(layer) => layer.path}>
              {(layer) => (
                <li
                  class={layer().role === 'hidden' ? 'text-muted-foreground/50 line-through' : ''}
                >
                  <span class="text-foreground/85">{label[layer().source]}</span>
                  <span class="text-muted-foreground">
                    {' '}
                    {layer().role === 'override'
                      ? 'override'
                      : layer().role === 'hidden'
                        ? 'hidden'
                        : 'applies'}{' '}
                    · {display(layer().path)}
                  </span>
                </li>
              )}
            </For>
          </ol>
          <SegmentedControl
            aria-label={`What to do with ${name()}`}
            bind={[() => picked() ?? '', setPicked]}
            class="self-start"
          >
            <For each={choices()} keyed={(choice) => choice.id}>
              {(choice) => (
                <SegmentedControlItem
                  aria-label={`${choice().label} for ${name()}`}
                  class="rounded-[5px] px-2 py-0.5 text-[0.75rem] data-checked:bg-accent"
                  value={choice().id}
                >
                  {choice().label}
                </SegmentedControlItem>
              )}
            </For>
          </SegmentedControl>
          <Show when={chosen()}>
            {(choice) => (
              <>
                <EffectLine display={display} effect={choice().effect} />
                <Show when={choice().blocked}>
                  {(reason) => <p class="text-[0.7188rem] text-warning">{reason()}</p>}
                </Show>
                <Show when={error()}>
                  {(text) => (
                    <p class="font-mono text-[0.6875rem] break-words text-error">{text()}</p>
                  )}
                </Show>
                <div class="flex justify-end gap-1">
                  <Button
                    class="h-7 px-2 text-[0.75rem]"
                    onClick={() => setOpen(false)}
                    size="sm"
                    variant="ghost"
                  >
                    Cancel
                  </Button>
                  <Button
                    aria-label={`Confirm ${choice().label.toLowerCase()} for ${name()}`}
                    class="h-7 px-3 text-[0.75rem]"
                    data-agent-confirm={`${choice().label} for ${name()}?`}
                    disabled={!!choice().blocked || pending()}
                    onClick={(_, details) => run(choice(), details.source)}
                    size="sm"
                  >
                    {pending() ? 'Working…' : choice().label}
                  </Button>
                </div>
              </>
            )}
          </Show>
        </Show>
      </PopoverContent>
    </Popover>
  )
}

const order = (source: Source) => ({ builtin: 0, user: 1, project: 2 })[source]

const rowAction =
  'flex h-5 items-center gap-1 rounded px-1 font-mono text-[0.6563rem] text-muted-foreground/35 transition-colors group-hover/row:text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:text-muted-foreground disabled:pointer-events-none data-open:bg-accent data-open:text-foreground pointer-coarse:text-muted-foreground'
