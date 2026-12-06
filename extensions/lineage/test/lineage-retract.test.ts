import type { Message } from '@earendil-works/pi-ai'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Submission } from '@earendil-works/pi-durable'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { fauxServer, post, sourceCopy, temp, until } from '../../../test/helpers.ts'

let ultimateRoot: string
beforeAll(async () => {
  ultimateRoot = await sourceCopy(await temp())
})
const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
afterAll(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

const textOf = (content: unknown) =>
  typeof content === 'string'
    ? content
    : ((content ?? []) as { type: string; text?: string }[])
        .flatMap((part) => (part.type === 'text' ? [part.text!] : []))
        .join('')

/** A faux server that echoes the last user text; `HOLD` answers only once released or aborted. */
async function fixture() {
  const home = await temp('ultimate-retract-')
  const server = await fauxServer({ ultimateRoot, home, userHome: home })
  servers.push(server)
  const requests: Message[][] = []
  const hold = Promise.withResolvers<void>()
  const route: FauxResponseFactory = async (transcript, options) => {
    server.host.faux!.appendResponses([route])
    const [system] = transcript.messages
    if (system?.role === 'system' && textOf(system.content)) return fauxAssistantMessage('{}')
    requests.push([...transcript.messages])
    const last = transcript.messages.findLast((message) => message.role === 'user')
    if (textOf(last?.content) === 'HOLD')
      await Promise.race([
        hold.promise,
        new Promise((_, fail) =>
          options?.signal?.addEventListener('abort', () => fail(new Error('aborted'))),
        ),
      ])
    return fauxAssistantMessage(`echo ${textOf(last?.content)}`)
  }
  server.host.faux!.setResponses([route])
  const { model } = await server.root.agent(context)
  const conversation = await server.harness.createConversation(
    { ownership: { kind: 'ownerless' }, agent: { model } },
    context,
  )
  const submit = (content: string) => conversation.submit({ type: 'input', content }, context)
  const ask = async (content: string) => (await submit(content)).wait(context)
  const retract = (submission: Submission) =>
    post(server, '/api/extensions/lineage/actions/retract', {
      args: { conversation: conversation.id, submission: submission.id },
    })
  const said = (messages: readonly Message[]) =>
    messages
      .filter((message) => message.role !== 'system')
      .map((message) => textOf(message.content))
      .filter((text) => text !== `You are conversation #${conversation.id}.`)
  const modelContext = async () => said((await conversation.context(context)).messages)
  const holding = () =>
    until(() => requests.some((request) => textOf(request.at(-1)?.content) === 'HOLD'))
  return {
    server,
    conversation,
    submit,
    ask,
    retract,
    said,
    modelContext,
    holding,
    requests,
    release: () => hold.resolve(),
  }
}

it('withdraws a queued message: it never reaches the transcript and its text comes back', async () => {
  const f = await fixture()
  const held = await f.submit('HOLD')
  await f.holding()
  const queued = await f.submit('take this back')
  const { status, data } = await f.retract(queued)
  expect([status, data.error]).toEqual([200, undefined])
  expect(data.result).toEqual({ withdrawn: true, text: 'take this back' })
  f.release()
  await held.wait(context)
  await f.conversation.waitForIdle(context)
  const entries = (await f.conversation.context(context)).entries
  expect(entries.some((entry) => textOf(entry.model?.[0]?.content) === 'take this back')).toBe(
    false,
  )
})

it('stops the run a placed message started and sets both aside', async () => {
  const f = await fixture()
  await f.ask('one')
  const held = await f.submit('HOLD')
  await f.holding()
  const { data } = await f.retract(held)
  expect(data.error).toBeUndefined()
  expect(data.result).toMatchObject({ text: 'HOLD' })
  expect((await held.status(context)).status).toBe('unanswered')
  await f.ask('two')
  const last = f.said(f.requests.at(-1)!)
  expect(last).toEqual(['one', 'echo one', 'two'])
  expect((await f.retract(held)).data.error).toBe(
    'This message is no longer in the context: it was retracted or set aside already.',
  )
  expect(await f.modelContext()).toEqual(['one', 'echo one', 'two', 'echo two'])
})

it('retracts an answered message without tools as if it was never sent', async () => {
  const f = await fixture()
  await f.ask('one')
  const two = await f.submit('two')
  await two.wait(context)
  const before = f.requests.at(-1)!.slice(0, -1)
  const { data } = await f.retract(two)
  expect(data.error).toBeUndefined()
  const rewound = (await f.conversation.context(context)).entries.find(
    (entry) => entry.id === data.result.entry,
  )!
  expect(rewound.model).toBeUndefined()
  expect(rewound.data).toMatchObject({ retracted: (await two.status(context)).entry })
  expect(await f.modelContext()).toEqual(['one', 'echo one'])
  await f.ask('three')
  expect(JSON.stringify(f.requests.at(-1)!.slice(0, -1))).toBe(JSON.stringify(before))
})

it('keeps the other message of the same run and answers it', async () => {
  const f = await fixture()
  const held = await f.submit('HOLD')
  await f.holding()
  const first = await f.submit('first')
  const second = await f.submit('second')
  f.release()
  await held.wait(context)
  await second.wait(context)
  expect((await first.status(context)).status).toBe('done')
  const answered = f.requests.length
  const { data } = await f.retract(first)
  expect(data.error).toBeUndefined()
  const secondEntry = (await second.status(context)).entry
  const rewound = (await f.conversation.context(context)).entries.find(
    (entry) => entry.id === data.result.entry,
  )!
  expect(rewound.data).toMatchObject({ kept: [secondEntry] })
  await f.conversation.waitForIdle(context)
  expect(f.requests.length).toBe(answered + 1)
  const next = f.said(f.requests.at(-1)!)
  expect(next).toContain('second')
  expect(next).not.toContain('first')
  expect(next.at(-1)).toBe('second')
})

it('retracting a kept message after its sibling keeps both out, also when going back to it', async () => {
  const f = await fixture()
  const held = await f.submit('HOLD')
  await f.holding()
  const first = await f.submit('first')
  const second = await f.submit('second')
  f.release()
  await held.wait(context)
  await second.wait(context)
  expect((await f.retract(first)).data.error).toBeUndefined()
  await f.conversation.waitForIdle(context)
  const secondEntry = (await second.status(context)).entry!
  const goBack = await post(f.server, '/api/extensions/lineage/actions/rewindPreview', {
    args: { conversation: f.conversation.id, at: secondEntry },
  })
  expect(goBack.data.result.refused).toBeUndefined()
  expect((await f.retract(second)).data.error).toBeUndefined()
  await f.conversation.waitForIdle(context)
  expect(await f.modelContext()).toEqual(['HOLD', 'echo HOLD'])
  await f.ask('third')
  expect(f.said(f.requests.at(-1)!)).toEqual(['HOLD', 'echo HOLD', 'third'])
})

it('going back to a kept message leaves its retracted sibling out', async () => {
  const f = await fixture()
  const held = await f.submit('HOLD')
  await f.holding()
  const first = await f.submit('first')
  const second = await f.submit('second')
  f.release()
  await held.wait(context)
  await second.wait(context)
  expect((await f.retract(first)).data.error).toBeUndefined()
  await f.conversation.waitForIdle(context)
  const { data } = await post(f.server, '/api/extensions/lineage/actions/rewind', {
    args: { conversation: f.conversation.id, at: (await second.status(context)).entry },
  })
  expect(data.error).toBeUndefined()
  const said = await f.modelContext()
  expect(said.slice(0, 3)).toEqual(['HOLD', 'echo HOLD', 'second'])
  expect(said).not.toContain('first')
})

it('refuses a root', async () => {
  const f = await fixture()
  const root = await f.server.harness.root(context)
  const sent = await root.submit({ type: 'input', content: 'root message' }, context)
  await sent.wait(context)
  const { data } = await post(f.server, '/api/extensions/lineage/actions/retract', {
    args: { conversation: ROOT_CONVERSATION_ID, submission: sent.id },
  })
  expect(data.error).toBe("Roots can't retract: a root's context is its tally.")
})
