import { format } from 'node:util'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { createModels } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import {
  createRegistry,
  Harness,
  MemoryStorage,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { Extension } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { until } from '../../../test/helpers.ts'
import { paceLines, paceOf, summarize } from '../pace.shared.ts'
import { claudeReading, codexReading, zaiReading } from '../readings.ts'
import limits, {
  apply,
  CODEX_EVERY,
  codexDue,
  fetchCodex,
  fetchZai,
  noteFor,
  State,
} from '../server.ts'
import type { LimitsState } from '../refs.ts'

const now = Date.parse('2026-11-29T12:00:00Z')
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})

const rateLimit = {
  type: 'claude-code.rate-limit',
  timestamp: now,
  details: {
    status: 'allowed',
    unifiedWindows: {
      seven_day: { utilization: 0.49, resetsAt: 1796310000, status: 'allowed' },
      five_hour: { utilization: 1, resetsAt: 1795960000, status: 'rejected' },
    },
  },
}

it('keeps the windows and plan of a Claude Code rate-limit diagnostic', () => {
  const message = { diagnostics: [rateLimit] } as unknown as AssistantMessage
  expect(claudeReading(message, now, 'Claude Code max')).toEqual({
    at: now,
    plan: 'max',
    windows: [
      { name: 'seven_day', used: 49, resetsAt: 1796310000_000 },
      { name: 'five_hour', used: 100, resetsAt: 1795960000_000, limited: true },
    ],
  })
  expect(claudeReading({ diagnostics: [] } as unknown as AssistantMessage, now)).toBeUndefined()
})

it('reads the Codex usage response and refuses one without windows', () => {
  const body = {
    plan_type: 'pro',
    rate_limit: {
      primary_window: { used_percent: 65, limit_window_seconds: 604800, reset_at: 1796194809 },
      secondary_window: { used_percent: 12, limit_window_seconds: 18000, reset_at: 1795960000 },
    },
  }
  expect(codexReading(body, now)).toEqual({
    at: now,
    plan: 'pro',
    windows: [
      { name: 'seven_day', used: 65, resetsAt: 1796194809_000 },
      { name: 'five_hour', used: 12, resetsAt: 1795960000_000 },
    ],
  })
  expect(codexReading({}, now)).toBeUndefined()
  expect(codexReading({ error: 'unavailable' }, now)).toBeUndefined()
})

it('keeps the last Codex windows when a refresh fails, and never stores provider text', async () => {
  const doc: LimitsState = { readings: {} }
  const good = codexReading(
    { rate_limit: { primary_window: { used_percent: 65, limit_window_seconds: 604800 } } },
    now,
  )!
  apply(doc, 'openai-codex', good, now)
  const token = 'header.eyJ4IjoxfQ.secret-token'
  const logged: string[] = []
  const log = vi
    .spyOn(console, 'error')
    .mockImplementation((...args) => void logged.push(format(...args)))
  const quotes = (async () => {
    throw new TypeError(`Invalid header value "Bearer ${token}"`)
  }) as typeof fetch
  apply(doc, 'openai-codex', await fetchCodex(async () => token, now + 1, quotes), now + 1)
  expect(doc.readings['openai-codex']).toEqual({ ...good, error: 'request failed' })
  const refusedLogin = async () => {
    throw new Error(`token response missing field: {"access":"${token}"}`)
  }
  apply(doc, 'openai-codex', await fetchCodex(refusedLogin, now + 2, quotes), now + 2)
  expect(doc.readings['openai-codex']).toEqual({ ...good, error: 'login unavailable' })
  const empty = async () => Response.json({})
  apply(doc, 'openai-codex', await fetchCodex(async () => token, now + 3, empty), now + 3)
  expect(doc.readings['openai-codex']).toEqual({ ...good, error: 'unexpected response' })
  log.mockRestore()
  expect(JSON.stringify(doc)).not.toContain('secret')
  expect(logged.join('\n')).not.toContain('secret')
})

it('asks Codex at most once every 10 minutes, failed asks included', () => {
  expect(codexDue(undefined, now)).toBe(true)
  expect(codexDue({ readings: {}, codexAskedAt: now - CODEX_EVERY + 1 }, now)).toBe(false)
  expect(codexDue({ readings: {}, codexAskedAt: now - CODEX_EVERY }, now)).toBe(true)
})

async function launch(storage = new MemoryStorage(), codex = false, seed?: LimitsState) {
  const models = createModels()
  const faux = fauxProvider({ provider: 'claude-code' })
  models.setProvider(faux.provider)
  storage.close = async () => {}
  const registry = createRegistry()
  let harness!: Harness
  const openers: (() => Promise<void>)[] = []
  const host = {
    harness: () => harness,
    onOpen: (opener: () => Promise<void>) => void openers.push(opener),
    modelRuntime: {
      getProviderAuthStatus: (provider: string) => ({
        configured: codex && provider === 'openai-codex',
      }),
      isUsingOAuth: () => codex,
      getAuth: async () => ({ auth: { apiKey: 'header.eyJ4IjoxfQ.signature' } }),
    },
  } as unknown as Parameters<typeof limits>[0]
  const extension = limits(host) as Extension
  registry.install(extension)
  harness = await Harness.open(storage, { models, registry }, context)
  cleanups.push(() => harness.close(context))
  await harness.root(context, { agent: { model: { provider: 'claude-code', modelId: 'faux-1' } } })
  if (seed)
    await harness.commit(
      async (tx) => Object.assign(await tx.doc(State, ROOT_CONVERSATION_ID), seed),
      context,
    )
  for (const opener of openers) await opener()
  return { harness, faux, storage }
}

it('a failed Codex request is not repeated by a reopen within 10 minutes', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('', { status: 503 }))
  vi.stubGlobal('fetch', fetch)
  try {
    const hourAgo = Date.now() - 3600_000
    const old = { at: hourAgo, windows: [{ name: 'seven_day', used: 65 }] }
    const first = await launch(undefined, true, { readings: { 'openai-codex': old } })
    const read = (harness: Harness) => harness.snapshot(State, ROOT_CONVERSATION_ID, context)
    await until(async () => !!(await read(first.harness))?.readings['openai-codex'].error)
    expect((await read(first.harness))!.readings['openai-codex'].at).toBe(hourAgo)
    expect((await read(first.harness))!.readings['openai-codex'].error).toBe('HTTP 503')
    await first.harness.close(context)
    const second = await launch(first.storage, true)
    await until(async () => (await read(second.harness))?.codexAskedAt !== undefined)
    expect(fetch).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllGlobals()
  }
})

it("a Claude Code answer in any conversation updates conversation 1's reading", async () => {
  const { harness, faux } = await launch()
  const child = await harness.createConversation(
    {
      ownership: { kind: 'ownerless' },
      agent: { model: { provider: 'claude-code', modelId: 'faux-1' } },
    },
    context,
  )
  faux.setResponses([{ ...fauxAssistantMessage('ok'), diagnostics: [rateLimit] }])
  const run = await child.submit({ type: 'input', content: 'hi' }, context)
  expect((await run.wait(context)).status).toBe('done')
  const read = () => harness.snapshot(State, ROOT_CONVERSATION_ID, context)
  await until(async () => !!(await read())?.readings['claude-code'])
  expect((await read())!.readings['claude-code'].windows.map((window) => window.used)).toEqual([
    49, 100,
  ])
  expect(await harness.snapshot(State, child.id, context)).toBeUndefined()
})

const H = 3600_000

it('projects where a window lands at its reset', () => {
  const five = (used: number, left: number) => ({
    name: 'five_hour',
    used,
    resetsAt: now + left,
  })
  const live = paceOf(five(60, H), now, now)!
  expect(live.projected).toBeCloseTo(75, 5)
  expect(live.headroom).toBeCloseTo(2.67, 2)
  expect(live.hitsAt).toBeUndefined()
  const hot = paceOf(five(80, 2 * H), now, now)!
  expect(hot.hitsAt).toBeCloseTo(now + 45 * 60_000, -3)
  expect(paceOf(five(80, 2 * H), now, now + 90 * 60_000)).toBeUndefined()
  expect(paceOf(five(49, 2 * H), now, now)).toBeUndefined()
  expect(paceOf(five(60, 4.2 * H), now, now)).toBeUndefined()
  expect(paceOf(five(60, -1), now, now)).toBeUndefined()
  const recent = [{ at: now - 30 * 60_000, used: 60 }]
  expect(paceOf(five(60, 2 * H), now, now, recent)!.projected).toBeCloseTo(60, 5)
})

it('tones the chip from pace, not from the share used', () => {
  const reading = (windows: { name: string; used: number; resetsAt: number }[]) => ({
    openai: { at: now, windows },
  })
  const tone = (windows: Parameters<typeof reading>[0]) =>
    summarize(reading(windows), undefined, now).tone
  expect(tone([{ name: 'five_hour', used: 96, resetsAt: now + 20 * 60_000 }])).toBeUndefined()
  expect(tone([{ name: 'five_hour', used: 90, resetsAt: now + 3 * H }])).toBe('warning')
  expect(
    tone([{ name: 'seven_day_overage_included', used: 99, resetsAt: now + 3 * H }]),
  ).toBeUndefined()
  expect(
    summarize(
      { x: { at: now, windows: [{ name: 'five_hour', used: 100, limited: true }] } },
      undefined,
      now,
    ).tone,
  ).toBe('error')
})

it('reads the Z.AI quota and keeps the last windows when a refresh fails', async () => {
  const limit = { type: 'CREDIT_LIMIT', usage: 12000, currentValue: 471, remaining: 11528 }
  const body = {
    code: 200,
    success: true,
    data: {
      level: 'pro',
      limits: [
        { ...limit, unit: 6, number: 1, percentage: 40, nextResetTime: now + 6 * 24 * H },
        { ...limit, unit: 3, number: 5, percentage: 12, nextResetTime: now + 2 * H },
        { ...limit, unit: 5, number: 1, percentage: 3 },
      ],
    },
  }
  const good = zaiReading(body, now)!
  expect(good.plan).toBe('pro')
  expect(good.windows).toEqual([
    { name: 'seven_day', used: 40, resetsAt: now + 6 * 24 * H },
    { name: 'five_hour', used: 12, resetsAt: now + 2 * H },
  ])
  expect(zaiReading({ data: {} }, now)).toBeUndefined()
  const doc: LimitsState = { readings: {} }
  apply(doc, 'zai', good, now)
  const token = 'secret-zai-key'
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const sent: RequestInit[] = []
  const ok = (async (_url: string, init: RequestInit) => (
    sent.push(init),
    Response.json(body)
  )) as unknown as typeof fetch
  expect(await fetchZai(async () => token, now, ok)).toMatchObject({ windows: good.windows })
  expect(sent[0].headers).toMatchObject({ Authorization: token })
  const broken = (async () => {
    throw new TypeError(`bad header ${token}`)
  }) as typeof fetch
  apply(doc, 'zai', await fetchZai(async () => token, now + 1, broken), now + 1)
  expect(doc.readings.zai).toEqual({ ...good, error: 'request failed' })
  const empty = async () => Response.json({})
  apply(doc, 'zai', await fetchZai(async () => token, now + 2, empty), now + 2)
  expect(doc.readings.zai.error).toBe('unexpected response')
  log.mockRestore()
  expect(JSON.stringify(doc)).not.toContain('secret')
})

it('keeps at most one sample per 5 minutes, drops old ones and resets with the window', () => {
  const doc: LimitsState = { readings: {} }
  const reading = (at: number, used: number, resetsAt: number) => ({
    at,
    windows: [{ name: 'five_hour', used, resetsAt }],
  })
  apply(doc, 'p', reading(now, 10, now + H), now)
  apply(doc, 'p', reading(now + 60_000, 11, now + H), now + 60_000)
  apply(doc, 'p', reading(now + 6 * 60_000, 12, now + H), now + 6 * 60_000)
  expect(doc.samples!.p.five_hour.points.map((point) => point.used)).toEqual([10, 12])
  apply(doc, 'p', reading(now + 70 * 60_000, 20, now + H), now + 70 * 60_000)
  expect(doc.samples!.p.five_hour.points.map((point) => point.used)).toEqual([20])
  apply(doc, 'p', reading(now + 80 * 60_000, 1, now + 6 * H), now + 80 * 60_000)
  expect(doc.samples!.p.five_hour.points).toEqual([{ at: now + 80 * 60_000, used: 1 }])
})

it('names a pace band per window past half its quota, the same line until a band changes', () => {
  const reading = (five: number, week: number) => ({
    'claude-code': {
      at: now,
      windows: [
        { name: 'seven_day', used: week, resetsAt: now + 42 * H },
        { name: 'five_hour', used: five, resetsAt: now + 2 * H },
        { name: 'seven_day_overage_included', used: 6, resetsAt: now + 42 * H },
      ],
    },
  })
  const calm = ['claude-code: weekly under pace, 5-hour on pace']
  expect(paceLines(reading(55, 51), now)).toEqual(calm)
  expect(paceLines(reading(56, 52), now + 60_000)).toEqual(calm)
  expect(paceLines(reading(80, 60), now)).toEqual(['claude-code: weekly on pace, 5-hour over pace'])
  expect(paceLines(reading(23, 36), now)).toEqual([])
  expect(paceLines(reading(55, 51), now + 7 * H)).toEqual([])
  const spent = (name: string) => ({
    'openai-codex': {
      at: now,
      windows: [{ name, used: 100, resetsAt: now + 10 * 60_000, limited: true as const }],
    },
  })
  expect(paceLines(spent('five_hour'), now)).toEqual(['openai-codex: 5-hour limited'])
  expect(paceLines(spent('five_hour'), now + H)).toEqual([])
  expect(paceLines(spent('seven_day_overage_included'), now)).toEqual([])
})

it('tells an agent the pace only while the user turned it on, and only when it changed', async () => {
  const held = new Map<string, object>()
  const tx = {
    doc: async (
      { definition }: { definition: { kind: string; initial: () => object } },
      id: number,
    ) => {
      const key = `${definition.kind}:${id}`
      if (!held.has(key)) held.set(key, definition.initial())
      return held.get(key)
    },
  } as unknown as Parameters<typeof noteFor>[0]
  const state = await tx.doc(State, ROOT_CONVERSATION_ID)
  state.readings = {
    'claude-code': { at: now, windows: [{ name: 'five_hour', used: 80, resetsAt: now + 2 * H }] },
  }
  const told = async (id: number, delegates = true) =>
    (await noteFor(tx, id as Parameters<typeof noteFor>[1], async () => delegates, now))?.entries[0]
      .model[0].content
  expect(await told(7)).toBeUndefined()
  state.tellAgents = true
  expect(await told(7)).toContain('claude-code: 5-hour over pace')
  expect(await told(7)).toBeUndefined()
  expect(await told(8, false)).toBeUndefined()
  delete state.tellAgents
  expect(await told(7)).toContain('no longer apply')
  expect(await told(7)).toBeUndefined()
})
