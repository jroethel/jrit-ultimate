import type { JSX } from '@solidjs/web'
import { For, Show } from 'solid-js'

import {
  ROOT,
  cn,
  defineWebExtension,
  formatTokens,
  keepLast,
  provide,
  useAction,
  useExtensionUiState,
  useEnabled,
  useNow,
  usePageVisible,
  useSurface,
} from '@/sdk/solid'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { Plans } from '../limits/ui.solid.tsx'
import { SystemTab } from '../system/ui.solid.tsx'
import { TelemetryAction } from './refs.ts'
import type { Telemetry as Data, Usage } from './refs.ts'

const card = 'rounded-lg border border-border/70 bg-card/40'
const head =
  'flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/70 px-3 py-2 font-mono text-[11px] text-muted-foreground'
const dot = 'inline-block size-1.5 rounded-full'
const cell = 'px-2 py-[3px] text-right tabular-nums'
const dollars = (cost: number) => `$${cost.toFixed(cost < 1 ? 3 : 2)}`

const midnight = (now: number) => {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return day.toISOString()
}

function Fact(props: { label: string; children: JSX.Element }) {
  return (
    <div class="flex min-w-0 gap-3">
      <dt class="w-20 shrink-0 text-muted-foreground/70">{props.label}</dt>
      <dd class="min-w-0 truncate text-foreground/85">{props.children}</dd>
    </div>
  )
}

function Export(props: { status: Data['export'] | undefined }) {
  const exporting = () => {
    const status = props.status
    return status?.on ? status : undefined
  }
  const why = () => {
    const status = props.status
    return (
      (status && !status.on && status.error) ||
      'not configured: pi install npm:pi-opentelemetry, then set an endpoint in its pi-opentelemetry.json or PI_OTEL_ENDPOINT'
    )
  }
  return (
    <div class={card}>
      <div class={head}>
        <span class="section-label">Export</span>
        <Show when={props.status} fallback={<span>loading…</span>}>
          {(status) => (
            <span class="flex items-center gap-1.5">
              <span class={cn(dot, status().on ? 'bg-emerald-500' : 'bg-muted-foreground/50')} />
              {status().on ? 'on' : 'off'}
            </span>
          )}
        </Show>
      </div>
      <Show when={props.status !== undefined}>
        <dl class="flex flex-col gap-1 px-3 py-2 font-mono text-[11px]">
          <Show when={exporting()} fallback={<Fact label="why">{why()}</Fact>}>
            {(on) => (
              <>
                <Fact label="receiver">{on().receiver}</Fact>
                <Fact label="service">{on().service}</Fact>
                <Fact label="content">never (host)</Fact>
                <Fact label="health">
                  <span class="text-muted-foreground/70">not reported</span>
                </Fact>
              </>
            )}
          </Show>
        </dl>
      </Show>
    </div>
  )
}

type Group = 'model' | 'conversation'
type Row = Usage & { key: string; label: () => JSX.Element }

function Today(props: { data: Data | undefined }) {
  const [group, setGroup] = useExtensionUiState<Group>('group', 'model')
  const rows = (): Row[] =>
    group() === 'model'
      ? (props.data?.models ?? []).map((row) => ({
          ...row,
          key: row.model,
          label: () => <span class="truncate">{row.model}</span>,
        }))
      : (props.data?.conversations ?? []).map((row) => ({
          ...row,
          key: String(row.conversation ?? 'none'),
          label: () =>
            row.conversation === undefined ? (
              <span class="text-muted-foreground/70">outside a conversation</span>
            ) : (
              <ConversationRef class="font-sans text-[11.5px]" id={row.conversation} />
            ),
        }))
  const total = () =>
    rows().reduce(
      (sum, row) => ({
        calls: sum.calls + row.calls,
        input: sum.input + row.input,
        output: sum.output + row.output,
        cacheRead: sum.cacheRead + row.cacheRead,
        cacheWrite: sum.cacheWrite + row.cacheWrite,
        cost: sum.cost + row.cost,
      }),
      { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    )
  const numbers = (usage: Usage) => (
    <>
      <td class={cell}>{usage.calls}</td>
      <td class={cell}>{formatTokens(usage.input)}</td>
      <td class={cell}>{formatTokens(usage.output)}</td>
      <td class={cell}>{formatTokens(usage.cacheRead)}</td>
      <td class={cell}>{formatTokens(usage.cacheWrite)}</td>
      <td class={cn(cell, 'text-foreground/85')}>{dollars(usage.cost)}</td>
    </>
  )
  return (
    <div class={card}>
      <div class={head}>
        <span class="section-label">Today</span>
        <span>{total().calls} model calls</span>
        <SegmentedControl
          aria-label="Group today's model calls"
          bind={[group, setGroup]}
          class="ml-auto gap-0.5 border-0 p-0"
        >
          <SegmentedControlItem class="rounded-md px-2 focus-visible:ring-1" value="model">
            by model
          </SegmentedControlItem>
          <SegmentedControlItem class="rounded-md px-2 focus-visible:ring-1" value="conversation">
            by conversation
          </SegmentedControlItem>
        </SegmentedControl>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full font-mono text-[11px] text-muted-foreground">
          <thead class="text-muted-foreground/60">
            <tr>
              <th class="px-3 py-1 text-left font-normal">{group()}</th>
              <th class={cn(cell, 'font-normal')}>calls</th>
              <th class={cn(cell, 'font-normal')} title="Input tokens, without cache">
                ↑
              </th>
              <th class={cn(cell, 'font-normal')} title="Output tokens">
                ↓
              </th>
              <th class={cn(cell, 'font-normal')} title="Cache reads">
                R
              </th>
              <th class={cn(cell, 'font-normal')} title="Cache writes">
                W
              </th>
              <th class={cn(cell, 'pr-3 font-normal')}>$</th>
            </tr>
          </thead>
          <tbody>
            <For each={rows()} keyed={(row) => row.key}>
              {(row) => (
                <tr class="hover:bg-muted/40" data-usage-row={row().key}>
                  <td class="max-w-72 px-3 py-[3px] text-foreground/85">{row().label()}</td>
                  {numbers(row())}
                </tr>
              )}
            </For>
          </tbody>
          <Show when={rows().length > 1}>
            <tfoot class="border-t border-border/70">
              <tr>
                <td class="px-3 py-[3px]">total</td>
                {numbers(total())}
              </tr>
            </tfoot>
          </Show>
        </table>
      </div>
      <p class="px-3 py-2 font-mono text-[10.5px] text-muted-foreground/60">
        {props.data === undefined
          ? 'loading…'
          : rows().length === 0
            ? 'no model calls since midnight'
            : "From Ultimate's call trace since local midnight. $ is the provider's or the model table's price: notional on a subscription, $0 for unpriced models and failed calls."}
      </p>
    </div>
  )
}

function PlansCard(props: { now: number }) {
  return (
    <div class={card}>
      <div class={head}>
        <span class="section-label">Plans</span>
      </div>
      <Plans now={props.now} />
    </div>
  )
}

function Telemetry() {
  const limits = useEnabled('limits')
  const surface = useSurface()
  const visible = usePageVisible()
  const live = () => surface() === 'system' && visible()
  const now = useNow(60_000, live)
  const read = useAction(TelemetryAction, () => ({ since: midnight(now()) }), {
    conversation: ROOT,
    onError: keepLast,
    every: () => (live() ? 5000 : undefined),
  })
  return (
    <main class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <section class="mx-auto flex max-w-6xl flex-col gap-3 px-3 py-3 md:px-5">
        <Show when={read.error()}>
          {(error) => <p class="font-mono text-[11px] text-destructive">{error().message}</p>}
        </Show>
        <Export status={read.data()?.export} />
        <Show when={limits()}>
          <PlansCard now={now()} />
        </Show>
        <Today data={read.data()} />
      </section>
    </main>
  )
}

const tab = { id: 'telemetry', title: 'Telemetry', component: Telemetry }

export default defineWebExtension({
  provides: [provide(SystemTab, () => () => tab)],
})
