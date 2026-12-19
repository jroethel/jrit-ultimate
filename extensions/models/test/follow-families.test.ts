import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import type { ConversationId } from '@earendil-works/pi-durable'
import { configure } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { Family } from '../api.ts'
import { context } from '../../../server/harness.ts'
import { fauxServer, post, removeTemp, temp, until } from '../../../test/helpers.ts'

it('moves standing conversations following an edited family, not branches or pinned ones', async () => {
  // 2026-12-10: the user changed the default family in Settings and @ultimate kept running the old model.
  const home = await temp('ultimate-follow-families-')
  const faux = fauxProvider({
    models: [
      { id: 'old', reasoning: true },
      { id: 'new', reasoning: true },
      { id: 'other', reasoning: true },
    ],
  })
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: home,
    userHome: home,
    home: join(home, 'state'),
    faux,
  })
  const provider = faux.getModel().provider
  const runs = (modelId: string) => ({
    model: { provider, modelId },
    thinkingLevel: 'high',
  })
  const action = (name: string, args: unknown) =>
    post(server, `/api/extensions/models/actions/${name}`, { args })
  const families = async () =>
    (await action('families', null)).data.result as {
      families: {
        name: string
        model?: string
        thinking?: string
        color: string
      }[]
    }
  const save = async (model: string) => {
    const view = await families()
    const edited = Object.fromEntries(
      view.families.map(({ name, model: current, thinking, color }) => [
        name,
        name === 'default'
          ? { model, thinking: 'high', color }
          : { model: current, thinking, color },
      ]),
    )
    expect(
      (
        await action('saveFamilies', {
          families: edited,
          assign: {},
          unpin: [],
        })
      ).status,
    ).toBe(200)
  }
  const set = async (id: ConversationId, modelId: string, family: string | null) =>
    server.harness.commit(async (tx) => {
      await configure(tx, id, runs(modelId) as Parameters<typeof configure>[2])
      ;(await tx.doc(Family, id)).name = family
    }, context)
  const agent = async (id: ConversationId) =>
    await (await server.harness.conversation(id, context))!.agent(context)
  try {
    await save(`${provider}/old`)
    const create = async () =>
      (await post(server, '/api/conversations', {})).data.id as ConversationId
    const following = await create()
    const pinned = await create()
    const legacy = await create()
    await set(following, 'old', 'default')
    await set(pinned, 'other', null)
    await set(legacy, 'old', null)
    const at = await server.harness.commit(
      (tx) =>
        tx.appendEntry(following, {
          kind: 'pi.user',
          model: [{ role: 'user', content: 'Start', timestamp: 1 }],
        }),
      context,
    )
    const source = (await server.harness.conversation(following, context))!
    const branch = await source.fork(at.id, { ownership: { kind: 'ownerless' } }, context)
    await set(branch.id, 'old', 'default')
    await until(() =>
      [following, pinned, legacy, branch.id].every((id) =>
        server.api.conversations().some((each) => each.id === id),
      ),
    )

    await save(`${provider}/new`)

    expect(await agent(following)).toMatchObject(runs('new'))
    expect(await agent(legacy)).toMatchObject(runs('new'))
    expect(await server.harness.snapshot(Family, following, context)).toEqual({
      name: 'default',
    })
    expect(await agent(pinned)).toMatchObject(runs('other'))
    expect(await agent(branch.id)).toMatchObject(runs('old'))
  } finally {
    await server.close()
    await removeTemp(home)
  }
})

it('says where a family from the settings file is removed, instead of keeping it silently', async () => {
  // 2026-12-13: Remove on a family from ~/.ultimate/settings.json closed the editor and the family stayed.
  const home = await temp('ultimate-remove-family-')
  await mkdir(join(home, '.ultimate'))
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ modelFamilies: { families: { mine: { model: 'faux/old' } } } }),
  )
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: home,
    userHome: home,
    home: join(home, 'state'),
    faux: fauxProvider({ models: [{ id: 'old' }] }),
  })
  try {
    const removed = await post(server, '/api/extensions/models/actions/saveFamilies', {
      args: { families: {}, assign: {}, unpin: [] },
    })
    expect(removed.status).not.toBe(200)
    expect(JSON.stringify(removed.data)).toContain(
      '.ultimate/settings.json (modelFamilies.families)',
    )
  } finally {
    await server.close()
    await removeTemp(home)
  }
})

it("refuses to edit, move or remove an alias upstream's agents and features need", async () => {
  // The user, 2026-12-19: "for aliases - do not let me edit or delete ones required by upstream. very important."
  const home = await temp('ultimate-alias-family-')
  await mkdir(join(home, '.ultimate'))
  const families = {
    'faux.old': { model: 'faux/old' },
    tiny: { alias: 'faux.old' },
  }
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ modelFamilies: { families } }),
  )
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: home,
    userHome: home,
    home: join(home, 'state'),
    faux: fauxProvider({ models: [{ id: 'old' }, { id: 'new' }] }),
  })
  const action = (name: string, args: unknown) =>
    post(server, `/api/extensions/models/actions/${name}`, { args })
  try {
    const view = (await action('families', null)).data.result as {
      families: { name: string; model?: string; thinking?: string; color: string; fast?: boolean }[]
    }
    const specs = Object.fromEntries(
      view.families.map(({ name, model, thinking, color, fast }) => [
        name,
        { model, thinking, color, fast },
      ]),
    )
    const save = (next: Record<string, unknown>) =>
      action('saveFamilies', { families: next, assign: {}, unpin: [] })
    expect((await save(specs)).status).toBe(200)
    const edited = await save({ ...specs, tiny: { ...specs.tiny, model: 'faux/new' } })
    expect(JSON.stringify(edited.data)).toContain('tiny is an alias of faux.old')
    const { tiny: _removed, ...withoutTiny } = specs
    expect(JSON.stringify((await save(withoutTiny)).data)).toContain("can't be removed")
    const { 'faux.old': _target, ...withoutTarget } = specs
    expect(JSON.stringify((await save(withoutTarget)).data)).toContain('the tiny alias runs on')
    const otherProvider = await save({
      ...specs,
      'faux.old': { ...specs['faux.old'], model: 'acme/big' },
    })
    expect(JSON.stringify(otherProvider.data)).toContain('so its model is a faux model')
    const moved = await action('moveFamily', { name: 'tiny', to: 'project' })
    expect(JSON.stringify(moved.data)).toContain('it stays where it is')
    const settings = JSON.parse(await readFile(join(home, '.ultimate/settings.json'), 'utf8'))
    expect(settings.modelFamilies.families).toEqual(families)
  } finally {
    await server.close()
    await removeTemp(home)
  }
})

it("moves a family between this project's save and the user's settings, and groups it by its model's layer", async () => {
  const home = await temp('ultimate-move-family-')
  const project = join(home, 'project')
  await mkdir(join(home, '.ultimate'))
  await mkdir(project)
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ modelFamilies: { families: { lab: { model: 'faux/old' } } } }),
  )
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: project,
    userHome: home,
    home: join(home, 'state'),
    faux: fauxProvider({ models: [{ id: 'old' }, { id: 'new' }] }),
  })
  const action = async (name: string, args: unknown) => {
    const response = await post(server, `/api/extensions/models/actions/${name}`, { args })
    expect({ status: response.status, data: response.data }).toMatchObject({ status: 200 })
    return response.data.result
  }
  const lab = async () =>
    (
      (await action('families', null)) as {
        families: {
          name: string
          setIn: string[]
          modelIn?: string
          color: string
          model?: string
        }[]
      }
    ).families.find((family) => family.name === 'lab')!
  const settings = async () =>
    JSON.parse(await readFile(join(home, '.ultimate/settings.json'), 'utf8')) as {
      modelFamilies?: { families: Record<string, unknown> }
    }
  try {
    const view = (await action('families', null)) as {
      families: { name: string; model?: string; thinking?: string; color: string }[]
    }
    await action('saveFamilies', {
      families: Object.fromEntries(
        view.families.map(({ name, model, thinking, color }) => [
          name,
          { model, thinking, color: name === 'lab' ? 'rose' : color },
        ]),
      ),
      assign: {},
      unpin: [],
    })
    expect(await lab()).toMatchObject({
      setIn: ['user', 'project'],
      modelIn: 'user',
      color: 'rose',
    })

    await action('moveFamily', { name: 'lab', to: 'user' })
    expect(await lab()).toMatchObject({
      setIn: ['user'],
      modelIn: 'user',
      color: 'rose',
      model: 'faux/old',
    })
    expect((await settings()).modelFamilies?.families.lab).toEqual({
      model: 'faux/old',
      color: 'rose',
    })

    await action('moveFamily', { name: 'lab', to: 'project' })
    expect(await lab()).toMatchObject({
      setIn: ['project'],
      modelIn: 'project',
      color: 'rose',
      model: 'faux/old',
    })
    expect((await settings()).modelFamilies).toBeUndefined()
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
