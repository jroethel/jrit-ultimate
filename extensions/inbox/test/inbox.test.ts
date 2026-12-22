import { validateToolArguments } from '@earendil-works/pi-ai/utils/validation'
import type { ConversationId, GenerationHooks, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { expect, it } from 'vitest'
import inboxExtension, {
  add,
  append,
  Inbox,
  DONE_LIMIT,
  KEY_LIMIT,
  mark,
  notice,
  noteFor,
  update,
} from '../server.ts'
import { prepareHarness } from '../../../server/harness.ts'
import { createTestExtensionHost, removeTemp, temp } from '../../../test/helpers.ts'
import { Concluded } from '../../conversations/api.ts'
import { RunFailed } from '../api.ts'

const ULTIMATE = 5 as ConversationId

/** A transaction over plain documents, keyed by kind and conversation; @ultimate is conversation 5. */
function fakeTx() {
  const docs = new Map<string, object>()
  const heads: { id: number }[] = []
  const placed = new Map<number, { entry: number }>()
  const owners = new Map<number, number>()
  return {
    docs,
    heads,
    placed,
    owners,
    tx: {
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
      latestHeadMarker: async () => heads.at(-1),
      submission: async (id: number | undefined) => {
        if (id === undefined) throw new TypeError('submission read without an id')
        return placed.get(id)
      },
      conversation: async (id: number) =>
        owners.has(id) ? { owner: { conversationId: owners.get(id) } } : {},
    } as unknown as Tx,
  }
}
const list = async (tx: Tx) => (await tx.doc(Inbox, 1 as ConversationId)).items
const settings = (project: object) => ({
  userHome: '/nonexistent',
  projectSettings: async () => project,
})

it('adds to-dos by owner and refuses empty text or an unknown owner', async () => {
  const { tx } = fakeTx()
  expect(await add(tx, '  Deploy fleet  ', 'ultimate')).toMatchObject({
    id: 1,
    text: 'Deploy fleet',
  })
  expect(await add(tx, 'Rotate the key', 'user')).toMatchObject({ id: 2, owner: 'user' })
  await expect(add(tx, ' ', 'user')).rejects.toThrow('nonempty')
  await expect(add(tx, 'x', 'lander')).rejects.toThrow('owner')
  expect((await list(tx)).map((todo) => todo.id)).toEqual([1, 2])
})

it('files a keyed to-do once, remembering the newest keys', async () => {
  const { tx } = fakeTx()
  const first = await add(tx, 'Capture 1', 'user', 'cap-1')
  expect(await add(tx, 'Capture 1 retried', 'user', 'cap-1')).toMatchObject({
    id: first.id,
    text: 'Capture 1',
  })
  await add(tx, 'Capture 2', 'user', 'cap-2')
  await add(tx, 'Plain', 'user')
  await add(tx, 'Plain', 'user')
  expect((await list(tx)).map((item) => item.text)).toEqual([
    'Capture 1',
    'Capture 2',
    'Plain',
    'Plain',
  ])
  for (let i = 3; i <= KEY_LIMIT + 1; i++) await add(tx, `c${i}`, 'user', `cap-${i}`)
  expect((await add(tx, 'Capture 2 again', 'user', 'cap-2')).text).toBe('Capture 2')
  expect((await add(tx, 'Capture 1 again', 'user', 'cap-1')).text).toBe('Capture 1 again')
  await expect(add(tx, 'x', 'user', '')).rejects.toThrow('key must be a nonempty string')
  await expect(add(tx, 'x', 'user', 'k'.repeat(201))).rejects.toThrow('at most 200')
})

it('ticks an item, keeping only the newest done ones', async () => {
  const { tx } = fakeTx()
  for (let i = 0; i < DONE_LIMIT + 2; i++) await add(tx, `t${i}`, 'ultimate')
  expect((await mark(tx, 1)).done).toBeTypeOf('number')
  // Everything but the last was ticked long ago, in id order; ticking the last drops the two oldest ticks.
  for (const item of (await list(tx)).slice(0, -1)) item.done = item.id
  await mark(tx, DONE_LIMIT + 2)
  const ids = (await list(tx)).map((item) => item.id)
  expect(ids).toEqual(Array.from({ length: DONE_LIMIT }, (_, i) => i + 3))
  await expect(mark(tx, 999)).rejects.toThrow('No inbox item 999')
})

it('reads a stored v1 to-do list as v2 inbox items', () => {
  const stored = { next: 3, items: [{ id: 2, text: 'Rotate the key', owner: 'user', at: 1 }] }
  expect(Inbox.definition.migrate!(stored, 1)).toEqual({
    next: 3,
    items: [{ id: 2, kind: 'todo', text: 'Rotate the key', owner: 'user', at: 1 }],
  })
})

it('keeps one open notice per text, and leaves notices and failures out of the to-do note', async () => {
  const { tx } = fakeTx()
  await notice(tx, 'Missing KEY')
  await notice(tx, 'Missing KEY')
  await append(tx, { kind: 'failure', text: '#4 failed', owner: 'user', conversation: 4 as never })
  expect((await list(tx)).map((item) => item.kind)).toEqual(['notice', 'failure'])
  expect(await noteFor(tx, ULTIMATE, 0)).toBeUndefined()
  await mark(tx, 1)
  await notice(tx, 'Missing KEY')
  expect((await list(tx)).filter((item) => item.done === undefined)).toHaveLength(2)
})

it('updates an open to-do in place, refusing unknown ids, bad text and done ones', async () => {
  const { tx } = fakeTx()
  const added = await add(tx, 'Log in at the old address', 'ultimate')
  const updated = await update(tx, added.id, '  Log in at the new address  ')
  expect(updated).toMatchObject({
    id: added.id,
    text: 'Log in at the new address',
    owner: added.owner,
    at: added.at,
  })
  expect(await list(tx)).toEqual([updated])
  await expect(update(tx, 999, 'Nope')).rejects.toThrow('No to-do 999')
  await expect(update(tx, added.id, ' ')).rejects.toThrow('nonempty')
  await expect(update(tx, added.id, 'x'.repeat(301))).rejects.toThrow('at most 300')
  await mark(tx, added.id)
  await expect(update(tx, added.id, 'Too late')).rejects.toThrow('already done')
})

const noted = async (tx: Tx) => (await noteFor(tx, ULTIMATE, 0))?.entries[0].model[0].content

it('tells @ultimate the whole list once, then only what changed', async () => {
  const { tx } = fakeTx()
  expect(await noted(tx)).toBeUndefined()
  await add(tx, 'Mine', 'ultimate')
  await add(tx, 'Theirs', 'user')
  await add(tx, 'Untouched', 'ultimate')
  expect(await noted(tx)).toBe(
    "Open to-dos (todo tool: done when finished):\nYours:\n- 1: Mine\n- 3: Untouched\nThe user's:\n- 2: Theirs",
  )
  expect(await noted(tx)).toBeUndefined()
  await update(tx, 1, 'Mine, now cheaper')
  await mark(tx, 2)
  await add(tx, 'New', 'user')
  expect(await noted(tx)).toBe(
    'To-do changes only, the rest is as you last heard it (3 open; todo list shows all):\n- Added 4 (user): New\n- Changed 1 (ultimate): Mine, now cheaper\n- Closed 2 (user): Theirs',
  )
  expect(await noted(tx)).toBeUndefined()
  for (const id of [1, 3, 4]) await mark(tx, id)
  expect(await noted(tx)).toBe('No to-dos are open.')
  expect(await noted(tx)).toBeUndefined()
})

it.each([
  ['never written', {}],
  ['written before it held what was sent', { key: 'Yours:\n- 1: Mine' }],
])('sends the whole list once over a last-sent record %s', async (_, seen) => {
  const { tx, docs, heads } = fakeTx()
  docs.set(`todos.seen:${ULTIMATE}`, seen)
  expect(await noted(tx)).toBeUndefined()
  heads.push({ id: 80 })
  expect(await noted(tx)).toBeUndefined()
  await add(tx, 'Mine', 'ultimate')
  expect(await noted(tx)).toBe('Open to-dos (todo tool: done when finished):\nYours:\n- 1: Mine')
  expect(await noted(tx)).toBeUndefined()
  await add(tx, 'Next', 'ultimate')
  expect(await noted(tx)).toMatch(/changes only.*\n- Added 2 \(ultimate\): Next$/)
})

it('repeats the whole list once when a compaction is placed with the input', async () => {
  const { tx, docs, heads, placed } = fakeTx()
  await add(tx, 'Mine', 'ultimate')
  await noted(tx)
  docs.set(`pi.inbox:${ULTIMATE}`, {
    items: [{ id: 70, mode: 'write', entry: { kind: 'pi.compaction', head: 40 } }],
  })
  expect(await noted(tx)).toContain('Open to-dos')
  docs.set(`pi.inbox:${ULTIMATE}`, { items: [] })
  heads.push({ id: 80 })
  placed.set(70, { entry: 80 })
  expect(await noted(tx)).toBeUndefined()
  await add(tx, 'Next', 'ultimate')
  expect(await noted(tx)).toContain('changes only')
})

it('remembers what it sent across a restart, and sends the whole list after a compaction', async () => {
  const home = await temp('ultimate-inbox-')
  const open = async () =>
    (await prepareHarness({ ultimateRoot: home, userHome: home, home, faux: fauxProvider() })).open(
      false,
    )
  let opened = await open()
  try {
    const { id } = await opened.harness.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    )
    const note = () =>
      opened.harness.commit(
        async (tx) => (await noteFor(tx, id, 0))?.entries[0].model[0].content,
        context,
      )
    const addOne = (text: string) =>
      opened.harness.commit((tx) => add(tx, text, 'ultimate'), context)
    await addOne('First')
    expect(await note()).toContain('Open to-dos')
    await opened.close()
    opened = await open()
    expect(await note()).toBeUndefined()
    await addOne('Second')
    expect(await note()).toMatch(/changes only.*\n- Added 2 \(ultimate\): Second$/)
    for (let compaction = 0; compaction < 2; compaction++) {
      await opened.harness.commit(async (tx) => {
        const kept = await tx.appendEntry(id, { kind: 'pi.user' })
        await tx.appendEntry(id, { kind: 'pi.compaction', head: kept.id })
      }, context)
      expect(await note()).toBe(
        'Open to-dos (todo tool: done when finished):\nYours:\n- 1: First\n- 2: Second',
      )
      expect(await note()).toBeUndefined()
    }
  } finally {
    await opened.close()
    await removeTemp(home)
  }
})

it("keeps the todo tool to @ultimate and the note to @ultimate's inputs", async () => {
  const { tx } = fakeTx()
  const extension = await inboxExtension(
    createTestExtensionHost({
      ...settings({}),
      doc: () => undefined,
      implement: () => {},
      onOpen: () => {},
      react: () => {},
    }),
  )
  const tool = extension.tools!.find((candidate) => candidate.name === 'todo')!
  expect(tool.description).toContain('at most 300 characters')
  const run = (conversationId: number, args: object) =>
    tool.execute(
      args as never,
      { conversationId, commit: (fn: (tx: Tx) => unknown) => fn(tx) } as never,
      undefined as never,
    )
  await expect(run(9, { action: 'list' })).rejects.toThrow('Only @ultimate')
  expect(await run(ULTIMATE, { action: 'add', text: 'Ship it', owner: 'user' })).toEqual({
    output: [{ type: 'text', text: 'Added 1 for user: Ship it' }],
  })
  expect(await run(ULTIMATE, { action: 'update', id: 1, text: 'Ship it today' })).toEqual({
    output: [{ type: 'text', text: 'Updated 1: Ship it today' }],
  })
  expect(await run(ULTIMATE, { action: 'list' })).toEqual({
    output: [{ type: 'text', text: "The user's:\n- 1: Ship it today" }],
  })
  const hooks = extension.hooks![0].handlers as GenerationHooks
  const before = (conversationId: ConversationId) =>
    hooks.beforeInput(
      {} as never,
      { tx, conversationId, agent: () => Promise.reject(new Error('Unused')) },
      context,
    )
  expect(await before(9 as ConversationId)).toBeUndefined()
  expect(await before(ULTIMATE)).toBeDefined()
})

it('keeps a reported failed run until its conversation is concluded, also through its owner', async () => {
  const handlers = new Map<unknown, (tx: Tx, event: { data: unknown }) => Promise<void>>()
  let opener!: () => Promise<void>
  const { tx, owners } = fakeTx()
  const concluded = new Set<number>()
  await inboxExtension(
    createTestExtensionHost({
      ...settings({}),
      need: () => ({ concludedIn: async () => concluded }),
      harness: () => ({
        snapshot: () => tx.doc(Inbox, 1 as ConversationId),
        commit: (change: (tx: Tx) => unknown) => change(tx),
      }),
      onOpen: (callback: () => Promise<void>) => (opener = callback),
      react: (_name: string, events: readonly unknown[], handler: never) => {
        for (const event of events) handlers.set(event, handler)
      },
    }),
  )
  const fail = (conversation: number) =>
    handlers.get(RunFailed)!(tx, {
      data: { conversation, text: `#${conversation} failed: no model`, owner: 'user' },
    })
  const open = async () =>
    (await list(tx)).filter((item) => item.done === undefined).map((item) => item.conversation)
  owners.set(41, 4)
  await fail(4)
  await fail(41)
  await fail(6)
  expect((await list(tx))[0]).toMatchObject({
    id: 1,
    kind: 'failure',
    owner: 'user',
    conversation: 4,
    text: '#4 failed: no model',
  })
  expect(await open()).toEqual([4, 41, 6])
  concluded.add(4)
  await handlers.get(Concluded)!(tx, { data: { conversations: [4, 41], by: 'user' } })
  expect(await open()).toEqual([6])
  // One left from before this rule closes when the host opens.
  concluded.add(6)
  await opener()
  expect(await open()).toEqual([])
})

it('takes the to-do limit from inbox.todoChars and keeps notices whole', async () => {
  const { tx } = fakeTx()
  const extension = await inboxExtension(
    createTestExtensionHost({
      ...settings({ inbox: { todoChars: 500 } }),
      onOpen: () => {},
      react: () => {},
    }),
  )
  const tool = extension.tools!.find((candidate) => candidate.name === 'todo')!
  const run = (text: string) =>
    tool.execute(
      { action: 'add', text, owner: 'user' } as never,
      { conversationId: ULTIMATE, commit: (fn: (tx: Tx) => unknown) => fn(tx) } as never,
      undefined as never,
    )
  await run('x'.repeat(400))
  // A schema maxLength refused a long to-do before this message could name the setting.
  const long = { action: 'add', text: 'x'.repeat(501), owner: 'user' }
  validateToolArguments(tool, { type: 'toolCall', id: 'call', name: 'todo', arguments: long })
  await expect(run(long.text)).rejects.toThrow('at most 500 characters; inbox.todoChars')
  // A 330-character Tailscale notice was stored cut at 300, mid-sentence.
  const shown = `${'n'.repeat(320)} shows only once`
  await notice(tx, shown)
  expect((await list(tx)).map((item) => item.text.length)).toEqual([400, shown.length])
})
