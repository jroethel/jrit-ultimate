import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { UI_REVISION } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  write: vi.fn<UiWrite>(),
  calls: [] as { path: string; args: unknown; source: string | null }[],
  failSend: false,
  unlisted: undefined as string | undefined,
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const { SOURCE_HEADER } = await import('../../../../shared/protocol.ts')
  const fetch = answerReadsWith(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path =
      typeof input === 'string' ? input : input instanceof Request ? input.url : input.href
    if (!path.startsWith('/api/extensions/'))
      return harness.server?.handle(path, init) ?? Response.json({ ok: true })
    const args = (JSON.parse((init?.body as string) ?? '{}') as { args?: unknown }).args
    const action = path.replace('/api/extensions/', '').replace('/actions/', '/')
    if (/send$|start$|started$/.test(action))
      harness.calls.push({
        path: action,
        args,
        source: new Headers(init?.headers).get(SOURCE_HEADER),
      })
    if (action === 'artifact-chat/recipients')
      return Response.json({
        result: {
          recipients: [
            { id: 2, title: '@ultimate', kind: 'agent', busy: false },
            { id: 8, title: 'Ship it', kind: 'branch', busy: false },
          ],
          reach: 'unknown',
          warn: true,
        },
      })
    if (action === 'artifact-chat/reference')
      return Response.json({ result: { title: 'Release plan', text: '> Published page: R' } })
    if (action === 'artifact-chat/send' && harness.failSend)
      return Response.json({ error: '#8 has ended; pick another agent.' }, { status: 500 })
    if (action === 'artifact-chat/send')
      return Response.json({ result: { unlisted: harness.unlisted } })
    if (action === 'subagents/standing') return Response.json({ result: 2 })
    if (action === 'threads/start') return Response.json({ result: { id: 99 } })
    return Response.json({ result: null })
  })
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(harness.write),
  }
})

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { ExtensionName } from '@/sdk/solid'
import threadsWeb from '../../../threads/web.solid.tsx'
import type { ArtifactPage } from '../../../artifacts/refs.ts'
import { TalkButtons, TalkDialog } from '../../dialog.solid.tsx'

const agent = createAgent()
harness.server = fakeSubscriptions(harness.sources)
const page = { path: '/plan/', title: 'Release plan' } as ArtifactPage

beforeEach(async () => {
  harness.calls.length = 0
  harness.failSend = false
  harness.unlisted = undefined
  harness.write.mockReset()
  let rev = 0
  harness.write.mockImplementation(async () => ({ ok: true, rev: ++rev }))
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  await registry.setLoaders({
    'extensions/threads/web.solid.tsx': async () => ({ default: threadsWeb }),
  })
  uiState.restarted()
  uiState.receive({ [UI_REVISION]: 0 })
  store.start()
  harness.sources.at(-1)!.open()
  renderSolid(() => (
    <ExtensionName value="artifact-chat">
      <TalkButtons page={page} />
      <TalkDialog />
    </ExtensionName>
  ))
  await settle()
  flush()
})

afterEach(async () => {
  await uiState.flush()
  store.stop()
  vi.unstubAllGlobals()
})

const button = (name: string) =>
  [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === name)!

async function press(name: string) {
  button(name).click()
  await settle()
  flush()
}

async function fill(label: string, value: string) {
  const control = agent.snapshot().find((row) => !row.offPage && row.label === label)!
  await agent.act({ steps: [{ ref: control.ref, action: 'setValue', args: [value] }] })
  await settle()
  flush()
}

it('sends the page to the picked agent as the person, and says when the repo could not be checked', async () => {
  await press('Send to…')
  expect(document.querySelector('[data-artifact-reach]')?.textContent).toContain(
    'Couldn’t check whether this repo is public',
  )
  expect(button('Send to @ultimate').disabled).toBe(true)
  await fill('Agent to send to', '8')
  await fill('Your message with the page', 'Check it')
  await press('Send to Ship it')
  expect(harness.calls).toEqual([
    {
      path: 'artifact-chat/send',
      args: { path: '/plan/', conversation: 8, text: 'Check it' },
      source: 'person',
    },
  ])
  expect(document.querySelector('[data-artifact-sent]')?.textContent).toContain('Sent to Ship it')
  await press('Close')
})

it('keeps the words and shows why when the send fails', async () => {
  harness.failSend = true
  await press('Send to…')
  await fill('Your message with the page', 'Check it')
  await press('Send to @ultimate')
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('has ended')
  expect(document.querySelector('textarea')?.value).toBe('Check it')
  await press('Cancel')
})

it('says a message went out and offers no second send when only recording it failed', async () => {
  harness.unlisted = 'disk full'
  await press('Send to…')
  await fill('Your message with the page', 'Check it')
  await press('Send to @ultimate')
  expect(document.querySelector('[data-artifact-sent]')?.textContent).toContain('Sent to @ultimate')
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('don’t send it again')
  expect(button('Send to @ultimate')).toBeUndefined()
  await press('Close')
})

it('starts a side chat of @ultimate about the page and records it', async () => {
  await press('Side chat')
  await fill('Your first message about the page', 'Is it done?')
  await press('Start side chat')
  expect(harness.calls).toEqual([
    {
      path: 'threads/start',
      args: {
        source: 2,
        text: 'Is it done?',
        about: { title: 'Release plan', text: '> Published page: R' },
      },
      source: 'person',
    },
    {
      path: 'artifact-chat/started',
      args: { path: '/plan/', thread: 99, text: 'Is it done?' },
      source: 'person',
    },
  ])
  expect(document.querySelector('[data-artifact-chat]')).toBeNull()
})
