import type { ConversationId, SubmissionDraft, Tx } from '@earendil-works/pi-durable'
import { createModels } from '@earendil-works/pi-ai/models'
import type { JsonValue } from '@earendil-works/chord/json'
import {
  createRegistry,
  Harness,
  MemoryStorage,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { context } from '../../../server/harness.ts'
import { SOURCE_HEADER } from '../../../shared/protocol.ts'
import { createTestExtensionHost, temp } from '../../../test/helpers.ts'
import { add, Inbox } from '../../inbox/server.ts'
import { Standing } from '../../subagents/api.ts'
import { actions } from '../server.ts'

const ULTIMATE = 5 as ConversationId
const closers: (() => unknown)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

/** Another project's Ultimate: answers `inbox/add` with to-do 41, `standing` with 9, and records each call's source. */
async function deployKit(answer: { add?: number } = {}) {
  const calls: { path: string; body: JsonValue; source?: string }[] = []
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += String(chunk)
    const body = JSON.parse(raw) as JsonValue
    const path = request.url ?? ''
    calls.push({ path, body, source: request.headers[SOURCE_HEADER] as string | undefined })
    const reply = path.endsWith('/inbox/actions/add')
      ? answer.add === undefined
        ? [500, { error: 'Inbox is off' }]
        : [200, { result: { id: answer.add } }]
      : path.endsWith('/subagents/actions/standing')
        ? [200, { result: 9 }]
        : [202, { submissionId: 1 }]
    response.writeHead(reply[0] as number, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(reply[1]))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  closers.push(() => server.close())
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls }
}

async function fixture(url: string) {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  closers.push(() => harness.close(context))
  await harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ULTIMATE
    await add(tx, 'Ship the deploy fix', 'user')
  }, context)
  const notes: { to: number; draft: SubmissionDraft }[] = []
  const emitted: { name: string; data: unknown }[] = []
  const userHome = await temp()
  const host = createTestExtensionHost({
    harness: () => harness,
    doc: (kind: string) => (kind === 'todos' ? Inbox : undefined),
    userHome,
    projects: async () => [
      { name: 'ultimate', current: true, home: '', conversations: [] },
      {
        name: 'deploy-kit',
        current: false,
        home: '',
        conversations: [],
        running: { pid: 1, url },
      },
    ],
    need: () => ({
      submitAfter: async (_tx: Tx, to: number, draft: SubmissionDraft) =>
        void notes.push({ to, draft }),
    }),
    emit: async (_tx: Tx, event: { name: string }, data: unknown) =>
      void emitted.push({ name: event.name, data }),
  })
  const call = (args: JsonValue, source: 'person' | 'agent' = 'person') =>
    actions.move(args, { host, by: { source } } as ActionContext)
  const todo = async () =>
    (await harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context))!.items.find(
      (item) => item.id === 1,
    )!
  return { call, notes, emitted, todo }
}

it('moves a to-do: added there under a stable key, ticked here, @ultimate told, the comment sent as the user', async () => {
  const target = await deployKit({ add: 41 })
  const f = await fixture(target.url)
  const moved = await f.call({ id: 1, project: 'deploy-kit', comment: 'Go ahead, diagram after.' })
  expect(moved).toEqual({ project: 'deploy-kit', id: 41, started: true })
  expect(target.calls.map((call) => call.path)).toEqual([
    '/api/extensions/inbox/actions/add',
    '/api/extensions/subagents/actions/standing',
    '/api/conversations/9/submit',
  ])
  expect(target.calls[0].body).toEqual({
    args: {
      text: 'Ship the deploy fix',
      owner: 'user',
      key: expect.stringMatching(/^todo-move:ultimate@.+:1$/),
    },
  })
  expect(target.calls[2]).toMatchObject({
    source: 'person',
    body: {
      text: 'About newly moved to-do #41 (from ultimate #1): Go ahead, diagram after.',
      whenBusy: 'followUp',
    },
  })
  expect((await f.todo()).done).toBeTypeOf('number')
  expect(f.notes).toMatchObject([
    {
      to: ULTIMATE,
      draft: { type: 'write', entry: { kind: 'todo-move.note', data: { from: 1, id: 41 } } },
    },
  ])
  expect(f.emitted).toEqual([
    {
      name: 'todo-move.moved',
      data: {
        from: 1,
        text: 'Ship the deploy fix',
        project: 'deploy-kit',
        id: 41,
        url: target.url,
      },
    },
  ])
})

it('keeps the to-do open and tells nobody when the target does not take it', async () => {
  const target = await deployKit()
  const f = await fixture(target.url)
  await expect(f.call({ id: 1, project: 'deploy-kit' })).rejects.toThrow('Inbox is off')
  expect((await f.todo()).done).toBeUndefined()
  expect(f.notes).toEqual([])
  expect(f.emitted).toEqual([])
})

it("refuses an agent's call", async () => {
  const target = await deployKit({ add: 41 })
  const f = await fixture(target.url)
  await expect(f.call({ id: 1, project: 'deploy-kit' }, 'agent')).rejects.toThrow(
    'Only the user moves a to-do',
  )
  expect(target.calls).toEqual([])
})
