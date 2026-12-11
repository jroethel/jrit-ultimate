import type { Reading, Ring, Sample, Window } from './refs.ts'

const HOUR = 3600_000
const MIN_SPAN = 15 * 60_000
const MIN_ELAPSED = 0.2
const QUIET_BELOW = 50
export const EARLY = 30 * 60_000
export const STALE = 6 * HOUR
const UNDER = 70

export type Pace = { projected: number; hitsAt?: number; headroom?: number }
export type Tone = 'error' | 'warning' | undefined

export const isOverage = (name: string) => name.includes('overage')

const lengthOf = (name: string) => {
  if (isOverage(name)) return undefined
  if (name === 'five_hour') return 5 * HOUR
  return name.startsWith('seven_day') ? 7 * 24 * HOUR : undefined
}

export function paceOf(
  window: Window,
  at: number,
  now: number,
  samples: Sample[] = [],
): Pace | undefined {
  const length = lengthOf(window.name)
  if (length === undefined || window.resetsAt === undefined || now >= window.resetsAt) {
    return undefined
  }
  const left = window.resetsAt - at
  const elapsed = length - left
  if (elapsed < length * MIN_ELAPSED || window.used < QUIET_BELOW || window.used >= 100)
    return undefined
  const first = samples.find((sample) => sample.at < at)
  const rate =
    first && at - first.at >= MIN_SPAN
      ? Math.max(0, (window.used - first.used) / (at - first.at))
      : window.used / elapsed
  const projected = window.used + rate * Math.max(0, left)
  const hits = rate > 0 ? at + (100 - window.used) / rate : undefined
  if (hits !== undefined && hits <= now) return undefined
  return {
    projected,
    ...(hits !== undefined && hits < window.resetsAt ? { hitsAt: hits } : {}),
    ...(rate > 0 ? { headroom: (100 - window.used) / (projected - window.used) } : {}),
  }
}

export function paceFor(
  reading: Reading,
  window: Window,
  rings: Record<string, Ring> | undefined,
  now: number,
) {
  const ring = rings?.[window.name]
  const samples = ring?.resetsAt === window.resetsAt ? ring?.points : undefined
  return paceOf(window, reading.at, now, samples)
}

export const hitsEarly = (window: Window, pace: Pace | undefined) =>
  pace?.hitsAt !== undefined &&
  window.resetsAt !== undefined &&
  window.resetsAt - pace.hitsAt > EARLY

export const windowTone = (window: Window, pace: Pace | undefined): Tone =>
  window.limited ? 'error' : hitsEarly(window, pace) ? 'warning' : undefined

export function summarize(
  readings: Record<string, Reading>,
  samples: Record<string, Record<string, Ring>> | undefined,
  now: number,
): { tone: Tone } {
  const open = Object.entries(readings).flatMap(([provider, reading]) =>
    reading.windows
      .filter((window) => !isOverage(window.name) && !(window.resetsAt && window.resetsAt <= now))
      .map((window) => windowTone(window, paceFor(reading, window, samples?.[provider], now))),
  )
  return {
    tone: open.includes('error') ? 'error' : open.includes('warning') ? 'warning' : undefined,
  }
}

const SHORT: Record<string, string> = { five_hour: '5-hour', seven_day: 'weekly' }

export function band(window: Window, at: number, now: number) {
  if (isOverage(window.name) || (window.resetsAt !== undefined && window.resetsAt <= now))
    return undefined
  if (window.limited) return 'limited'
  const pace = paceOf(window, at, now)
  if (!pace) return undefined
  if (hitsEarly(window, pace)) return 'over pace'
  return pace.projected < UNDER ? 'under pace' : 'on pace'
}

export function paceLines(readings: Record<string, Reading>, now: number) {
  return Object.entries(readings).flatMap(([provider, reading]) => {
    if (reading.at + STALE < now) return []
    const windows = reading.windows.flatMap((window) => {
      const found = band(window, reading.at, now)
      return found ? [`${SHORT[window.name] ?? window.name.replaceAll('_', ' ')} ${found}`] : []
    })
    return windows.length ? [`${provider}: ${windows.join(', ')}`] : []
  })
}
