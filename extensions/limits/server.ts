import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import {
  defineDoc,
  defineExtension,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
  section,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { inProcess } from '../../lib/errors.shared.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { paceLines } from './pace.shared.ts'
import { claudeReading, codexReading, zaiReading } from './readings.ts'
import { LimitsDoc } from './refs.ts'
import type { LimitsState, Reading, Ring } from './refs.ts'

const State = defineDoc<LimitsState>({
  kind: LimitsDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ readings: {} }),
})
export const docs = [State]

export const CODEX = 'openai-codex'
export const ZAI = 'zai'
const CLAUDE = 'claude-code'
export const CODEX_EVERY = 10 * 60_000
export const ZAI_EVERY = CODEX_EVERY
const SAMPLE_EVERY = 5 * 60_000
const SAMPLES_KEPT = 3600_000
const ZAI_URL = 'https://api.z.ai/api/monitor/usage/quota/limit'
const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'

type Host = Pick<ExtensionHost, 'harness' | 'modelRuntime' | 'onOpen'>

export const codexDue = (state: LimitsState | undefined, now: number) =>
  (state?.codexAskedAt ?? 0) + CODEX_EVERY <= now

export const zaiDue = (state: LimitsState | undefined, now: number) =>
  (state?.zaiAskedAt ?? 0) + ZAI_EVERY <= now

const accountOf = (token: string) => {
  const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as {
    'https://api.openai.com/auth'?: { chatgpt_account_id?: string }
  }
  return claims['https://api.openai.com/auth']?.chatgpt_account_id
}

export async function fetchCodex(
  login: () => Promise<string | undefined>,
  now: number,
  request: typeof fetch = fetch,
): Promise<Reading | string> {
  let token: string | undefined
  try {
    token = await login()
  } catch (error) {
    console.error('limits: Codex login unavailable:', (error as Error).name)
    return 'login unavailable'
  }
  try {
    if (!token) return 'not logged in'
    const account = accountOf(token)
    const response = await request(USAGE_URL, {
      headers: {
        authorization: `Bearer ${token}`,
        ...(account ? { 'chatgpt-account-id': account } : {}),
        originator: 'pi',
      },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return `HTTP ${response.status}`
    return codexReading(await response.json(), now) ?? 'unexpected response'
  } catch (error) {
    console.error('limits: Codex usage request failed:', (error as Error).name)
    return 'request failed'
  }
}

export async function fetchZai(
  key: () => Promise<string | undefined>,
  now: number,
  request: typeof fetch = fetch,
): Promise<Reading | string> {
  let token: string | undefined
  try {
    token = await key()
  } catch (error) {
    console.error('limits: Z.AI key unavailable:', (error as Error).name)
    return 'login unavailable'
  }
  try {
    if (!token) return 'not logged in'
    const response = await request(ZAI_URL, {
      headers: {
        Authorization: token,
        'Accept-Language': 'en-US,en',
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return `HTTP ${response.status}`
    return zaiReading(await response.json(), now) ?? 'unexpected response'
  } catch (error) {
    console.error('limits: Z.AI quota request failed:', (error as Error).name)
    return 'request failed'
  }
}

function sample(doc: LimitsState, provider: string, reading: Reading, now: number) {
  const before = doc.samples?.[provider] ?? {}
  const rings: Record<string, Ring> = {}
  for (const window of reading.windows) {
    const old = before[window.name]
    const points = old && old.resetsAt === window.resetsAt ? old.points : []
    const last = points.at(-1)
    rings[window.name] = {
      ...(window.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }),
      points: [
        ...points.filter((point) => point.at > now - SAMPLES_KEPT),
        ...(last && now - last.at < SAMPLE_EVERY ? [] : [{ at: now, used: window.used }]),
      ],
    }
  }
  doc.samples = { ...doc.samples, [provider]: rings }
}

export function apply(doc: LimitsState, provider: string, result: Reading | string, now: number) {
  const before = doc.readings[provider]
  const reading =
    typeof result !== 'string'
      ? result
      : before?.windows.length
        ? { ...before, error: result }
        : { at: now, windows: [], error: result }
  doc.readings = { ...doc.readings, [provider]: reading }
  if (typeof result !== 'string') sample(doc, provider, result, now)
}

const codexLoggedIn = (host: Host) =>
  host.modelRuntime.getProviderAuthStatus(CODEX).configured && host.modelRuntime.isUsingOAuth(CODEX)

const zaiConfigured = (host: Host) => host.modelRuntime.getProviderAuthStatus(ZAI).configured

const claudePlanLabel = (host: Host) => {
  const status = host.modelRuntime.getProviderAuthStatus(CLAUDE)
  return 'label' in status ? status.label : undefined
}

export default function limits(host: Host) {
  const commit = <T>(work: (doc: LimitsState) => T) =>
    host.harness().commit(async (tx) => work(await tx.doc(State, ROOT_CONVERSATION_ID)), context)
  const refreshCodex = async () => {
    if (!codexLoggedIn(host)) return
    const now = Date.now()
    const claimed = await commit((doc) => {
      if (!codexDue(doc, now)) return false
      doc.codexAskedAt = now
      return true
    })
    if (!claimed) return
    const result = await fetchCodex(
      async () => (await host.modelRuntime.getAuth(CODEX))?.auth.apiKey,
      now,
    )
    await commit((doc) => apply(doc, CODEX, result, now))
  }
  const refreshZai = async () => {
    if (!zaiConfigured(host)) return
    const now = Date.now()
    const claimed = await commit((doc) => {
      if (!zaiDue(doc, now)) return false
      doc.zaiAskedAt = now
      return true
    })
    if (!claimed) return
    const result = await fetchZai(
      async () => (await host.modelRuntime.getAuth(ZAI))?.auth.apiKey,
      now,
    )
    await commit((doc) => apply(doc, ZAI, result, now))
  }
  const record = (why: string, work: Promise<void>) =>
    inProcess(
      why,
      work.catch((error: unknown) => console.error('limits: recording a reading failed:', error)),
    )
  host.onOpen(async () => {
    record('a usage reading is advisory: the next Codex answer asks again', refreshCodex())
    record('a usage reading is advisory: the next Z.AI answer asks again', refreshZai())
  })
  return defineExtension({
    name: 'limits',
    sections: [
      section('plan_pace', async (input, ctx) => {
        if (!input.agent.tools.some((tool) => tool.name === 'subagent')) return undefined
        const state = await host.harness().snapshot(State, ROOT_CONVERSATION_ID, ctx)
        const lines = paceLines(state?.readings ?? {}, Date.now())
        return lines.length ? lines.join('\n') : undefined
      }),
    ],
    hooks: [
      hook(GenerationTask, {
        afterResponse(message) {
          if (message.provider === CODEX)
            record('a usage reading is advisory: the next Codex answer asks again', refreshCodex())
          if (message.provider === ZAI)
            record('a usage reading is advisory: the next Z.AI answer asks again', refreshZai())
          if (message.provider !== CLAUDE) return
          const now = Date.now()
          const reading = claudeReading(message, now, claudePlanLabel(host))
          if (reading)
            record(
              'a usage reading is advisory: the next Claude Code answer carries a new one',
              commit((doc) => apply(doc, CLAUDE, reading, now)),
            )
        },
      }),
    ],
  })
}
