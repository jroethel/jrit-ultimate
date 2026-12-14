import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  createRegistry,
  defineExtension,
  defineTask,
  Harness,
  MemoryStorage,
} from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import doneExtension, { Done, LIMIT, file, landed, markRead, published, update } from '../server.ts'
import { createTestExtensionHost, eventHost, until } from '../../../test/helpers.ts'
import { Published } from '../../artifacts/api.ts'
import { Standing } from '../../subagents/api.ts'
import { SubmissionLanded } from '../../workspaces/api.ts'
import type { LandedData } from '../../workspaces/api.ts'

const ULTIMATE = 5 as ConversationId

function fakeTx() {
  const docs = new Map<string, object>()
  return {
    doc: async (
      { definition: def }: { definition: { kind: string; initial: () => object } },
      id: number,
    ) => {
      const key = `${def.kind}:${id}`
      if (!docs.has(key))
        docs.set(
          key,
          def.kind === 'ultimate.standing-agents' ? { ultimate: ULTIMATE } : def.initial(),
        )
      return docs.get(key)
    },
    conversation: async () => undefined,
    scanConversations: async () => ({ items: [] }),
  } as unknown as Tx
}
const rows = async (tx: Tx) => (await tx.doc(Done, 1 as ConversationId)).items

const landing: LandedData = {
  submission: 's1',
  conversationId: 12 as ConversationId,
  at: 40 as never,
  sha: 'b'.repeat(40),
  base: 'a'.repeat(40),
  target: 'main',
  lander: 3 as ConversationId,
  divergence: 'Skipped the phone check: Tailscale was down.',
  title: 'Build the recipe list',
  summary: 'Recipes show on the home page.\nMore detail.',
  feature: 'Recipe List',
  commits: [{ sha: 'bbbbbbb', subject: 'recipes: list' }],
  commitCount: 3,
  paths: [],
  pushed: 'origin/main',
}

function extension() {
  const reactors = new Map<string, (tx: Tx, event: { data: unknown }) => unknown>()
  const ext = doneExtension(
    createTestExtensionHost({
      metadata: Metadata,
      react: (_name: string, events: readonly { name: string }[], handler: never) =>
        void reactors.set(events[0].name, handler),
    }),
  )
  const tool = ext.tools!.find((candidate) => candidate.name === 'done')!
  const run = (tx: Tx, conversationId: number, args: object) =>
    tool.execute(
      args as never,
      { conversationId, commit: (fn: (tx: Tx) => unknown) => fn(tx) } as never,
      undefined as never,
    )
  return { reactors, run }
}

it('keeps the newest 1000 rows by time', async () => {
  const tx = fakeTx()
  for (let i = 0; i < LIMIT + 2; i++) await file(tx, { kind: 'decision', title: `d${i}` }, 1000 + i)
  const items = await rows(tx)
  expect(items).toHaveLength(LIMIT)
  expect(items[0]).toMatchObject({
    title: 'd2',
    read: false,
    links: [],
    notes: [],
  })
})

it('files a landing with its range, summary line and divergence as a note', async () => {
  const { reactors } = extension()
  const tx = fakeTx()
  await reactors.get(SubmissionLanded.name)!(tx, { data: landing })
  await landed(tx, { ...landing, divergence: 'None.', summary: undefined }, Metadata)
  const [first, second] = await rows(tx)
  expect(first).toMatchObject({
    kind: 'landed',
    title: 'Build the recipe list',
    gist: 'Recipes show on the home page.',
    feature: 'Recipe List',
    conversation: 12,
    landing: {
      base: landing.base,
      sha: landing.sha,
      commits: 3,
      subjects: ['recipes: list'],
    },
    notes: [
      {
        conversation: 12,
        text: 'Skipped the phone check: Tailscale was down.',
      },
    ],
  })
  expect(second.notes).toEqual([])
  expect(second.gist).toBeUndefined()
})

it('files a published page once per slug; publishing it again updates the row and marks it unread', async () => {
  const { reactors } = extension()
  const tx = fakeTx()
  const page = {
    slug: 'packs',
    title: 'Knowledge packs',
    desktop: 'http://127.0.0.1:4790/packs/index.html',
    conversation: 7,
  }
  await reactors.get(Published.name)!(tx, { data: page })
  await markRead(tx, { id: 1 })
  await published(
    tx,
    {
      ...page,
      title: 'Knowledge packs v2',
      tailnet: 'https://box.ts.net:4753/packs/index.html',
      conversation: 8 as ConversationId,
    },
    5000,
  )
  expect(await rows(tx)).toMatchObject([
    {
      id: 1,
      kind: 'artefact',
      slug: 'packs',
      title: 'Knowledge packs v2',
      conversation: 8,
      at: 5000,
      read: false,
      links: [
        {
          label: 'page',
          url: page.desktop,
          tailnet: 'https://box.ts.net:4753/packs/index.html',
        },
      ],
    },
  ])
})

it('marks one row or all rows read', async () => {
  const tx = fakeTx()
  for (const title of ['a', 'b', 'c']) await file(tx, { kind: 'decision', title })
  expect(await markRead(tx, { id: 2 })).toEqual({ read: 1 })
  expect(await markRead(tx, { id: 2 })).toEqual({ read: 0 })
  expect(await markRead(tx, { all: true })).toEqual({ read: 2 })
  expect((await rows(tx)).every((item) => item.read)).toBe(true)
  await expect(markRead(tx, { id: 9 })).rejects.toThrow('No Done row 9')
})

it('attaches branch notes to a row and refuses a link that is not http', async () => {
  const tx = fakeTx()
  const { id } = await file(tx, { kind: 'assessment', title: 'Assess Done' })
  await update(
    tx,
    id,
    {
      note: {
        text: 'Scout: the inbox is core tier',
        conversation: 21 as ConversationId,
      },
    },
    10,
  )
  await update(
    tx,
    id,
    {
      gist: 'Build it as its own tab',
      note: { text: 'Reviewer: no blockers' },
    },
    11,
  )
  expect((await rows(tx))[0]).toMatchObject({
    gist: 'Build it as its own tab',
    notes: [
      { text: 'Scout: the inbox is core tier', conversation: 21, at: 10 },
      { text: 'Reviewer: no blockers', at: 11 },
    ],
  })
  await expect(update(tx, id, { links: [{ url: 'javascript:alert(1)' }] })).rejects.toThrow(
    'http:// or https://',
  )
})

it('lets only @ultimate use the tool', async () => {
  const { run } = extension()
  const tx = fakeTx()
  await expect(run(tx, 9, { action: 'list' })).rejects.toThrow('Only @ultimate')
  await run(tx, ULTIMATE, {
    action: 'add',
    kind: 'settings',
    title: 'Thinking set to medium for scouts',
    gist: 'Scouts spend less quota',
    links: [{ path: '~/.ultimate/settings.json' }],
  })
  await run(tx, ULTIMATE, {
    action: 'update',
    id: 1,
    note: { text: 'From #30', conversation: 30 },
  })
  const listed = await run(tx, ULTIMATE, { action: 'list' })
  expect(listed.output?.[0]).toMatchObject({
    text: '- 1 settings (unread): Thinking set to medium for scouts — Scouts spend less quota',
  })
  expect((await rows(tx))[0].notes).toMatchObject([{ text: 'From #30', conversation: 30 }])
  await expect(run(tx, ULTIMATE, { action: 'add', title: 'x' })).rejects.toThrow('needs a kind')
})

it('updates a filed row and republishes a page in a real transaction', async () => {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  try {
    const page = {
      slug: 'packs',
      title: 'Knowledge packs',
      desktop: 'http://127.0.0.1:4790/packs/',
      conversation: 7 as ConversationId,
    }
    const { id } = await harness.commit((tx) => landed(tx, landing, Metadata), context)
    await harness.commit((tx) => published(tx, page), context)
    const updated = await harness.commit(
      (tx) =>
        update(tx, id, {
          gist: 'Recipes are live',
          note: { text: 'From #30' },
        }),
      context,
    )
    expect(updated).toMatchObject({
      gist: 'Recipes are live',
      notes: [{}, { text: 'From #30' }],
    })
    expect(await harness.commit((tx) => published(tx, page), context)).toMatchObject({ id: 2 })
  } finally {
    await harness.close(context)
  }
})

it('files rows from real landed and published events, through the event log', async () => {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  const events = eventHost(() => harness, 'done')
  doneExtension(createTestExtensionHost({ ...events, metadata: Metadata }))
  await events.start()
  try {
    await harness.commit((tx) => events.emit(tx, SubmissionLanded, landing), context)
    await harness.commit(
      (tx) =>
        events.emit(tx, Published, {
          slug: 'packs',
          title: 'Knowledge packs',
          desktop: 'http://127.0.0.1:4790/packs/',
          conversation: 7 as ConversationId,
        }),
      context,
    )
    await until(events.settled)
    const done = await harness.snapshot(Done, 1 as ConversationId, context)
    expect(done?.items.map((item) => item.kind)).toEqual(['landed', 'artefact'])
  } finally {
    await events.stop()
    await harness.close(context)
  }
})

const anchor = defineTask<null, { phase: 'done' }, null>({
  name: 'done-test-anchor',
  version: 1,
  initial: () => ({ phase: 'done' }),
  phases: {
    done: async (_task, runtime, caller) => {
      await runtime.commit(
        () => ({
          status: 'terminal',
          outcome: { status: 'completed', result: null },
        }),
        caller,
      )
    },
  },
  abort: async (_task, runtime, caller) => {
    await runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), caller)
  },
})

it('stores chains in a real transaction: a landing derives its own, add and update take one', async () => {
  const registry = createRegistry()
  registry.install(defineExtension({ name: 'done-test', tasks: [anchor] }))
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry },
    context,
  )
  const root = await harness.root(context)
  try {
    const at = await harness.commit(
      (tx) =>
        tx.appendEntry(root.id, {
          kind: 'pi.user',
          model: [{ role: 'user', content: 'Build it', timestamp: 1 }],
        }),
      context,
    )
    const { branch, reviewer } = await harness.commit(async (tx) => {
      Object.assign(await tx.doc(Metadata, root.id), { title: '@ultimate' })
      Object.assign(await tx.doc(Standing, root.id), { ultimate: root.id })
      const fork = await tx.forkConversation(root.id, at.id, {
        ownership: { kind: 'ownerless' },
      })
      Object.assign(await tx.doc(Metadata, fork.id), {
        title: 'Build the recipe list',
        label: 'coordinator',
      })
      const owner = await tx.createTask(anchor, null, {
        ownership: { kind: 'conversation' },
        conversationId: fork.id,
        background: true,
      })
      const helper = await tx.createConversation({
        ownership: { kind: 'task', taskId: owner },
      })
      Object.assign(await tx.doc(Metadata, helper.id), {
        title: 'Review the range',
        label: 'reviewer',
      })
      return { branch: fork.id, reviewer: helper.id }
    }, context)
    const row = await harness.commit(
      (tx) => landed(tx, { ...landing, conversationId: branch }, Metadata, 7),
      context,
    )
    expect(row.chain).toEqual([
      { conversation: root.id, role: '@ultimate' },
      {
        conversation: branch,
        role: 'coordinator',
        title: 'Build the recipe list',
      },
      {
        conversation: reviewer,
        role: 'reviewer',
        title: 'Review the range',
        nested: true,
      },
      { conversation: 3, role: 'landed', title: '3 commits bbbbbbb', at: 7 },
    ])
    const crossing = [
      { conversation: root.id, role: '@ultimate' },
      {
        role: 'message',
        title: 'Add a tailnet-port column',
        message: 232,
        key: 'e7f0',
      },
      { project: 'deploy-kit', role: 'received', message: 141, key: 'e7f0' },
    ]
    const { run } = extension()
    await harness.commit(
      (tx) =>
        run(tx, root.id, {
          action: 'add',
          kind: 'closed',
          title: 'ultimate-ps shows each tailnet port',
          chain: crossing,
        }),
      context,
    )
    const updated = await harness.commit(
      (tx) => update(tx, row.id, { chain: crossing.slice(0, 2) }),
      context,
    )
    expect(updated.chain).toEqual(crossing.slice(0, 2))
    const done = await harness.snapshot(Done, 1 as ConversationId, context)
    expect(done?.items.map((item) => item.chain?.length)).toEqual([2, 3])
  } finally {
    await harness.close(context)
  }
})

it('records an origin from his own words, refuses anything else, and pre-fills a landing from Origin: lines', async () => {
  const registry = createRegistry()
  registry.install(defineExtension({ name: 'done-test', tasks: [anchor] }))
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry },
    context,
  )
  const root = await harness.root(context)
  try {
    const said = 'how about adding:\n- a kanban option with columns for status\n- a lineage rail'
    const { typed, answer, mine, card } = await harness.commit(async (tx) => {
      Object.assign(await tx.doc(Standing, root.id), { ultimate: root.id })
      const said1 = await tx.appendEntry(root.id, {
        kind: 'pi.user',
        input: true,
        data: { device: 'desktop' },
        model: [{ role: 'user', content: said, timestamp: 100 }],
      } as never)
      const answered = await tx.appendEntry(root.id, {
        kind: 'board.answered',
        data: { message: 9, from: 12 },
        model: [
          {
            role: 'user',
            content:
              "The user answered #12's questions (message 9):\n1a. Land it?: yes\n\nNote: trace each idea back to its origin",
            timestamp: 200,
          },
        ],
      })
      const own = await tx.appendEntry(root.id, {
        kind: 'pi.assistant',
        model: [{ role: 'assistant', content: [{ type: 'text', text: 'a kanban option' }] }],
      } as never)
      const settled = await tx.appendEntry(root.id, {
        kind: 'board.message',
        input: true,
        data: { id: 10, from: 'user', text: 'a kanban option', via: root.id },
        model: [{ role: 'user', content: 'a kanban option', timestamp: 250 }],
      } as never)
      return { typed: said1.id, answer: answered.id, mine: own.id, card: settled.id }
    }, context)
    const { run } = extension()
    const add = (origin: object) =>
      harness.commit(
        (tx) => run(tx, root.id, { action: 'add', kind: 'decision', title: 'Kanban', origin }),
        context,
      )
    await add({
      quotes: [
        { conversation: root.id, entry: typed, excerpt: 'a kanban option with columns' },
        { conversation: root.id, entry: answer, excerpt: 'trace each idea back to its origin' },
        { conversation: 44, entry: 145, excerpt: 'from deploy-kit', project: 'deploy-kit' },
      ],
      replies: [{ conversation: root.id, entry: answer }],
    })
    await expect(
      add({ quotes: [{ conversation: root.id, entry: typed, excerpt: 'a board with columns' }] }),
    ).rejects.toThrow('word for word')
    await expect(
      add({ quotes: [{ conversation: root.id, entry: mine, excerpt: 'a kanban option' }] }),
    ).rejects.toThrow("not one of the user's own messages")
    await expect(
      add({ quotes: [{ conversation: root.id, entry: card, excerpt: 'a kanban option' }] }),
    ).rejects.toThrow("not one of the user's own messages")
    const chain = [{ role: '@ultimate', conversation: root.id }]
    await harness.commit((tx) => update(tx, 1, { chain }), context)
    const updated = await harness.commit(
      (tx) =>
        update(tx, 1, {
          origin: { quotes: [{ conversation: root.id, entry: typed, excerpt: 'a lineage rail' }] },
        }),
      context,
    )
    expect(updated.chain).toEqual(chain)
    expect(updated.origin).toEqual({
      quotes: [{ conversation: root.id, entry: typed, excerpt: 'a lineage rail', at: 100 }],
    })

    const branch = async (prompt: string) =>
      harness.commit(async (tx) => {
        const fork = await tx.forkConversation(root.id, mine, { ownership: { kind: 'ownerless' } })
        const input = await tx.appendEntry(fork.id, {
          kind: 'pi.user',
          input: true,
          model: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image', data: 'AA==', mimeType: 'image/png' },
              ],
              timestamp: 300,
            },
          ],
        } as never)
        return { id: fork.id, prompt: input.id }
      }, context)
    const tracedBranch = await branch(
      `Build it.\n\nOrigin: #${root.id}/${typed}\nOrigin: #${root.id}/${answer}\n`,
    )
    const traced = tracedBranch.id
    const untraced = (await branch('Build it.')).id
    await expect(
      harness.commit(
        (tx) =>
          run(tx, root.id, {
            action: 'update',
            id: 1,
            origin: {
              quotes: [{ conversation: traced, entry: tracedBranch.prompt, excerpt: 'Build it.' }],
            },
          }),
        context,
      ),
    ).rejects.toThrow('never a prompt an agent wrote')
    const first = await harness.commit(
      (tx) => landed(tx, { ...landing, conversationId: traced }, Metadata),
      context,
    )
    expect(first.origin?.quotes).toEqual([
      { conversation: root.id, entry: typed, excerpt: said, at: 100 },
      {
        conversation: root.id,
        entry: answer,
        excerpt: '1a. Land it?: yes\n\nNote: trace each idea back to its origin',
        at: 200,
      },
    ])
    const second = await harness.commit(
      (tx) => landed(tx, { ...landing, conversationId: untraced }, Metadata),
      context,
    )
    expect(second.origin).toBeUndefined()
    const done = await harness.snapshot(Done, 1 as ConversationId, context)
    expect(done?.items[0].origin?.quotes.map((quote) => quote.at)).toEqual([100])
  } finally {
    await harness.close(context)
  }
})
