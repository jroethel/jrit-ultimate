import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { ProviderLoad } from '../shared/protocol.ts'

export type ProbeResult = 'answering' | AssistantMessage | undefined
export type Slot = { leave: () => void; report: (result: ProbeResult) => void }
export type Stuck = { provider: string; conversation: ConversationId; until: number }

type Waiter = {
  admit: (report?: Slot['report']) => void
  refuse: (error: Error) => void
  conversation?: ConversationId
}
type Lane = {
  running: number
  queue: Waiter[]
  max?: number
  held: boolean
  outUntil?: number
  probe?: Slot['report']
}

export type ModelGate = ReturnType<typeof createModelGate>

export function createModelGate() {
  const lanes = new Map<string, Lane>()
  const stuckListeners = new Set<(stuck: Stuck) => void>()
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
    if (at.probe && at.queue.length) {
      const report = at.probe
      delete at.probe
      at.running++
      at.queue.shift()!.admit(report)
    }
    while (at.queue.length && open(at)) {
      at.running++
      at.queue.shift()!.admit()
    }
  }
  const tellStuck = (
    provider: string,
    at: Lane,
    { conversation }: Waiter,
    listeners: Iterable<(stuck: Stuck) => void> = stuckListeners,
  ) => {
    if (at.outUntil === undefined || conversation === undefined) return
    for (const listener of listeners) listener({ provider, conversation, until: at.outUntil })
  }
  const slot = (at: Lane, report: Slot['report'] = () => {}): Slot => {
    let left = false
    return {
      report,
      leave: () => {
        if (left) return
        left = true
        report(undefined)
        at.running--
        pump(at)
      },
    }
  }
  return {
    tryEnter(provider: string): Slot | undefined {
      const at = lane(provider)
      if (at.queue.length || !open(at)) return undefined
      at.running++
      return slot(at)
    },
    enterInOrder(
      provider: string,
      signal?: AbortSignal,
      conversation?: ConversationId,
    ): Promise<Slot> {
      const at = lane(provider)
      return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason)
        const abort = () => {
          at.queue.splice(at.queue.indexOf(waiter), 1)
          reject(signal!.reason)
        }
        const settle = (end: () => void) => {
          signal?.removeEventListener('abort', abort)
          end()
        }
        const waiter: Waiter = {
          conversation,
          admit: (report) => settle(() => resolve(slot(at, report))),
          refuse: (error) => settle(() => reject(error)),
        }
        signal?.addEventListener('abort', abort, { once: true })
        at.queue.push(waiter)
        pump(at)
        if (at.queue.includes(waiter)) tellStuck(provider, at, waiter)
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
      delete at.outUntil
      at.probe?.(undefined)
      delete at.probe
      pump(at)
    },
    probe(provider: string): Promise<ProbeResult> {
      const at = lane(provider)
      at.probe?.(undefined)
      return new Promise((resolve) => {
        at.probe = resolve
        pump(at)
      })
    },
    giveUp(provider: string, until: number) {
      const at = lane(provider)
      at.outUntil = until
      for (const waiter of at.queue) tellStuck(provider, at, waiter)
    },
    onStuck(listener: (stuck: Stuck) => void): () => void {
      stuckListeners.add(listener)
      for (const [provider, at] of lanes)
        for (const waiter of at.queue) tellStuck(provider, at, waiter, [listener])
      return () => stuckListeners.delete(listener)
    },
    refuse(provider: string, conversation: ConversationId, error: Error) {
      const at = lane(provider)
      const index = at.queue.findIndex((waiter) => waiter.conversation === conversation)
      if (index >= 0) at.queue.splice(index, 1)[0].refuse(error)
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
