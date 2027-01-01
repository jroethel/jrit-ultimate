import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { JsonValue } from '@earendil-works/chord/json'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  createRegistry,
  Harness,
  MemoryStorage,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { context } from '../../../server/harness.ts'
import { SOURCE_HEADER } from '../../../shared/protocol.ts'
import { createTestExtensionHost, temp } from '../../../test/helpers.ts'
import type { ArtifactPage } from '../../artifacts/refs.ts'
import { takeReference } from '../reference.shared.ts'
import { actions, docs } from '../server.ts'

const closers: (() => unknown)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

const page: ArtifactPage = {
  slug: 'plan',
  title: 'Release plan',
  scope: 'local',
  available: ['local', 'global'],
  addresses: { local: '/plan/', global: '/_global/plan/' },
  pages: ['index.html'],
  path: '/plan/',
  folder: '/pages/plan',
  desktop: 'http://127.0.0.1:4790/plan/',
  project: 'my-app',
  updated: 1000,
}

const rows = [
  { id: 1 },
  { id: 5, title: '@architect', label: 'agent' },
  { id: 6, title: '@ultimate', label: 'agent', busy: true },
  { id: 7, title: '@lander', label: 'lander' },
  { id: 8, title: 'Ship it', label: 'coordinator', parent: { conversationId: 6 } },
  { id: 9, title: 'Landed', label: 'coordinator', parent: { conversationId: 6 }, concluded: true },
  { id: 10, title: 'why?', label: 'thread', parent: { conversationId: 6 } },
  { id: 11, title: 'scan', label: 'scout', owner: { conversationId: 6 } },
]

/** Another project's Ultimate: answers the reads a send makes and records what is submitted. */
async function site(repo: JsonValue, drops = false) {
  const submitted: { path: string; text: string; source?: string }[] = []
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += String(chunk)
    const path = request.url ?? ''
    const body = JSON.parse(raw) as { text?: string; args?: { args?: { id?: number }[] } }
    const reply = (status: number, value: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(value))
    }
    if (path.endsWith('/submit')) {
      const source = request.headers[SOURCE_HEADER] as string | undefined
      submitted.push({ path, text: body.text!, source })
      if (drops) return request.socket.destroy()
      return reply(202, { submissionId: 1 })
    }
    if (path.endsWith('/workspaces/actions/repo'))
      return repo === 'fails' ? reply(500, { error: 'no git' }) : reply(200, { result: repo })
    const only = body.args?.args?.[0]?.id
    return reply(200, { result: only ? rows.filter((row) => row.id === only) : rows })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  closers.push(() => server.close())
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, submitted }
}

async function fixture(url: string, listed: ArtifactPage = page) {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  closers.push(() => harness.close(context))
  const project = { home: '', conversations: [] }
  const host = createTestExtensionHost({
    harness: () => harness,
    userHome: await temp(),
    notice: () => {},
    projects: async () => [
      { ...project, name: 'my-app', current: true },
      { ...project, name: 'shop', current: false, running: { pid: 1, url } },
    ],
    invoke: async (name: string) => (name === 'artifacts' ? { pages: [listed], trash: [] } : rows),
  })
  const ctx = (source: 'person' | 'agent') =>
    ({ host, by: { source }, signal: AbortSignal.timeout(5000) }) as unknown as ActionContext
  const sent = async () =>
    (await harness.snapshot(docs[0], ROOT_CONVERSATION_ID, context))?.sent ?? []
  return {
    recipients: () => actions.recipients({ path: '/plan/', project: 'shop' }, ctx('person')),
    send: (args: Record<string, JsonValue>, source: 'person' | 'agent' = 'person') =>
      actions.send({ path: '/plan/', project: 'shop', text: 'Check it', ...args }, ctx(source)),
    sent,
  }
}

const repo = (visibility?: string) => ({ key: 'github.com/owner/shop', visibility }) as JsonValue

it('offers the standing agents and open branches of another project, @ultimate first', async () => {
  const { url } = await site(repo('private'))
  const { recipients } = await (await fixture(url)).recipients()
  expect(recipients.map((item) => [item.title, item.kind, item.busy])).toEqual([
    ['@ultimate', 'agent', true],
    ['@architect', 'agent', false],
    ['Ship it', 'branch', false],
  ])
})

it('warns for a public repository and for one it could not check, never for a private one or none', async () => {
  const seen = []
  for (const told of [repo('public'), 'fails', repo('private'), null]) {
    const { reach, warn } = await (await fixture((await site(told)).url)).recipients()
    seen.push([reach, warn])
  }
  expect(seen).toEqual([
    ['public', true],
    ['unknown', true],
    ['private', false],
    ['none', false],
  ])
})

it('sends the page as the user, tells the agent to keep it out of a public repo, and records it', async () => {
  const { url, submitted } = await site(repo('public'))
  const f = await fixture(url)
  await f.send({ conversation: 8 })
  expect(submitted).toHaveLength(1)
  expect(submitted[0]).toMatchObject({ path: '/api/conversations/8/submit', source: 'person' })
  const found = takeReference(submitted[0].text)!
  expect(found.words).toBe('Check it')
  expect(found.reference).toMatchObject({
    title: 'Release plan',
    path: '/plan/',
    link: 'http://127.0.0.1:4790/plan/',
    updated: 1000,
    keepOut: true,
    from: expect.stringMatching(/^my-app on /),
  })
  expect(submitted[0].text).toContain('Do not copy its content')
  expect(await f.sent()).toEqual([
    expect.objectContaining({
      path: '/plan/',
      kind: 'message',
      conversation: 8,
      to: 'Ship it',
      text: 'Check it',
      project: 'shop',
    }),
  ])
})

it("refuses an ended conversation, a page that is not here and an agent's call, and sends nothing", async () => {
  const { url, submitted } = await site(repo('private'))
  const f = await fixture(url)
  await expect(f.send({ conversation: 9 })).rejects.toThrow('has ended')
  await expect(f.send({ conversation: 8 }, 'agent')).rejects.toThrow('Only the user')
  await expect(f.send({ conversation: 8, path: '/gone/' })).rejects.toThrow('No published page')
  const away = await fixture(url, { ...page, unavailable: 'Local to another machine.' })
  await expect(away.send({ conversation: 8 })).rejects.toThrow('not on this machine')
  expect(submitted).toEqual([])
  expect(await f.sent()).toEqual([])
})

it('says the message may have arrived when the other side stops answering after taking it', async () => {
  const { url, submitted } = await site(repo('private'), true)
  const f = await fixture(url)
  await expect(f.send({ conversation: 8 })).rejects.toThrow('may have arrived: look at #8')
  expect(submitted).toHaveLength(1)
  expect(await f.sent()).toEqual([])
})
