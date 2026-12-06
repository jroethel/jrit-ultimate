import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { matchesShortcut } from '@ui-sdk/core'
import { Button } from '@/components/ui/button.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { Kbd, KbdGroup } from '@/components/ui/kbd.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import {
  api,
  chordOf,
  errorMessage,
  formatKeys,
  ROOT,
  sameKeys,
  touchKeyboard,
  useAction,
  useCommands,
} from '@/sdk/solid'
import { ListAction, ResetAction, SetAction as SetKeysAction } from '../shortcuts/refs.ts'
import { GetAction, SetAction } from './refs.ts'
import type { RetractSettings } from './refs.ts'

const COMMAND = 'retract.last'
const DELAYS = [0, 500, 1000, 2000, 3000]
const WINDOWS = [3000, 5000, 10_000, 15_000, 30_000]

const seconds = (ms: number) => `${ms / 1000}s`

function Choice(props: {
  label: string
  hint: string
  value: number
  options: number[]
  onChange: (value: number) => Promise<unknown>
}) {
  const options = () =>
    props.options.includes(props.value)
      ? props.options
      : [...props.options, props.value].toSorted((a, b) => a - b)
  return (
    <div class="flex flex-col gap-1.5 text-[12.5px]">
      <span>
        {props.label}
        <span class="block font-mono text-[11px] text-muted-foreground">{props.hint}</span>
      </span>
      <SegmentedControl<string>
        aria-label={props.label}
        bind={[() => String(props.value), (value) => void props.onChange(Number(value))]}
        class="self-start"
      >
        <For each={options()}>
          {(option) => (
            <SegmentedControlItem
              class="pointer-coarse:h-9 pointer-coarse:px-2.5"
              value={String(option)}
            >
              {seconds(option)}
            </SegmentedControlItem>
          )}
        </For>
      </SegmentedControl>
    </div>
  )
}

function Chord(props: { keys: string }) {
  return (
    <KbdGroup>
      <For each={formatKeys(props.keys)}>
        {(key) => <Kbd class="font-mono text-[10.5px]">{key}</Kbd>}
      </For>
    </KbdGroup>
  )
}

const modifiers = new Set(['mod', 'ctrl', 'alt', 'shift'])
const onlyModifiers = (chord: string) => chord.split('+').every((part) => modifiers.has(part))

function Recording(props: { onDone: (keys?: string) => void }) {
  const [held, setHeld] = createSignal('')
  const [refused, setRefused] = createSignal(false)
  let input: HTMLInputElement | undefined
  onSettled(() => input?.focus())
  return (
    <Input
      aria-label="Recording the Retract shortcut"
      class="h-6 w-40 border-brand/60 px-1.5 text-right text-[11px] text-brand ring-2 ring-brand/25 placeholder:text-brand/70 pointer-coarse:h-9"
      onBlur={() => props.onDone()}
      onKeyDown={(event: KeyboardEvent) => {
        event.preventDefault()
        if (event.key === 'Escape') return props.onDone()
        const chord = chordOf(event)
        if (!chord || onlyModifiers(chord)) return setHeld(chord)
        if (!matchesShortcut(event, chord)) {
          setHeld('')
          return setRefused(true)
        }
        props.onDone(chord)
      }}
      onKeyUp={(event: KeyboardEvent) => {
        const chord = chordOf(event)
        setHeld(chord && onlyModifiers(chord) ? chord : '')
      }}
      placeholder={
        refused()
          ? 'not usable, try other keys'
          : touchKeyboard()
            ? 'press keys on a keyboard'
            : 'press keys…'
      }
      readonly
      ref={(element: HTMLInputElement) => (input = element)}
      title="Press the new keys; Esc cancels"
      value={held() ? `${formatKeys(held()).join('')}…` : ''}
    />
  )
}

function ShortcutRow() {
  const commands = useCommands()
  const command = createMemo(() => commands().find((item) => item.id === COMMAND))
  const shortcuts = useAction(ListAction, null, { conversation: ROOT })
  const [recording, setRecording] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const changed = () => Object.hasOwn(shortcuts.data() ?? {}, COMMAND)
  const write = (call: Promise<unknown>) =>
    call.then(
      () => {
        setError(undefined)
        return shortcuts.refetch()
      },
      (failure: unknown) => setError(errorMessage(failure)),
    )
  const record = (keys: string) => {
    const defaults = command()?.defaultKeys
    return write(
      defaults && sameKeys(keys, defaults)
        ? api.action(ResetAction, { id: COMMAND })
        : api.action(SetKeysAction, { id: COMMAND, keys }),
    )
  }
  return (
    <div class="flex flex-col gap-1.5 text-[12.5px]">
      <div class="flex items-center justify-between gap-3">
        <span>
          Shortcut
          <span class="block font-mono text-[11px] text-muted-foreground">
            only while a Retract row shows
          </span>
        </span>
        <Show
          when={recording()}
          fallback={
            <Button
              aria-label="Record the Retract shortcut"
              class="h-6 min-w-12 justify-end gap-1 rounded-md border border-border/70 px-1.5 font-mono text-[11px] font-normal text-muted-foreground hover:bg-accent/60 focus-visible:border-ring pointer-coarse:h-9"
              onClick={() => setRecording(true)}
              size={null}
              title="Record new keys: press this, then the keys; Esc cancels"
              variant={null}
            >
              <Show when={command()?.keys} fallback={<span>off</span>}>
                {(keys) => <Chord keys={keys()} />}
              </Show>
            </Button>
          }
        >
          <Recording
            onDone={(keys) => {
              setRecording(false)
              if (keys) void record(keys)
            }}
          />
        </Show>
      </div>
      <Show when={changed()}>
        <div class="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
          <span class="text-brand/80">
            {shortcuts.data()?.[COMMAND] === null ? 'turned off' : 'changed'}
          </span>
          <span class="text-muted-foreground/60">
            · default {formatKeys(command()?.defaultKeys ?? '').join('')}
          </span>
          <Button
            class="ml-auto h-6 px-1.5 font-mono text-[11px] font-normal pointer-coarse:h-9"
            onClick={() => write(api.action(ResetAction, { id: COMMAND }))}
            size={null}
            variant="ghost"
          >
            Reset
          </Button>
        </div>
      </Show>
      <Show when={error()}>
        <p class="font-mono text-[11px] break-words text-error">{error()}</p>
      </Show>
    </div>
  )
}

export function RetractPanel() {
  const settings = useAction(GetAction, null, { conversation: ROOT })
  const [error, setError] = createSignal<string>()
  const save = (patch: Partial<RetractSettings>) =>
    api.action(SetAction, patch).then(
      () => {
        setError(undefined)
        return settings.refetch()
      },
      (failure: unknown) => setError(errorMessage(failure)),
    )
  return (
    <Show
      when={settings.data()}
      fallback={
        <p class="p-3 font-mono text-[11.5px] text-muted-foreground">
          {settings.error() ? errorMessage(settings.error()) : 'loading…'}
        </p>
      }
    >
      {(data) => (
        <div class="pb-4">
          <h3 class="section-label px-3 pt-3 pb-1.5">Retract</h3>
          <p class="px-3 pb-3 text-[12px] leading-snug text-muted-foreground">
            Take back a message you just sent: press Retract under the composer, or the shortcut.
            Your text comes back. Later, retract from the message itself.
          </p>
          <div class="flex flex-col gap-4 px-3">
            <Choice
              hint={
                data().sendDelayMs
                  ? `holds each send ${seconds(data().sendDelayMs)}; nothing reaches the agent before`
                  : 'sends at once'
              }
              label="Send delay"
              onChange={(sendDelayMs) => save({ sendDelayMs })}
              options={DELAYS}
              value={data().sendDelayMs}
            />
            <Choice
              hint={
                data().windowMs
                  ? `Retract shows ${seconds(data().windowMs)} after a send`
                  : 'no Retract row; retract from the message'
              }
              label="Retract window"
              onChange={(windowMs) => save({ windowMs })}
              options={[0, ...WINDOWS]}
              value={data().windowMs}
            />
            <label class="flex items-center justify-between gap-3 text-[12.5px]">
              <span>
                Confirm a later retract
                <span class="block font-mono text-[11px] text-muted-foreground">
                  {data().confirm
                    ? 'retracting from a message shows a preview first'
                    : 'retracting from a message happens at once'}
                </span>
              </span>
              <Switch
                aria-label="Confirm a later retract"
                bind={[() => data().confirm, (confirm) => void save({ confirm })]}
              />
            </label>
            <ShortcutRow />
          </div>
          <Show when={error()}>
            <p class="mt-3 px-3 font-mono text-[11px] break-words text-error">{error()}</p>
          </Show>
          <p class="mt-4 px-3 font-mono text-[10.5px] leading-snug text-muted-foreground/70">
            Saved for this machine in ~/.ultimate/settings.json under "retract".
          </p>
        </div>
      )}
    </Show>
  )
}
