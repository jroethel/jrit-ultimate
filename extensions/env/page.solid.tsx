import { ChevronRight } from '@lucide/solid'
import { createSignal, For, Show, untrack } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { ROOT, api, errorMessage, keepLast } from '@/sdk/solid'
import { useAction } from '@/sdk/solid'
import { SetAction, ViewAction } from './refs.ts'
import type { EnvGroup, EnvRow, EnvView } from './refs.ts'

const GROUPS: [EnvGroup, string, string][] = [
  ['yours', 'You can change these', 'Saved values apply from the next start.'],
  [
    'starts',
    'Read where Ultimate starts',
    'Set these in the environment of the command that starts Ultimate; its settings apply too late for them.',
  ],
  ['secret', 'Secrets', 'Values never show here. Add them in the Secrets panel (⌘K → Secrets).'],
  ['harness', 'Set by Ultimate itself', ''],
]
const SOURCE = { settings: 'your env settings', process: 'the environment at start' } as const
const link = 'h-auto font-mono text-[0.6875rem] font-normal text-link'
const act = 'h-auto font-mono text-[0.6875rem] font-normal text-brand hover:underline'
const plain = { class: link, size: null, variant: null } as const
const quiet = `${act} text-muted-foreground hover:text-foreground`
const heading = 'flex items-center gap-2 border-b border-border/60 pb-1.5 section-label'
const small = 'mt-1 text-[0.6875rem] leading-snug empty:hidden'
const named = (label: string, of: string) => ({ 'aria-label': `${label}: ${of}`, children: label })
const useView = () =>
  useAction(ViewAction, null, { conversation: ROOT, onError: keepLast, focus: true })

const live = (row: EnvRow) =>
  row.value === null
    ? `not set · ${row.default}`
    : `${row.value} · ${SOURCE[row.from ?? 'process']}`

const savedLine = (row: EnvRow) =>
  row.saved === null || row.saved === row.value
    ? undefined
    : `saved: ${row.saved} · applies from the next start`

function SaveButton(props: { name: string; disabled: boolean; save: () => void }) {
  return (
    <Button
      disabled={props.disabled}
      onClick={() => props.save()}
      size="xs"
      {...named('Save', props.name)}
    />
  )
}

function EditableRow(props: { row: EnvRow; refetch: () => Promise<unknown> }) {
  const name = untrack(() => props.row.name)
  const [draft, setDraft] = createSignal<string>()
  const [error, setError] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const row = () => props.row
  const empty = () => draft() !== undefined && !draft()!.trim()
  const save = async (value: string | null) => {
    setBusy(true)
    setError(undefined)
    try {
      await api.action(SetAction, { name, value })
      setDraft(undefined)
      await props.refetch()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }
  const commit = () => {
    const value = draft()?.trim()
    return value ? save(value) : undefined
  }
  return (
    <div class="border-b border-border/40 py-3 last:border-b-0">
      <div class="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
        <span class="font-mono text-[0.75rem] font-medium break-all">{name}</span>
        <span
          class="ml-auto min-w-0 max-w-full truncate font-mono text-[0.7188rem] text-muted-foreground"
          title={live(row())}
        >
          {live(row())}
        </span>
        <Button
          {...plain}
          class={quiet}
          disabled={busy()}
          onClick={() => setDraft(row().saved ?? row().value ?? '')}
          {...named('Change', name)}
        />
        <Show when={row().saved !== null}>
          <Button
            {...plain}
            class={quiet}
            disabled={busy()}
            onClick={() => save(null)}
            {...named('Remove', name)}
          />
        </Show>
      </div>
      <p class="text-[0.75rem] leading-snug text-muted-foreground">{row().does}</p>
      <p class={`${small} text-muted-foreground`}>{row().who}</p>
      <p class={`${small} text-muted-foreground`}>{savedLine(row())}</p>
      <p class={`${small} text-warning`}>
        {[
          empty() && 'An empty value cannot be saved. Remove the name instead.',
          typeof error() === 'string' && `Not changed: ${error()}`,
        ]
          .filter(Boolean)
          .join(' ')}
      </p>
      <Show when={draft() !== undefined}>
        <div class="mt-2 flex max-w-xl flex-wrap items-center gap-1.5">
          <Input
            aria-label={`Value of ${name}`}
            class="min-w-40 flex-1"
            disabled={busy()}
            onValueChange={(value) => setDraft(value)}
            value={draft()}
          />
          <SaveButton disabled={busy() || empty()} name={name} save={commit} />
          <Button
            {...plain}
            class={quiet}
            disabled={busy()}
            onClick={() => setDraft(undefined)}
            {...named('Cancel', name)}
          />
        </div>
      </Show>
    </div>
  )
}

function ReadOnlyRow(props: { row: EnvRow }) {
  const row = () => props.row
  const shown = () => (row().group === 'secret' ? (row().set ? 'set' : 'not set') : live(row()))
  return (
    <div class="border-b border-border/40 py-3 last:border-b-0">
      <div class="flex min-h-6 flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="font-mono text-[0.75rem] font-medium break-all">{row().name}</span>
        <span
          class="ml-auto min-w-0 max-w-full truncate font-mono text-[0.7188rem] text-muted-foreground"
          title={row().value ?? undefined}
        >
          {shown()}
        </span>
      </div>
      <p class="text-[0.75rem] leading-snug text-muted-foreground">{row().does}</p>
      <p class={`${small} text-muted-foreground`}>{row().who}</p>
      <p class={`${small} text-warning`}>{row().problem}</p>
    </div>
  )
}

function AddName(props: { refetch: () => Promise<unknown> }) {
  const [name, setName] = createSignal('')
  const [value, setValue] = createSignal('')
  const [error, setError] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const ready = () => !!name().trim() && !!value().trim()
  const add = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await api.action(SetAction, { name: name().trim(), value: value().trim() })
      setName('')
      setValue('')
      await props.refetch()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div class="border-b border-border/40 py-3 last:border-b-0">
      <div class="flex max-w-xl flex-wrap items-center gap-1.5">
        <Input
          aria-label="New name"
          class="w-52"
          disabled={busy()}
          onValueChange={setName}
          placeholder="NAME"
          value={name()}
        />
        <Input
          aria-label="New value"
          class="min-w-32 flex-1"
          disabled={busy()}
          onValueChange={setValue}
          placeholder="value"
          value={value()}
        />
        <SaveButton disabled={busy() || !ready()} name="the new name" save={() => add()} />
      </div>
      <p class={`${small} text-warning`}>
        {typeof error() === 'string' ? `Not added: ${error()}` : ''}
      </p>
    </div>
  )
}

function Group(props: {
  view: EnvView
  group: EnvGroup
  title: string
  note: string
  refetch: () => Promise<unknown>
}) {
  const rows = () => props.view.rows.filter((row) => row.group === group)
  const group = untrack(() => props.group)
  return (
    <Show when={rows().length}>
      <h3 class={`${heading} mt-5`}>{props.title}</h3>
      <p class="mt-1.5 text-[0.7188rem] leading-snug text-muted-foreground">{props.note}</p>
      <Show
        when={group === 'harness'}
        fallback={
          <>
            <For each={rows()} keyed={(row) => row.name}>
              {(row) =>
                group === 'yours' ? (
                  <EditableRow refetch={props.refetch} row={row()} />
                ) : (
                  <ReadOnlyRow row={row()} />
                )
              }
            </For>
            <Show when={group === 'yours'}>
              <AddName refetch={props.refetch} />
            </Show>
          </>
        }
      >
        <Collapsible class="border-b border-border/40">
          <CollapsibleTrigger class="group/harness flex w-full items-center gap-2 py-2.5 text-left text-[0.8125rem] outline-none hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRight class="size-3 text-muted-foreground/60 transition-transform group-data-open/harness:rotate-90" />
            Show the {rows().length} names
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div class="pb-1">
              <For each={rows()} keyed={(row) => row.name}>
                {(row) => <ReadOnlyRow row={row()} />}
              </For>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </Show>
    </Show>
  )
}

export function EnvSummary() {
  const read = useView()
  const counted = () => read.data()?.rows.filter((row) => row.group !== 'harness') ?? []
  const set = () => counted().filter((row) => row.set).length
  return <>{counted().length ? `${set()} of ${counted().length} set` : ''}</>
}

export function Env() {
  const read = useView()
  const waiting = () => read.error()?.message ?? 'Reading the environment…'
  return (
    <Show when={read.data()} fallback={<p class="px-3 section-label">{waiting()}</p>}>
      {(view) => (
        <div class="px-3">
          <p class="text-[0.75rem] leading-snug text-muted-foreground">
            The environment variables Ultimate reads. Saves go to the{' '}
            <span class="font-mono">env</span> block of{' '}
            <span class="font-mono">{view().settingsPath}</span> and apply from the next start; the
            bash tool, test runs, lander checks and previews inherit them.
          </p>
          <Show when={view().preview}>
            <p class="mt-1.5 text-[0.75rem] leading-snug text-warning">
              This is a preview: it shows its own process, and changes here go to its throwaway
              home.
            </p>
          </Show>
          <For each={GROUPS} keyed={false}>
            {(group) => (
              <Group
                group={group()[0]}
                note={group()[2]}
                refetch={read.refetch}
                title={group()[1]}
                view={view()}
              />
            )}
          </For>
        </div>
      )}
    </Show>
  )
}
