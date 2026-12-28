import { ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createSignal, For, Show, untrack } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Textarea } from '@/components/ui/input.solid.tsx'
import { NumberInput } from '@/components/ui/number-input.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { ROOT, api, commandApplies, errorMessage, formatAgo, keepLast } from '@/sdk/solid'
import { runCommand, useAction, useCommands, useEnabled } from '@/sdk/solid'
import { JritTag } from '../done/ui.solid.tsx'
import { ScopeAction, SetAction, ViewAction } from './refs.ts'
import type { Control, ControlId, HooksView, Listed, LookupUse, Undescribed } from './refs.ts'

const HOOKS: Record<ControlId, [name: string, does: string]> = {
  checklist: ['Compacting checklist', 'What the summary must hold whenever @ultimate compacts.'],
  memoryLookup: ['Memory lookup', 'Adds the project memories that fit, before @ultimate answers.'],
  wakeNote: ['Wake-up note', 'What @ultimate is told right after a compaction, to carry on.'],
  compactionNudge: [
    'Compaction nudge',
    'Offers Compact now once @ultimate’s context is this full.',
  ],
  keepWarm: ['Cache keep-warm', 'Pings the model while you are away, on your plan.'],
}
const GROUPS: [Listed['group'], string][] = [
  ['notes', 'Notes added before a message'],
  ['failures', 'When something fails'],
  ['reports', 'Results sent on'],
  ['alone', 'Runs by itself'],
  ['prompt', 'Text in every prompt'],
  ['safety', 'Safety and plumbing, always on'],
]
const LAYERS = { default: 'built-in', user: 'your setting', project: 'this project only' }
const link = 'h-auto font-mono text-[0.6875rem] font-normal text-link'
const act = 'h-auto font-mono text-[0.6875rem] font-normal text-brand hover:underline'
const plain = { class: link, size: null, variant: null } as const
const quiet = `${act} text-muted-foreground hover:text-foreground`
const small = 'mt-1 text-[0.6875rem] leading-snug empty:hidden'
const named = (label: string, of: string) => ({ 'aria-label': `${label}: ${of}`, children: label })
const heading = 'flex items-center gap-2 border-b border-border/60 pb-1.5 section-label'
const useHooks = () =>
  useAction(ViewAction, null, { conversation: ROOT, onError: keepLast, focus: true })
const used = (at: number | null) =>
  at === null ? 'last use not recorded' : `last used ${formatAgo(at, Date.now(), { ago: true })}`
const share = (use: { messages: number; withMemory: number }) =>
  `${Math.round((use.withMemory / use.messages) * 100)}% of ${use.messages} message${use.messages === 1 ? '' : 's'}`
const gap = (at: Undescribed) => `${at.extension}/${at.file}: ${at.places} without a description`

function lookupUse({ now, before }: LookupUse) {
  const earlier = before?.messages ? `; ${share(before)} before` : ''
  return now?.messages
    ? `Added a memory to ${share(now)} since ${new Date(now.since).toLocaleDateString()}${earlier}. This counts activity, not whether it helps.`
    : `Nothing counted yet${earlier}.`
}

export function HooksSummary() {
  const read = useHooks()
  const on = () => (read.data()?.controls ?? []).flatMap(({ value }) => value.on ?? [])
  return <>{on().length ? `${on().filter(Boolean).length} of ${on().length} switches on` : ''}</>
}

function Hook(props: { control: Control; view: HooksView; refetch: () => Promise<unknown> }) {
  const id = untrack(() => props.control.id)
  const [name, does] = HOOKS[id]
  const [state, setState] = createSignal<true | string>()
  const [draft, setDraft] = createSignal<string>()
  const [dropping, setDropping] = createSignal(false)
  const busy = () => state() === true
  const value = () => props.control.value
  const own = () => props.control.from === 'project'
  const ownText = () => value().text !== props.control.builtIn.text
  const empty = () => draft() !== undefined && !draft()!.trim()
  const write = (sent: Promise<unknown>, after: () => void) => {
    const refetch = props.refetch
    setState(true)
    const failed = (error: unknown) => setState(errorMessage(error))
    const saved = sent.then(refetch).then(after)
    return saved.then(() => setState(undefined), failed)
  }
  const set = (change: { on?: boolean; text?: string | null; percent?: number }) =>
    write(api.action(SetAction, { id, value: change }), () => 'text' in change && setDraft())
  const scope = () => {
    if (own() && value().text !== undefined && (ownText() || props.control.problem) && !dropping())
      return setDropping(true)
    const to = own() ? 'user' : 'project'
    return write(api.action(ScopeAction, { id, scope: to }), () => setDropping(false))
  }
  const percent = (next: number | null) =>
    next !== null && next !== value().percent && void set({ percent: next })
  const flip = (on: boolean) => void set({ on })
  const text = () =>
    draft() !== undefined ? 'Changed, not saved' : `${ownText() ? 'Your' : 'Built-in'} text`
  const warnings = () => [
    empty() && 'An empty text cannot be saved. Go back to the default instead.',
    typeof state() === 'string' && `Not changed: ${state()}`,
    props.control.problem,
    props.control.idle && `Does nothing at the moment: ${props.control.idle}.`,
    props.control.changedInAutomations && 'Changed in the Automations tab; this shows what runs.',
    dropping() && 'That removes the text written for this project. Press again to do it.',
  ]
  const notes = () => [
    id === 'memoryLookup' && lookupUse(props.view.lookup),
    id === 'keepWarm' && 'A ping already waiting sends nothing once this is off.',
    own() && 'Saved in this project’s .ultimate/settings.json; commit it to keep git clean.',
  ]
  return (
    <Collapsible class="border-b border-border/40 py-3 last:border-b-0">
      <div class="flex min-h-6 items-center gap-3">
        <span class="mr-auto text-[0.8125rem] font-medium">{name}</span>
        <Show when={value().percent !== undefined}>
          <span class="flex items-center section-label">
            <NumberInput
              aria-label="Compaction nudge percent"
              class="mr-1 w-8 text-right text-foreground"
              disabled={busy()}
              max={99}
              min={1}
              onValueChange={(next, details) => details.source === 'agent' && percent(next)}
              onValueCommit={percent}
              value={value().percent}
            />
            %
          </span>
        </Show>
        <Show when={value().text !== undefined}>
          <CollapsibleTrigger class={act} {...named('Edit text', name)} />
        </Show>
        <Show when={value().on !== undefined}>
          <Switch aria-label={name} checked={value().on} disabled={busy()} onCheckedChange={flip} />
        </Show>
      </div>
      <p class="text-[0.75rem] leading-snug text-muted-foreground">{does}</p>
      <p class={`${small} text-warning`}>{warnings().filter(Boolean).join(' ')}</p>
      <CollapsibleContent class="mt-2.5 rounded-md border border-border/70 bg-card">
        <Textarea
          aria-label={`Text of the ${name}`}
          autoResize
          class="max-h-80 min-h-16 resize-none border-0 bg-transparent px-3 font-mono text-[0.75rem] focus-visible:ring-0"
          disabled={busy()}
          onValueChange={(next) => void setDraft(next === value().text ? undefined : next)}
          value={draft() ?? value().text}
        />
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 px-3 py-1.5 section-label">
          <span class="mr-auto">{text()}</span>
          <Button
            {...plain}
            class={act}
            disabled={busy() || !(ownText() || props.control.problem || draft() !== undefined)}
            onClick={() => set({ text: null })}
            {...named('Back to default', name)}
          />
          <Button
            disabled={busy() || draft() === undefined || empty()}
            onClick={() => set({ text: draft() })}
            size="xs"
            {...named('Save', name)}
          />
        </div>
      </CollapsibleContent>
      <div class="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 section-label">
        <span class="mr-auto">
          @ultimate
          {value().on === undefined && ' · always on'} · {used(props.control.lastUsed)} ·{' '}
          {LAYERS[props.control.from]}
          {own() ? '' : ', every project'}
        </span>
        <Button
          {...plain}
          class={quiet}
          disabled={busy() || !props.view.projectSettings}
          onClick={scope}
          {...named(own() ? 'Use every project’s setting' : 'Set for this project', name)}
        />
      </div>
      <p class={`${small} text-muted-foreground`}>{notes().filter(Boolean).join(' ')}</p>
    </Collapsible>
  )
}

function Other(props: { item: Listed }) {
  const commands = useCommands()
  const target = () =>
    commands().find((command) => command.id === props.item.open && commandApplies(command))
  const open = () => runCommand(props.item.open!)
  return (
    <li class="grid gap-x-4 py-1.5 sm:grid-cols-[11rem_minmax(0,1fr)_12rem]">
      <span class="text-[0.7813rem]">{props.item.name}</span>
      <span class="text-[0.75rem] leading-snug text-muted-foreground">
        {props.item.does}
        <span class="block section-label opacity-70">
          {props.item.when} · {props.item.who}
        </span>
      </span>
      <span class="section-label sm:text-right">
        <Show when={target()} fallback={props.item.reason}>
          <Button {...plain} {...named(target()!.title, props.item.name)} onClick={open} />
        </Show>
        <span class="block opacity-70">
          {props.item.on ? 'on' : 'off'} · {used(props.item.lastUsed)}
        </span>
      </span>
    </li>
  )
}

function Group(props: { title: string; count: number; children: JSX.Element }) {
  return (
    <Collapsible class="border-b border-border/40">
      <CollapsibleTrigger class="group/hooks flex w-full items-center gap-2 py-2.5 text-left text-[0.8125rem] outline-none hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight class="size-3 text-muted-foreground/60 transition-transform group-data-open/hooks:rotate-90" />
        {props.title}
        <span class="ml-auto section-label">{props.count}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul class="pb-2 pl-5">{props.children}</ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function Hooks() {
  const read = useHooks()
  const done = useEnabled('done')
  const waiting = () => read.error()?.message ?? 'Reading the hooks…'
  return (
    <Show when={read.data()} fallback={<p class="px-3 section-label">{waiting()}</p>}>
      {(view) => (
        <div class="px-3">
          <p class="text-[0.75rem] leading-snug text-muted-foreground">
            What Ultimate does to your agents by itself. A hook applies to every project unless you
            set it for this one.
            <Show when={!view().projectSettings}>
              {' That cannot be chosen now: this project’s own setup is not in use. '}
              <Button {...plain} onClick={() => runCommand('manager.open')}>
                Choose it in Extensions
              </Button>
            </Show>
          </p>
          <h3 class={`${heading} mt-4`}>You can change these {done() && <JritTag />}</h3>
          <For each={view().controls} keyed={(control) => control.id}>
            {(control) => <Hook control={control()} refetch={read.refetch} view={view()} />}
          </For>
          <h3 class={`${heading} mt-5`}>Everything else</h3>
          <For each={GROUPS} keyed={false}>
            {(group) => {
              const items = () => view().listed.filter((item) => item.group === group()[0])
              return (
                <Group count={items().length} title={group()[1]}>
                  <For each={items()} keyed={(item) => item.name}>
                    {(item) => <Other item={item()} />}
                  </For>
                </Group>
              )
            }}
          </For>
          <Show when={view().undescribed.length + view().unreadable.length}>
            {(count) => (
              <Group count={count()} title="Not described yet">
                <For each={[...view().undescribed.map(gap), ...view().unreadable]} keyed={false}>
                  {(place) => <li class="py-1 section-label break-words">{place()}</li>}
                </For>
              </Group>
            )}
          </Show>
        </div>
      )}
    </Show>
  )
}
