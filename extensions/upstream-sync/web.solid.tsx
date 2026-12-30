import { CircleHelp, ServerCogIcon } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { NumberInput } from '@/components/ui/number-input.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { Row, Rows } from '@/components/ui/rows.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import {
  api,
  cn,
  defineWebExtension,
  errorMessage,
  formatAgo,
  openPanel,
  provide,
  ROOT,
  showSurface,
  useAction,
  useNow,
  useRestart,
  useSystem,
} from '@/sdk/solid'
import { InboxItems } from '../inbox/ui.solid.tsx'
import type { InboxItem } from '../inbox/ui.solid.tsx'
import {
  ApproveAction,
  CheckAction,
  HostAction,
  SetAction,
  SkipAction,
  StateAction,
} from './refs.ts'
import type { Freshness, Patch, Status } from './refs.ts'

const FRESHNESS: { value: Freshness; label: string; hint: string }[] = [
  { value: 'latest', label: 'latest', hint: 'HazAT’s newest commit' },
  { value: 'quiet', label: 'quiet', hint: 'newest, after a 3 h pause' },
  { value: '24h', label: '24h', hint: 'commits a day old' },
  { value: '48h', label: '48h', hint: 'commits two days old' },
]

const TONE: Record<string, string> = {
  current: 'text-muted-foreground',
  skipped: 'text-muted-foreground',
  waiting: 'text-muted-foreground',
  checking: 'text-muted-foreground',
  retrying: 'text-warning',
  merged: 'text-brand',
  pending: 'text-warning',
  conflict: 'text-warning',
  refused: 'text-warning',
  failed: 'text-destructive',
}

function Heading(props: { children: string }) {
  return <h3 class="section-label px-3 pt-3 pb-1.5">{props.children}</h3>
}

const place = (timeZone: string) => timeZone.split('/').pop()?.replace('_', ' ')
const openSyncPanel = () => {
  showSurface('agent')
  openPanel('upstream-sync')
}

function HelpPart(props: { title: string; children: JSX.Element }) {
  return (
    <section class="grid gap-1 [&_code]:font-mono [&_code]:text-[11px] [&_code]:text-foreground/85">
      <h3 class="section-label text-foreground/85">{props.title}</h3>
      {props.children}
    </section>
  )
}

function HelpRow(props: { name: string; children: JSX.Element }) {
  return (
    <li class="grid grid-cols-[5.5rem_1fr] gap-2">
      <span class="font-mono text-[11px] text-foreground/85">{props.name}</span>
      <span class="text-muted-foreground">{props.children}</span>
    </li>
  )
}

function SyncHelp(props: { at: string; timeZone: string; retries: number; delay: number }) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label="How the upstream sync works"
        class="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-open:bg-accent data-open:text-foreground"
        title="How the upstream sync works"
      >
        <CircleHelp class="size-3.5" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="How the upstream sync works"
        class="grid max-h-(--available-height) w-88 gap-3 overflow-y-auto p-3 text-[12px] leading-snug"
      >
        <HelpPart title="The daily check">
          <p class="text-muted-foreground">
            At {props.at} {place(props.timeZone)}: fetches HazAT and the fork, then picks the target
            by freshness. That holds for every sync, asked or auto-merged.
          </p>
          <ol class="grid gap-0.5 pt-1">
            <HelpRow name="latest">HazAT's newest commit</HelpRow>
            <HelpRow name="quiet">newest after a 3 h pause; else retries hourly</HelpRow>
            <HelpRow name="24h · 48h">newest first-parent commit at least that old</HelpRow>
          </ol>
          <p class="pt-1 text-muted-foreground">
            <Show when={props.retries} fallback="A failed fetch (no network) is refused at once.">
              A failed fetch (no network) retries {props.retries}× every {minutes(props.delay)} min
              before it is refused; an approve waiting on it merges after the retry.
            </Show>
          </p>
        </HelpPart>
        <HelpPart title="Switches and buttons">
          <ol class="grid gap-0.5">
            <HelpRow name="auto-merge">merges without asking; the checks still run</HelpRow>
            <HelpRow name="auto-restart">
              restarts the host after a merge that changed the core or the packages
            </HelpRow>
            <HelpRow name="Merge">
              <code>approve</code>: the same as telling @ultimate “merge” or answering in the Inbox
            </HelpRow>
            <HelpRow name="Skip">drops this range; only newer commits come back</HelpRow>
            <HelpRow name="Check now">checks now instead of at the daily time</HelpRow>
          </ol>
        </HelpPart>
        <HelpPart title="On Merge">
          <p class="text-muted-foreground">
            In a scratch worktree: frozen install, <code>pnpm check</code>,{' '}
            <code>test:affected</code>; then push to the fork and fast-forward the clone. Nothing
            lands on a conflict or a failed check. A merge left unpushed is pushed first, then the
            clone fast-forwards.
          </p>
        </HelpPart>
        <HelpPart title="Results">
          <ol class="grid gap-0.5">
            <HelpRow name="pending">yours: Merge or Skip</HelpRow>
            <HelpRow name="checking">the checks run (about 20 min); nothing to click</HelpRow>
            <HelpRow name="retrying">
              a fetch failed; the next retry time is shown, nothing to click
            </HelpRow>
            <HelpRow name="conflict">
              @ultimate resolves it in a branch; Land resolved merge appears once the merge is
              committed
            </HelpRow>
            <HelpRow name="failed">a check failed: Merge again or Skip</HelpRow>
            <HelpRow name="refused">
              reason shown: a dirty clone, one behind origin, or a fetch that failed every retry
            </HelpRow>
            <HelpRow name="merged">
              core or packages changed: Restart now (update item, status line); other machines
              update their clones
            </HelpRow>
          </ol>
        </HelpPart>
      </PopoverContent>
    </Popover>
  )
}

const useOps = () =>
  useAction(StateAction, null, {
    conversation: ROOT,
    every: (data) => (data?.queued.length ? 2000 : 5000),
  })

const short = (sha?: string) => sha?.slice(0, 8) ?? ''
const minutes = (seconds: number) => Math.round(seconds / 60)
const NOTHING_TO_CLICK = ['checking', 'retrying']
const commits = (status: Status) =>
  `${status.count ?? 0} HazAT commits up to ${short(status.target)}`
const coreLayers = (layers?: string[]) =>
  !!layers?.some((layer) => layer === 'server' || layer === 'lockfile')

function itemTitle(status: Status) {
  if (status.state === 'pending') return `Upstream sync: ${commits(status)}`
  if (status.state === 'conflict')
    return `Upstream sync conflicts in ${status.conflicts?.length ?? 0} files (${short(status.target)})`
  if (status.state === 'failed') return `Upstream sync failed: ${commits(status)}`
  if (status.state === 'checking') return `Upstream sync: checks running for ${commits(status)}`
  return `Upstream sync merged ${status.count ?? 0} HazAT commits: restart owed`
}

function useSyncItems() {
  const ops = useOps()
  const system = useSystem()
  const status = createMemo(() => {
    const current = ops.data()?.status
    if (!current) return undefined
    if (['pending', 'conflict', 'failed', 'checking'].includes(current.state)) return current
    if (current.state === 'merged' && current.restart && system()?.code.coreStale) return current
    return undefined
  })
  const pane = <SyncPane ops={ops} status={status} />
  const since = new Map<string, number>()
  return createMemo((): InboxItem[] => {
    const current = status()
    if (!current) return []
    const resolved = current.state === 'conflict' && ops.data()?.resolved ? ':resolved' : ''
    const key = `upstream-sync:${current.target ?? 'none'}:${current.state}${resolved}`
    if (!since.has(key)) since.set(key, Date.parse(current.checkedAt))
    return [
      {
        key,
        at: since.get(key)!,
        tag: 'upstream',
        title: itemTitle(current),
        gist:
          current.state === 'checking'
            ? `Checks running… ${current.step ?? ''}`.trim()
            : current.layers?.length
              ? `touches ${current.layers.join(', ')}`
              : undefined,
        needsAnswer:
          current.state === 'conflict' ? !!resolved : !NOTHING_TO_CLICK.includes(current.state),
        pane,
      },
    ]
  })
}

function PaneRow(props: { label: string; children: JSX.Element }) {
  return (
    <>
      <dt class="text-muted-foreground">{props.label}</dt>
      <dd class="min-w-0">{props.children}</dd>
    </>
  )
}

function SyncPane(props: { ops: ReturnType<typeof useOps>; status: () => Status | undefined }) {
  return (
    <Show when={props.status()}>{(status) => <SyncBody ops={props.ops} status={status()} />}</Show>
  )
}

function SyncBody(props: { ops: ReturnType<typeof useOps>; status: Status }) {
  const restart = useRestart()
  const [failure, setFailure] = createSignal<string>()
  const queued = () => props.ops.data()?.queued ?? []
  const act = async (ref: typeof CheckAction) => {
    setFailure(undefined)
    try {
      await api.action(ref)
      await props.ops.refetch()
    } catch (error) {
      setFailure(errorMessage(error))
    }
  }
  const state = () => props.status.state
  const core = () => coreLayers(props.status.layers)
  const busy = () => NOTHING_TO_CLICK.includes(state())
  const canApprove = () => state() !== 'conflict' || !!props.ops.data()?.resolved
  return (
    <div
      class="overflow-hidden rounded-lg border border-border/70 bg-card/60"
      data-upstream-sync={state()}
    >
      <div class="space-y-3 px-4 py-3.5">
        <p class="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
          <ServerCogIcon class="size-3.5 text-brand" />
          <span class={cn('font-medium', TONE[state()])}>{state()}</span>
          <Show when={props.status.step}>
            <span>· {props.status.step}</span>
          </Show>
          <span>·</span>
          <span>HazAT → fork</span>
        </p>
        <Show when={state() === 'checking'}>
          <p class="text-[13px] font-medium leading-5">
            Checks running… nothing to click until they finish.
          </p>
        </Show>
        <p class="text-[13px] leading-5">{props.status.message}</p>
        <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-border/60 pt-3 text-[12px]">
          <Show when={props.status.layers?.length}>
            <PaneRow label="Touches">
              <For each={props.status.layers}>
                {(layer, index) => (
                  <>
                    {index() > 0 && ' · '}
                    <span class={coreLayers([layer]) ? 'text-warning' : undefined}>{layer}</span>
                  </>
                )}
              </For>
            </PaneRow>
            <PaneRow label="Restart">
              <Show when={core()} fallback="no: it reloads by itself">
                <span class="text-warning">
                  {state() === 'merged'
                    ? 'owed: the core changed'
                    : 'yes, after the merge: the core changes'}
                </span>
              </Show>
            </PaneRow>
          </Show>
          <Show when={state() !== 'checking' && props.status.conflicts?.length}>
            <PaneRow label="Conflicts">
              <ul class="font-mono text-[11px] text-warning">
                <For each={props.status.conflicts}>
                  {(file) => <li class="truncate">{file}</li>}
                </For>
              </ul>
            </PaneRow>
          </Show>
          <Show when={state() !== 'merged' && props.status.subjects?.length}>
            <PaneRow label="Newest">
              <ul class="font-mono text-[11px] text-muted-foreground">
                <For each={props.status.subjects}>
                  {(subject) => <li class="truncate">{subject}</li>}
                </For>
              </ul>
            </PaneRow>
          </Show>
        </dl>
        <Show when={state() === 'failed' && props.status.log}>
          <pre class="max-h-48 overflow-auto rounded border border-border/70 p-2 font-mono text-[10.5px] whitespace-pre-wrap text-muted-foreground">
            {props.status.log}
          </pre>
        </Show>
        <Show when={state() === 'conflict'}>
          <p class="text-[12px] leading-snug text-muted-foreground">
            <Show
              when={canApprove()}
              fallback={
                <>
                  Conflict in {props.status.conflicts?.join(', ') || 'the merge'}. @ultimate
                  resolves it through a branch; the Land button appears once the merge is resolved
                  and committed.
                </>
              }
            >
              The merge is resolved and committed in the scratch worktree: land it to run the checks
              and push.
            </Show>
          </p>
        </Show>
      </div>
      <footer class="space-y-2 border-t border-border/60 bg-muted/30 px-4 py-3">
        <Show when={failure() ?? (state() === 'merged' ? restart.error() : undefined)}>
          {(message) => (
            <p class="text-[12px] text-error" role="alert">
              {message()}
            </p>
          )}
        </Show>
        <Show when={queued().length}>
          <p class="font-mono text-[11px] text-muted-foreground">
            queued: {queued().join(', ')} · the next pass picks it up within 30 s
          </p>
        </Show>
        <div class="flex flex-wrap items-center gap-2">
          <Show
            when={!busy() && state() !== 'merged'}
            fallback={
              <Show when={state() === 'merged'}>
                <Button
                  data-agent-confirm="Restarts this Ultimate to load the merged core."
                  disabled={restart.busy()}
                  onClick={restart.run}
                  size="sm"
                >
                  {restart.busy() ? 'Restarting…' : 'Restart now'}
                </Button>
              </Show>
            }
          >
            <Show when={canApprove()}>
              <Button
                data-agent-confirm="Merges the HazAT range into the fork, runs the checks and pushes."
                disabled={queued().length > 0}
                onClick={() => act(ApproveAction)}
                size="sm"
              >
                {state() === 'conflict'
                  ? 'Land resolved merge'
                  : state() === 'failed'
                    ? 'Merge again'
                    : 'Merge'}
              </Button>
            </Show>
            <Button
              class="text-muted-foreground"
              data-agent-confirm="Drops this HazAT range; the next check reports only newer commits."
              disabled={queued().length > 0}
              onClick={() => act(SkipAction)}
              size="sm"
              variant="ghost"
            >
              Skip
            </Button>
          </Show>
          <Button
            class="ml-auto font-mono text-[11px] font-normal"
            onClick={openSyncPanel}
            size="sm"
            variant="link"
          >
            Upstream sync panel
          </Button>
        </div>
      </footer>
    </div>
  )
}

function FetchRetries(props: {
  retries: number
  delay: number
  set: (patch: Patch) => Promise<void>
}) {
  const [error, setError] = createSignal<string>()
  const save = (patch: Patch) => {
    setError(undefined)
    props.set(patch).catch((failure: unknown) => setError(errorMessage(failure)))
  }
  return (
    <div
      class="text-[12.5px]"
      data-agent-confirm="Changes how a failed fetch retries before the sync is refused."
    >
      <div class="flex items-center justify-between gap-3">
        <span>
          Fetch retries
          <span class="block font-mono text-[11px] text-muted-foreground">
            {props.retries ? 'then refused' : 'refused at once'}
          </span>
        </span>
        <span class="flex shrink-0 items-center gap-1.5 font-mono text-[11px] whitespace-nowrap text-muted-foreground">
          <NumberInput
            aria-label="Fetch retries"
            class="w-9 text-right text-foreground"
            defaultValue={props.retries}
            format={{ useGrouping: false }}
            max={24}
            min={0}
            onValueCommit={(next) =>
              next !== null && next !== props.retries && save({ fetchRetries: next })
            }
          />
          ×
          <NumberInput
            aria-label="Minutes between fetch retries"
            class="w-11 text-right text-foreground"
            defaultValue={minutes(props.delay)}
            format={{ useGrouping: false }}
            max={1440}
            min={1}
            onValueCommit={(next) =>
              next !== null && next * 60 !== props.delay && save({ fetchRetryDelay: next * 60 })
            }
          />
          min apart
        </span>
      </div>
      <Show when={error()}>
        <p class="mt-1 text-[11px] text-error" role="alert">
          {error()}
        </p>
      </Show>
    </div>
  )
}

function DailyTime(props: { at: string; set: (patch: { at: string }) => Promise<void> }) {
  const [draft, setDraft] = createSignal(() => props.at)
  const [error, setError] = createSignal<string>()
  const save = () => {
    const at = draft().trim()
    if (at === props.at) return
    setError(undefined)
    props.set({ at }).catch((failure: unknown) => setError(errorMessage(failure)))
  }
  return (
    <div class="text-[12.5px]" data-agent-confirm="Changes the daily check time on this machine.">
      <div class="flex items-center justify-between gap-3">
        <span>
          Daily check
          <span class="block font-mono text-[11px] text-muted-foreground">
            HH:MM, this machine only
          </span>
        </span>
        <Input
          aria-label="Daily check time"
          class="w-16 text-right"
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === 'Enter') save()
          }}
          onValueChange={(value) => setDraft(value)}
          value={draft()}
        />
      </div>
      <Show when={error()}>
        <p class="mt-1 text-[11px] text-error" role="alert">
          {error()}
        </p>
      </Show>
    </div>
  )
}

function SyncPanel() {
  const ops = useOps()
  const now = useNow(30_000)
  const set = async (patch: Patch) => {
    await api.action(SetAction, patch)
    await ops.refetch()
  }
  const setHost = async (patch: { enabled?: boolean; at?: string }) => {
    await api.action(HostAction, patch)
    await ops.refetch()
  }
  const act = async (ref: typeof CheckAction) => {
    await api.action(ref)
    await ops.refetch()
  }
  return (
    <Show
      when={ops.data()}
      fallback={<p class="p-3 font-mono text-[11.5px] text-muted-foreground">loading…</p>}
    >
      {(data) => (
        <div class="pb-4">
          <div class="flex items-center gap-2 px-3 pt-3 pb-1.5">
            <h3 class="section-label">Upstream sync · HazAT → fork</h3>
            <span class="ml-auto">
              <SyncHelp
                at={data().at}
                delay={data().fetchRetryDelay}
                retries={data().fetchRetries}
                timeZone={data().timeZone}
              />
            </span>
          </div>
          <div class="flex flex-col gap-2.5 px-3">
            <label class="flex items-center justify-between gap-3 text-[12.5px]">
              <span>
                On this machine
                <span class="block font-mono text-[11px] text-muted-foreground">
                  {data().inactive ?? `syncs daily at ${data().at} ${place(data().timeZone)}`}
                </span>
              </span>
              <Switch
                aria-label="On this machine"
                bind={[() => data().enabled, (on) => void setHost({ enabled: on })]}
              />
            </label>
            <DailyTime at={data().at} set={setHost} />
            <label class="flex items-center justify-between gap-3 text-[12.5px]">
              <span>
                Auto-merge
                <span class="block font-mono text-[11px] text-muted-foreground">
                  {data().autoMerge ? 'clean merges land and push' : 'asks Merge or Skip'}
                </span>
              </span>
              <Switch
                aria-label="Auto-merge"
                bind={[() => data().autoMerge, (on) => void set({ autoMerge: on })]}
              />
            </label>
            <label class="flex items-center justify-between gap-3 text-[12.5px]">
              <span>
                Auto-restart
                <span class="block font-mono text-[11px] text-muted-foreground">
                  {data().autoRestart ? 'restarts when a merge needs it' : 'you click Restart now'}
                </span>
              </span>
              <Switch
                aria-label="Auto-restart"
                bind={[() => data().autoRestart, (on) => void set({ autoRestart: on })]}
              />
            </label>
            <div class="flex items-center justify-between gap-3 text-[12.5px]">
              <span>
                Freshness
                <span class="block font-mono text-[11px] text-muted-foreground">
                  {FRESHNESS.find((item) => item.value === data().freshness)?.hint}
                </span>
              </span>
              <SegmentedControl<Freshness>
                aria-label="Freshness"
                bind={[() => data().freshness, (value) => void set({ freshness: value })]}
              >
                <For each={FRESHNESS}>
                  {(item) => (
                    <SegmentedControlItem value={item.value}>{item.label}</SegmentedControlItem>
                  )}
                </For>
              </SegmentedControl>
            </div>
            <FetchRetries retries={data().fetchRetries} delay={data().fetchRetryDelay} set={set} />
          </div>

          <Heading>Last check</Heading>
          <div class="px-3">
            <Show
              when={data().status}
              fallback={
                <p class="font-mono text-[11.5px] text-muted-foreground">
                  no check yet · daily at {data().at} {place(data().timeZone)}
                </p>
              }
            >
              {(status) => (
                <>
                  <Rows>
                    <Row label="result" class={cn('font-medium', TONE[status().state])}>
                      {status().state === 'checking'
                        ? `checks running… ${status().step ?? ''}`.trim()
                        : status().state}
                    </Row>
                    <Row label="checked">
                      {formatAgo(Date.parse(status().checkedAt), now(), { ago: true })}
                    </Row>
                    <Row label="next">
                      daily {data().at} {place(data().timeZone)}
                    </Row>
                  </Rows>
                  <p class="mt-2 text-[12.5px] leading-snug text-foreground/85">
                    {status().message}
                  </p>
                  <Show when={status().state !== 'checking' && status().conflicts?.length}>
                    <ul class="mt-1.5 font-mono text-[11px] text-warning">
                      <For each={status().conflicts}>
                        {(file) => <li class="truncate">{file}</li>}
                      </For>
                    </ul>
                  </Show>
                  <Show when={status().state === 'pending' && status().subjects?.length}>
                    <ul class="mt-1.5 font-mono text-[11px] text-muted-foreground">
                      <For each={status().subjects}>
                        {(subject) => <li class="truncate">{subject}</li>}
                      </For>
                    </ul>
                  </Show>
                  <Show when={status().log}>
                    <pre class="mt-1.5 max-h-40 overflow-auto rounded border border-border/70 p-2 font-mono text-[10.5px] whitespace-pre-wrap text-muted-foreground">
                      {status().log}
                    </pre>
                  </Show>
                </>
              )}
            </Show>
            <Show when={data().queued.length}>
              <p class="mt-2 font-mono text-[11px] text-muted-foreground">
                queued: {data().queued.join(', ')} · the next pass picks it up within 30 s
              </p>
            </Show>
            <div class="mt-3 flex flex-wrap gap-1.5">
              <Show when={['pending', 'conflict', 'failed'].includes(data().status?.state ?? '')}>
                <Show when={data().status?.state !== 'conflict' || data().resolved}>
                  <Button size="xs" onClick={() => act(ApproveAction)}>
                    {data().status?.state === 'conflict'
                      ? 'Land resolved merge'
                      : data().status?.state === 'failed'
                        ? 'Merge again'
                        : 'Merge'}
                  </Button>
                </Show>
                <Button size="xs" variant="outline" onClick={() => act(SkipAction)}>
                  Skip
                </Button>
              </Show>
              <Show when={data().status?.state !== 'checking'}>
                <Button size="xs" variant="outline" onClick={() => act(CheckAction)}>
                  Check now
                </Button>
              </Show>
            </div>
          </div>

          <Heading>Elsewhere</Heading>
          <p class="px-3 text-[12px] leading-snug text-muted-foreground">
            Install and restart after a merge: the update item in the status line.
          </p>
        </div>
      )}
    </Show>
  )
}

export default defineWebExtension({
  provides: [provide(InboxItems, useSyncItems)],
  panels: [
    { id: 'upstream-sync', title: 'Upstream sync', icon: ServerCogIcon, component: SyncPanel },
  ],
  commands: [
    {
      id: 'upstream-sync.open',
      title: 'Upstream sync…',
      run: (shell) => {
        shell.showSurface('agent')
        shell.openPanel('upstream-sync')
      },
    },
  ],
})
