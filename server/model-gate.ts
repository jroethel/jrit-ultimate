import type { ProviderLoad } from '../shared/protocol.ts'

type Lane = { running: number; queue: (() => void)[]; max?: number; held: boolean }

export type ModelGate = ReturnType<typeof createModelGate>

export function createModelGate() {
  const lanes = new Map<string, Lane>()
  const lane = (provider: string) => {
    let found = lanes.get(provider)
    if (!found) {
      found = { running: 0, queue: [], held: false }
      lanes.set(provider, found)
    }
    return found
  }
  const open = (at: Lane) => !at.held && (at.max === undefined || at.running < at.max)
  const pump = (at: Lane) => {
    while (at.queue.length && open(at)) {
      at.running++
      at.queue.shift()!()
    }
  }
  const leaveOnce = (at: Lane) => {
    let left = false
    return () => {
      if (left) return
      left = true
      at.running--
      pump(at)
    }
  }
  return {
    tryEnter(provider: string): (() => void) | undefined {
      const at = lane(provider)
      if (at.queue.length || !open(at)) return undefined
      at.running++
      return leaveOnce(at)
    },
    enterInOrder(provider: string, signal?: AbortSignal): Promise<() => void> {
      const at = lane(provider)
      return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason)
        const abort = () => {
          at.queue.splice(at.queue.indexOf(admit), 1)
          reject(signal!.reason)
        }
        const admit = () => {
          signal?.removeEventListener('abort', abort)
          resolve(leaveOnce(at))
        }
        signal?.addEventListener('abort', abort, { once: true })
        at.queue.push(admit)
        pump(at)
      })
    },
    capOnly(limits: Record<string, number>) {
      for (const [provider, at] of lanes) if (!Object.hasOwn(limits, provider)) delete at.max
      for (const [provider, max] of Object.entries(limits)) lane(provider).max = max
      for (const at of lanes.values()) pump(at)
    },
    hold(provider: string) {
      lane(provider).held = true
    },
    release(provider: string) {
      const at = lane(provider)
      at.held = false
      pump(at)
    },
    load(): Record<string, ProviderLoad> {
      const result: Record<string, ProviderLoad> = {}
      for (const [provider, at] of lanes)
        if (at.max !== undefined || at.held || at.running || at.queue.length)
          result[provider] = {
            running: at.running,
            waiting: at.queue.length,
            ...(at.max === undefined ? {} : { max: at.max }),
            ...(at.held ? { held: true as const } : {}),
          }
      return result
    },
  }
}
