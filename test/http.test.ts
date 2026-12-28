import dns from 'node:dns'
import {
  getDefaultAutoSelectFamilyAttemptTimeout,
  setDefaultAutoSelectFamilyAttemptTimeout,
} from 'node:net'
import { getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { afterEach, expect, it, vi } from 'vitest'
import { configureHttpDispatcher } from '../server/http.ts'
import { until } from './helpers.ts'

const originalDispatcher = getGlobalDispatcher()
const originalAttemptTimeout = getDefaultAutoSelectFamilyAttemptTimeout()

afterEach(async () => {
  vi.restoreAllMocks()
  const dispatcher = getGlobalDispatcher()
  setDefaultAutoSelectFamilyAttemptTimeout(originalAttemptTimeout)
  setGlobalDispatcher(originalDispatcher)
  await dispatcher.close()
})

it('sets the node:net family attempt timeout for callers outside undici', () => {
  setDefaultAutoSelectFamilyAttemptTimeout(500)
  configureHttpDispatcher()
  expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBe(2_000)
})

// Node runs two name lookups at once. The projects rail kept asking a machine whose name did not resolve; each abandoned
// request left its lookup queued for 30 s, and the lookup of api.anthropic.com waited behind them (#153015).
it('looks an unanswered name up once however many requests give up on it, and again after it failed', async () => {
  type Answer = (error: Error | null, addresses: dns.LookupAddress[]) => void
  const lookups: { hostname: string; answer: Answer }[] = []
  vi.spyOn(dns, 'lookup').mockImplementation(((
    hostname: string,
    _options: object,
    answer: Answer,
  ) => lookups.push({ hostname, answer })) as unknown as typeof dns.lookup)
  const asked = () => lookups.map(({ hostname }) => hostname)
  configureHttpDispatcher()
  const abandon = async () => {
    const control = new AbortController()
    const request = fetch('http://machine.invalid/', { signal: control.signal })
    request.catch(() => {})
    await new Promise(setImmediate)
    control.abort()
    await expect(request).rejects.toThrow('aborted')
  }
  for (let poll = 0; poll < 5; poll++) await abandon()
  expect(asked()).toEqual(['machine.invalid'])

  const other = fetch('http://other.invalid/')
  other.catch(() => {})
  await until(() => lookups.length === 2)
  expect(asked()).toEqual(['machine.invalid', 'other.invalid'])
  for (const { answer } of lookups) answer(new Error('no such name'), [])
  await expect(other).rejects.toThrow('fetch failed')

  await abandon()
  expect(asked()).toEqual(['machine.invalid', 'other.invalid', 'machine.invalid'])
  lookups.at(-1)!.answer(new Error('no such name'), [])
})
