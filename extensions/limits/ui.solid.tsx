/** Usage limits for other extensions' browser code: the subscription sections the status-line popover shows, and the `Plans` card body. */
import { For, Show } from 'solid-js'
import { ROOT, cn, formatAgo, formatDuration, useDocOf } from '@/sdk/solid'
import { ClaudeMark, OpenAIMark, ZaiMark } from './marks.solid.tsx'
import { hitsEarly, paceFor, windowTone } from './pace.shared.ts'
import { LimitsDoc } from './refs.ts'
import type { LimitsState, Reading, Window } from './refs.ts'

export const PROVIDERS = [
  { id: 'claude-code', name: 'Claude Code', Mark: ClaudeMark },
  { id: 'openai-codex', name: 'Codex', Mark: OpenAIMark },
  { id: 'zai', name: 'GLM Coding Plan', Mark: ZaiMark },
]

const LABELS: Record<string, string> = {
  seven_day: 'Weekly',
  five_hour: '5 hours',
  seven_day_opus: 'Weekly · Opus',
  seven_day_sonnet: 'Weekly · Sonnet',
  seven_day_overage_included: 'Weekly · overage included',
}
const label = (name: string) => LABELS[name] ?? name.replaceAll('_', ' ')
const rank = (name: string) => (name.startsWith('seven_day') ? 0 : 1)

export const hasReset = (window: Window, now: number) =>
  window.resetsAt !== undefined && window.resetsAt <= now

const TONES = { error: 'text-error', warning: 'text-warning' }

const resetLine = (at: number, now: number) =>
  `resets ${new Date(at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · in ${formatDuration(at - now).replace(/ \d+[ms]$/, '')}`

const multiple = (headroom: number) => (headroom >= 10 ? '10×+' : `${headroom.toFixed(1)}×`)

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function Bar(props: { used: number; tone?: 'error' | 'warning' }) {
  return (
    <span class="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <span
        class={cn(
          'absolute inset-y-0 left-0 rounded-full bg-current opacity-70',
          !props.tone && 'text-foreground/60',
        )}
        style={{ width: `${Math.min(100, Math.max(0, props.used))}%` }}
      />
    </span>
  )
}

export function Section(props: {
  provider: (typeof PROVIDERS)[number]
  reading: Reading
  samples?: LimitsState['samples']
  now: number
}) {
  const windows = () =>
    props.reading.windows.toSorted((a, b) => rank(a.name) - rank(b.name) || b.used - a.used)
  return (
    <section class="space-y-2 px-2 py-2" aria-label={`${props.provider.name} limits`}>
      <header class="flex items-center gap-1.5 text-[12px] text-foreground">
        {props.provider.Mark({ class: 'size-3.5' })}
        <span>{props.provider.name}</span>
        <Show when={props.reading.plan}>
          {(plan) => <span class="text-muted-foreground capitalize">{plan()}</span>}
        </Show>
        <span class="ml-auto text-[11px] text-muted-foreground/70">
          {formatAgo(props.reading.at, props.now, { ago: true })}
        </span>
      </header>
      <For each={windows()} keyed={(window) => window.name}>
        {(window) => {
          const reset = () => hasReset(window(), props.now)
          const pace = () =>
            reset()
              ? undefined
              : paceFor(props.reading, window(), props.samples?.[props.provider.id], props.now)
          const tone = () => (reset() ? undefined : windowTone(window(), pace()))
          return (
            <div class="space-y-1 text-[11px]">
              <div class="flex items-baseline justify-between">
                <span class="text-muted-foreground">{label(window().name)}</span>
                <span
                  class={cn(
                    'tabular-nums',
                    reset() ? 'text-muted-foreground' : tone() && TONES[tone()!],
                  )}
                >
                  {reset() ? 'reset' : `${Math.round(window().used)}%`}
                </span>
              </div>
              <span class={cn('flex', tone() && TONES[tone()!])}>
                <Bar used={reset() ? 0 : window().used} tone={tone()} />
              </span>
              <Show when={!reset() && window().resetsAt}>
                {(at) => <div class="text-muted-foreground/70">{resetLine(at(), props.now)}</div>}
              </Show>
              <Show when={pace()}>
                {(shown) => (
                  <div
                    class={cn(
                      'text-muted-foreground/70',
                      hitsEarly(window(), shown()) && 'text-warning',
                    )}
                    data-pace={window().name}
                  >
                    {shown().hitsAt !== undefined
                      ? `hits 100% at ${clock(shown().hitsAt!)} · resets ${clock(window().resetsAt!)}`
                      : `on pace for ${Math.round(shown().projected)}% at reset${shown().headroom ? ` · ${multiple(shown().headroom!)} headroom` : ''}`}
                  </div>
                )}
              </Show>
            </div>
          )
        }}
      </For>
      <Show when={props.reading.error}>
        {(error) => (
          <div class="text-[11px] text-muted-foreground/70">
            {props.reading.windows.length ? 'Last refresh failed' : 'Limits unavailable'}: {error()}
          </div>
        )}
      </Show>
    </section>
  )
}

/** Each subscription's windows with their pace, as the status-line popover shows them; one muted line before any reading. */
export function Plans(props: { now: number }) {
  const doc = useDocOf(() => ROOT, LimitsDoc)
  const shown = () =>
    PROVIDERS.flatMap((provider) => {
      const reading = doc()?.readings[provider.id]
      return reading?.windows.length ? [{ provider, reading }] : []
    })
  return (
    <Show
      when={shown().length}
      fallback={
        <p class="px-3 py-2 font-mono text-[11px] text-muted-foreground/70">
          No usage reading yet: one arrives with the next Claude Code, Codex or GLM answer.
        </p>
      }
    >
      <div class="divide-y divide-border/70 font-mono">
        <For each={shown()} keyed={({ provider }) => provider.id}>
          {(item) => (
            <Section
              provider={item().provider}
              reading={item().reading}
              samples={doc()?.samples}
              now={props.now}
            />
          )}
        </For>
      </div>
    </Show>
  )
}
