import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, it } from 'vitest'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry'
import { TurnRelay, usageLimitError } from '@earendil-works/pi-claude-code/src/turn-relay.ts'

// Pi upstream: @earendil-works/pi-claude-code@0.1.0 src/turn-relay.ts — one TLS "bad record mac" from a flaky network
// ended the turn as an incomplete response. The pnpm patch retries a transport failure before any response byte
// reached Claude Code. Drop with the matching patch when upstream does this.
const delays = TurnRelay.transportRetryDelaysMs
afterEach(() => {
  TurnRelay.transportRetryDelaysMs = delays
})

const completed = [
  {
    type: 'message_start',
    message: { id: 'msg_1', role: 'assistant', content: [], usage: { input_tokens: 2 } },
  },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
  { type: 'message_stop' },
]
  .map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`)
  .join('')

it('retries a request whose connection broke before the response', async () => {
  TurnRelay.transportRetryDelaysMs = [0]
  const bodies: string[] = []
  const upstream = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    bodies.push(body)
    // The first connection dies the way a corrupted TLS record kills it: no status, no bytes.
    if (bodies.length === 1) request.socket.destroy()
    else response.writeHead(200, { 'content-type': 'text/event-stream' }).end(completed)
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const relay = new TurnRelay(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`, 1_000)
  const url = await relay.start()
  relay.beginTurn()
  try {
    const response = await fetch(`${url}/v1/messages`, { method: 'POST', body: '{"turn":1}' })
    await response.text()
    await relay.settled()
    expect(response.status).toBe(200)
    expect(relay.failure).toBeUndefined()
    expect(relay.capture.complete).toBe(true)
    expect(bodies).toEqual(['{"turn":1}', '{"turn":1}'])
  } finally {
    await relay.close()
    upstream.close()
  }
})

// Pi upstream: the pnpm patch ends the upstream request when Claude Code closes its connection. The relay kept waiting
// for a client that had gone, so the turn hung until the 900 s stall limit (#153015).
it('ends the turn when Claude Code gives up before the answer', async () => {
  let asked = () => {}
  const upstreamAsked = new Promise<void>((resolve) => (asked = resolve))
  const upstream = createServer(() => asked())
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const relay = new TurnRelay(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`, 1_000)
  const url = await relay.start()
  relay.beginTurn()
  try {
    const client = httpRequest(`${url}/v1/messages`, { method: 'POST' })
    client.on('error', () => {})
    client.end('{}')
    await upstreamAsked
    client.destroy()
    await relay.settled()
    expect(relay.failure).toBe('Error: Claude Code disconnected from the turn relay')
    expect(relay.upstreamFailed).toBe(true)
  } finally {
    await relay.close()
    upstream.closeAllConnections()
    upstream.close()
  }
})

// Pi upstream: the pnpm patch reads Anthropic's unified rate-limit headers on a refused request. A plan's usage limit
// (429, status rejected) becomes a non-retryable error that names its reset, so the run fails at once and the routes
// extension can move it, instead of pausing Claude Code for Play rounds that only hit the limit again.
it('names a usage limit from the headers of a refused request, and keeps other 429s retryable', async () => {
  const limit = {
    'anthropic-ratelimit-unified-status': 'rejected',
    'anthropic-ratelimit-unified-reset': '1797735000',
    'anthropic-ratelimit-unified-representative-claim': 'five_hour',
  }
  const upstream = createServer((_request, response) =>
    response
      .writeHead(429, { 'content-type': 'application/json', ...limit })
      .end('{"error":{"message":"This request would exceed your account\'s rate limit."}}'),
  )
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const relay = new TurnRelay(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`, 1_000)
  const url = await relay.start()
  relay.beginTurn()
  try {
    await (await fetch(`${url}/v1/messages`, { method: 'POST', body: '{}' })).text()
    await relay.settled()
    expect(relay.limitHeaders).toEqual({
      status: 'rejected',
      reset: '1797735000',
      'representative-claim': 'five_hour',
    })
    const error = usageLimitError(relay.status, relay.limitHeaders)!
    expect(error.message).toBe(
      'Claude Code usage limit reached (five_hour), resets at 2026-12-20T02:50:00.000Z: quota exceeded',
    )
    const retryable = (errorMessage: string) =>
      isRetryableAssistantError({ stopReason: 'error', errorMessage } as AssistantMessage)
    expect(retryable(error.message)).toBe(false)
    expect(
      usageLimitError(429, { ...relay.limitHeaders, status: 'allowed_warning' }),
    ).toBeUndefined()
    expect(usageLimitError(429, {})).toBeUndefined()
    expect(usageLimitError(429, { status: 'rejected', reset: '1e20' })?.message).toBe(
      'Claude Code usage limit reached: quota exceeded',
    )
  } finally {
    await relay.close()
    upstream.close()
  }
})
