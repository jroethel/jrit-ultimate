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
import { claudeReading, codexReading, zaiReading } from '../readings.ts'
import limits, { apply, docs, fetchCodex, fetchZai } from '../server.ts'
import type { LimitsState, Reading } from '../refs.ts'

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

it('reads the Z.AI quota of a credits plan and keeps the last windows when a refresh fails', async () => {
  const H = 3600_000
  const limit = { type: 'CREDIT_LIMIT', usage: 12000, currentValue: 471, remaining: 11528 }
  const body = {
    code: 200,
    success: true,
    data: {
      level: 'pro',
      limits: [
        { ...limit, unit: 6, number: 1, percentage: 40, nextResetTime: now + 6 * 24 * H },
        { ...limit, unit: 3, number: 5, percentage: 100, nextResetTime: now + 2 * H },
        { ...limit, unit: 5, number: 1, percentage: 3 },
      ],
    },
  }
  const good = zaiReading(body, now)!
  expect(good).toEqual({
    at: now,
    plan: 'pro',
    windows: [
      { name: 'seven_day', used: 40, resetsAt: now + 6 * 24 * H },
      { name: 'five_hour', used: 100, resetsAt: now + 2 * H, limited: true },
    ],
  })
  expect(zaiReading({ data: { limits: [{ type: 'TOKENS_LIMIT', percentage: 5 }] } }, now)).toBe(
    undefined,
  )
  const doc: LimitsState = { readings: {} }
  const token = 'secret-zai-key'
  const sent: RequestInit[] = []
  const ok = (async (_url: string, init: RequestInit) => (
    sent.push(init),
    Response.json(body)
  )) as unknown as typeof fetch
  apply(doc, 'zai', await fetchZai(async () => token, now, ok), now)
  expect(doc.readings.zai).toEqual(good)
  expect(sent[0].headers).toMatchObject({ authorization: token })
  const logged: string[] = []
  const log = vi
    .spyOn(console, 'error')
    .mockImplementation((...args) => void logged.push(format(...args)))
  const broken = (async () => {
    throw new TypeError(`Invalid header value "${token}"`)
  }) as typeof fetch
  apply(doc, 'zai', await fetchZai(async () => token, now + 1, broken), now + 1)
  expect(doc.readings.zai).toEqual({ ...good, error: 'request failed' })
  const refused = async () => new Response(`bad key ${token}`, { status: 401 })
  apply(doc, 'zai', await fetchZai(async () => token, now + 2, refused), now + 2)
  expect(doc.readings.zai).toEqual({ ...good, error: 'HTTP 401' })
  const empty = async () => Response.json({ msg: token })
  apply(doc, 'zai', await fetchZai(async () => token, now + 3, empty), now + 3)
  expect(doc.readings.zai).toEqual({ ...good, error: 'unexpected response' })
  log.mockRestore()
  expect(JSON.stringify(doc)).not.toContain('secret')
  expect(logged.join('\n')).not.toContain('secret')
})

async function launch(
  storage = new MemoryStorage(),
  configured: string[] = [],
  seed?: LimitsState,
) {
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
      getProviderAuthStatus: (provider: string) => ({ configured: configured.includes(provider) }),
      isUsingOAuth: (provider: string) => configured.includes(provider),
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
      async (tx) => Object.assign(await tx.doc(docs[0], ROOT_CONVERSATION_ID), seed),
      context,
    )
  for (const opener of openers) await opener()
  return { harness, faux, storage }
}

it.each<[string, () => Reading | undefined]>([
  [
    'claude-code',
    () => {
      const details = { unifiedWindows: { five_hour: { utilization: 0.4 } } }
      const diagnostics = [{ ...rateLimit, details }]
      return claudeReading({ diagnostics } as unknown as AssistantMessage, now)
    },
  ],
  [
    'openai-codex',
    () => {
      const primary_window = { used_percent: 40, limit_window_seconds: 18000 }
      return codexReading({ rate_limit: { primary_window } }, now)
    },
  ],
  [
    'zai',
    () => {
      const window = { type: 'CREDIT_LIMIT', unit: 3, number: 5, percentage: 40 }
      return zaiReading({ data: { limits: [window] } }, now)
    },
  ],
])('stores a %s reading whose window has no reset time', async (provider, read) => {
  const { harness } = await launch()
  await harness.commit(
    async (tx) => apply(await tx.doc(docs[0], ROOT_CONVERSATION_ID), provider, read()!, now),
    context,
  )
  const stored = await harness.snapshot(docs[0], ROOT_CONVERSATION_ID, context)
  expect(stored?.readings[provider]).toEqual({
    at: now,
    windows: [{ name: 'five_hour', used: 40 }],
  })
})

it.each([
  ['openai-codex', 'codexAskedAt'],
  ['zai', 'zaiAskedAt'],
] as const)(
  'a failed %s request is not repeated by a reopen within 10 minutes',
  async (provider, asked) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('', { status: 503 }))
    vi.stubGlobal('fetch', fetch)
    try {
      const hourAgo = Date.now() - 3600_000
      const old = { at: hourAgo, windows: [{ name: 'seven_day', used: 65 }] }
      const first = await launch(undefined, [provider], { readings: { [provider]: old } })
      const read = (harness: Harness) => harness.snapshot(docs[0], ROOT_CONVERSATION_ID, context)
      await until(async () => !!(await read(first.harness))?.readings[provider].error)
      expect((await read(first.harness))!.readings[provider].at).toBe(hourAgo)
      expect((await read(first.harness))!.readings[provider].error).toBe('HTTP 503')
      await first.harness.close(context)
      const second = await launch(first.storage, [provider])
      await until(async () => (await read(second.harness))?.[asked] !== undefined)
      expect(fetch).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  },
)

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
  const read = () => harness.snapshot(docs[0], ROOT_CONVERSATION_ID, context)
  await until(async () => !!(await read())?.readings['claude-code'])
  expect((await read())!.readings['claude-code'].windows.map((window) => window.used)).toEqual([
    49, 100,
  ])
  expect(await harness.snapshot(docs[0], child.id, context)).toBeUndefined()
})
