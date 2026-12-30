import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { JsonObject } from '@earendil-works/pi-durable'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { CompactionTask, configure, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { hookDefaults, hookSetting } from '../../../lib/hook-settings.ts'
import { context } from '../../../server/harness.ts'
import { EventFeed } from '../../../server/events.ts'
import { fauxServer, post, temp, trimmedSourceCopy, until } from '../../../test/helpers.ts'
import { Standing } from '../../subagents/api.ts'
import { hookList } from '../list.ts'
import type { HooksView } from '../refs.ts'

let ultimateRoot: string
beforeAll(async () => {
  ultimateRoot = await trimmedSourceCopy(await temp(), ['hooks', 'recall', 'keep-warm', 'done'])
})
const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const textOf = (content: unknown) =>
  typeof content === 'string'
    ? content
    : (content as { text?: string }[]).map((part) => part.text ?? '').join('')

async function fixture() {
  const home = await temp('ultimate-hooks-')
  const project = join(home, 'project')
  await mkdir(join(project, '.ultimate'), { recursive: true })
  const server = await fauxServer({ ultimateRoot, home, userHome: home, projectRoot: project })
  servers.push(server)
  const compactions: string[] = []
  const answer: FauxResponseFactory = async ({ messages: [system, first] }) => {
    server.host.faux!.appendResponses([answer])
    if (textOf(system.content).startsWith('You condense')) compactions.push(textOf(first.content))
    return fauxAssistantMessage('ok')
  }
  server.host.faux!.setResponses([answer])
  const { model } = await server.root.agent(context)
  const conversation = async () => {
    const created = await server.harness.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    )
    await server.harness.commit((tx) => configure(tx, created.id, { model }), context)
    return created
  }
  const ultimate = await conversation()
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ultimate.id
  }, context)
  const instructionsOf = async (
    id: ConversationId,
    reason: 'manual' | 'threshold',
    instructions?: string,
  ) => {
    const task = await server.harness.commit(async (tx) => {
      for (let n = 0; n < 8; n++)
        await tx.appendEntry(id, {
          kind: 'pi.user',
          model: [{ role: 'user', content: `Part ${n} ${'word '.repeat(4000)}`, timestamp: n }],
        })
      return tx.createTask(
        CompactionTask,
        { reason, ...(instructions ? { instructions } : {}) },
        { ownership: { kind: 'conversation' }, conversationId: id, background: true },
      )
    }, context)
    await server.harness.waitForTask(task, context)
    return compactions.at(-1)!.split('\n\nConversation (source text')[0]
  }
  const call = async (name: string, args: unknown = null) => {
    const { data } = await post(server, `/api/extensions/hooks/actions/${name}`, {
      args,
      source: 'person',
    })
    return data as { result: unknown; error?: string }
  }
  const control = async (id: string) =>
    ((await call('view')).result as HooksView).controls.find((item) => item.id === id)!
  const stored = async (folder: string) =>
    JSON.parse(await readFile(join(folder, '.ultimate/settings.json'), 'utf8')).hooks
  return { home, project, server, ultimate, conversation, instructionsOf, call, control, stored }
}

it('adds the checklist to every compaction of @ultimate, beside what the agent asked, and to no other', async () => {
  const f = await fixture()
  const manual = await f.instructionsOf(f.ultimate.id, 'manual', 'Keep the trial.')
  expect(manual).toContain("This is @ultimate, the project's ongoing conversation.")
  expect(manual).toContain('Also: Keep the trial.')
  expect(manual).toContain(hookDefaults.checklist.text)
  expect((await f.control('checklist')).lastUsed).toEqual(expect.any(Number))
  expect(await f.instructionsOf((await f.conversation()).id, 'manual')).not.toContain('check that')

  await f.call('set', { id: 'checklist', value: { text: 'Name every heron.' } })
  const edited = await f.instructionsOf(f.ultimate.id, 'threshold')
  expect(edited).toContain('Name every heron.')
  expect(edited).not.toContain(hookDefaults.checklist.text)

  await f.call('set', { id: 'checklist', value: { on: false } })
  expect(await f.instructionsOf(f.ultimate.id, 'threshold')).not.toContain('heron')
  await f.call('set', { id: 'checklist', value: { on: true, text: null } })
  expect(await f.instructionsOf(f.ultimate.id, 'threshold')).toContain(hookDefaults.checklist.text)
})

it('wakes @ultimate with the edited note', async () => {
  const f = await fixture()
  await f.call('set', { id: 'wakeNote', value: { text: 'Say hello to the heron.' } })
  await f.instructionsOf(f.ultimate.id, 'manual')
  const woken = async () =>
    (await f.ultimate.context(context)).entries.find((entry) => entry.kind === 'lineage.woken')
  await until(async () => (await woken()) !== undefined)
  expect(textOf((await woken())!.model![0].content)).toBe('Say hello to the heron.')
})

it('refuses an empty text and says who changed a switch', async () => {
  const f = await fixture()
  const { error } = await f.call('set', { id: 'checklist', value: { text: '  ' } })
  expect(error).toContain('hooks.checklist.text must be text of 1 to 8000 characters')
  expect((await f.control('checklist')).value).toEqual(hookDefaults.checklist)
  await f.call('set', { id: 'keepWarm', value: { on: false } })
  const feed = await f.server.harness.snapshot(EventFeed, ROOT_CONVERSATION_ID, context)
  const changes = feed!.events.filter(({ name }) => name === 'ui.changed')
  expect(changes.map(({ data }) => data)).toEqual([
    expect.objectContaining({ key: 'hooks.keepWarm.on', value: false, source: 'person' }),
  ])
})

it('keeps the text written by hand when a write repairs a broken field beside it', async () => {
  const f = await fixture()
  await writeFile(
    join(f.home, '.ultimate/settings.json'),
    JSON.stringify({ hooks: { checklist: { on: 'no', text: 'Written by hand.' } } }),
  )
  await f.call('set', { id: 'checklist', value: { on: true } })
  expect(await f.stored(f.home)).toEqual({ checklist: { on: true, text: 'Written by hand.' } })

  const tooLong = { checklist: { text: 'heron '.repeat(2000) } }
  await writeFile(join(f.home, '.ultimate/settings.json'), JSON.stringify({ hooks: tooLong }))
  const { error } = await f.call('set', { id: 'checklist', value: { on: false } })
  expect(error).toContain('the file is unchanged')
  expect(await f.stored(f.home)).toEqual(tooLong)
})

it('keeps a choice for this project over the one for every project, and drops it again', async () => {
  const f = await fixture()
  await f.call('set', { id: 'checklist', value: { text: 'Everywhere.' } })
  await f.call('scope', { id: 'checklist', scope: 'project' })
  await f.call('set', { id: 'checklist', value: { on: false } })
  expect(await f.stored(f.project)).toEqual({ checklist: { on: false, text: 'Everywhere.' } })
  expect(await f.stored(f.home)).toEqual({ checklist: { text: 'Everywhere.' } })
  expect(await f.control('checklist')).toMatchObject({ from: 'project', value: { on: false } })
  await f.call('scope', { id: 'checklist', scope: 'user' })
  expect(await f.control('checklist')).toMatchObject({ from: 'user', value: { on: true } })
  expect(await f.stored(f.project)).toBeUndefined()
})

it('applies the nudge to its automation and leaves a later change in the Automations tab alone', async () => {
  const f = await fixture()
  await f.call('set', { id: 'compactionNudge', value: { percent: 55 } })
  const nudge = async () => {
    const { data } = await post(f.server, '/api/extensions/automations/actions/list', {})
    return (data.result as JsonObject[]).find(({ id }) => id === 'compaction-nudge')
  }
  const watched = { of: '@ultimate', above: 55 }
  expect(await nudge()).toMatchObject({ enabled: true, condition: watched })
  await post(f.server, '/api/extensions/automations/actions/pause', {
    args: { id: 'compaction-nudge' },
  })
  expect(await f.control('compactionNudge')).toMatchObject({
    value: { on: false, percent: 55 },
    changedInAutomations: true,
  })
  await f.call('set', { id: 'compactionNudge', value: { on: true } })
  expect(await nudge()).toMatchObject({ enabled: true, condition: watched })
})

it('stands in for a setting it cannot use, and leaves off what sends messages or spends the plan', async () => {
  const userHome = await temp()
  const host = { userHome, projectRoot: userHome }
  await mkdir(join(userHome, '.ultimate'))
  const settings = (text: string) => writeFile(join(userHome, '.ultimate/settings.json'), text)
  await settings('{"hooks": {"checklist": {"text": ""}, "keepWarm": {"on": "no"}}}')
  const checklist = await hookSetting(host, 'checklist')
  expect(checklist.value).toEqual(hookDefaults.checklist)
  expect(checklist.problem).toContain('hooks.checklist.text must be text')
  expect(await hookSetting(host, 'keepWarm')).toMatchObject({ value: { on: false } })
  await settings('{ not json')
  expect((await hookSetting(host, 'checklist')).value).toEqual(hookDefaults.checklist)
  expect(await hookSetting(host, 'memoryLookup')).toMatchObject({ value: { on: false } })
})

it('lists code no description accounts for, and a description it cannot read, without failing', async () => {
  const root = await temp()
  const extension = async (name: string, files: Record<string, string>) => {
    const path = join(root, name)
    await mkdir(path)
    for (const [file, text] of Object.entries(files)) await writeFile(join(path, file), text)
    return { name, path, enabled: true }
  }
  const hook = 'hook(GenerationTask, {})\n'
  const row = {
    name: 'A',
    does: 'b',
    when: 'c',
    who: 'd',
    group: 'notes',
    code: { 'server.ts': 1 },
  }
  const extensions = [
    await extension('told', { 'server.ts': hook, 'hooks.json': JSON.stringify([row]) }),
    await extension('grown', { 'server.ts': hook + hook, 'hooks.json': JSON.stringify([row]) }),
    await extension('silent', { 'server.ts': hook }),
    await extension('broken', { 'server.ts': hook, 'hooks.json': '[{"name": "A"}]' }),
  ]
  const list = await hookList({ ultimateRoot: root, extensions: () => extensions as never })
  expect(list.undescribed.map(({ extension: name, places }) => [name, places])).toEqual([
    ['grown', 1],
    ['silent', 1],
    ['broken', 1],
  ])
  expect(list.unreadable).toEqual([expect.stringContaining('needs name, does, when, who')])
})
