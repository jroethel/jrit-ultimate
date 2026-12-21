import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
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

it("keeps upstream's names on a family and renames a family without losing its old name", async () => {
  // The user, 2026-12-19: "for aliases - do not let me edit or delete ones required by upstream. very important."
  // And 2026-12-20: "I want my families to all be renameable by me ... a flash family with a fast alias."
  const home = await temp('ultimate-alias-family-')
  await mkdir(join(home, '.ultimate'))
  await mkdir(join(home, 'project'))
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({
      modelFamilies: {
        families: {
          quick: { order: [{ model: 'faux/old' }, { model: 'faux/new' }], aliases: ['tiny'] },
        },
      },
    }),
  )
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: join(home, 'project'),
    userHome: home,
    home: join(home, 'state'),
    faux: fauxProvider({ models: [{ id: 'old' }, { id: 'new' }] }),
  })
  const action = (name: string, args: unknown) =>
    post(server, `/api/extensions/models/actions/${name}`, { args })
  const view = async () =>
    (await action('families', null)).data.result as {
      families: {
        name: string
        model?: string
        alias?: string
        aliases?: string[]
        order?: unknown
      }[]
    }
  try {
    expect((await view()).families.find((family) => family.name === 'tiny')).toMatchObject({
      alias: 'quick',
      model: 'faux/old',
    })
    const renamed = await action('renameFamily', { from: 'quick', to: 'flash' })
    expect(renamed.status).toBe(200)
    const after = await view()
    expect(after.families.find((family) => family.name === 'flash')).toMatchObject({
      aliases: ['tiny', 'quick'],
      order: [{ model: 'faux/old' }, { model: 'faux/new' }],
    })
    expect(after.families.find((family) => family.name === 'quick')?.alias).toBe('flash')
    const dropped = await action('saveFamilies', {
      families: { flash: { order: [{ model: 'faux/old' }], aliases: ['quick'] } },
      assign: {},
      unpin: [],
    })
    expect(JSON.stringify(dropped.data)).toContain('flash carries tiny')
    expect(
      JSON.stringify((await action('renameFamily', { from: 'tiny', to: 'x' })).data),
    ).toContain('rename flash')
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

    await action('moveFamily', { name: 'lab', from: 'project', to: 'user' })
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

    await action('moveFamily', { name: 'lab', from: 'user', to: 'project' })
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

it("moves a whole family into the repo's settings and back, and refuses a name the target has", async () => {
  const home = await temp('ultimate-move-family-repo-')
  const project = join(home, 'project')
  await mkdir(join(home, '.ultimate'))
  await mkdir(join(project, '.git'), { recursive: true })
  await mkdir(join(project, '.ultimate'))
  await writeFile(
    join(home, '.ultimate/trust.json'),
    JSON.stringify({ [await realpath(project)]: true }),
  )
  const lab = {
    order: [{ model: 'faux/new', thinking: 'high' }, { model: 'faux/old' }],
    color: 'rose',
    aliases: ['lab-old'],
  }
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ modelFamilies: { families: { lab } } }),
  )
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: project,
    userHome: home,
    home: join(home, 'state'),
    faux: fauxProvider({ models: [{ id: 'old' }, { id: 'new' }] }),
  })
  const action = (name: string, args: unknown) =>
    post(server, `/api/extensions/models/actions/${name}`, { args })
  const families = async (path: string) =>
    (JSON.parse(await readFile(path, 'utf8')) as { modelFamilies?: { families: object } })
      .modelFamilies?.families
  const user = join(home, '.ultimate/settings.json')
  const repo = join(project, '.ultimate/settings.json')
  try {
    expect((await action('families', null)).data.result.repo).toBe(true)
    expect((await action('moveFamily', { name: 'lab', from: 'user', to: 'team' })).status).toBe(200)
    expect(await families(repo)).toEqual({ lab })
    expect(await families(user)).toBeUndefined()

    await writeFile(
      user,
      JSON.stringify({ modelFamilies: { families: { lab: { color: 'sky' } } } }),
    )
    const clash = await action('moveFamily', { name: 'lab', from: 'team', to: 'user' })
    expect(clash.data.error).toContain('Your user settings sets lab already: remove it there first')
    expect(await families(repo)).toEqual({ lab })

    await writeFile(user, '{}')
    expect((await action('moveFamily', { name: 'lab', from: 'team', to: 'user' })).status).toBe(200)
    expect(await families(user)).toEqual({ lab })
    expect(await families(repo)).toBeUndefined()
  } finally {
    await server.close()
    await removeTemp(home)
  }
})

it('sets one family order only from the order read, moving standing agents and starting no recent save', async () => {
  // 2026-12-21: the optimizer applies a proposed order; a script writing settings.json beside the host could lose
  // other settings, and a first project save became the `recent` start of every other project.
  const home = await temp('ultimate-set-order-')
  await mkdir(join(home, '.ultimate'))
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({
      remotes: { kept: true },
      modelFamilies: {
        families: { default: { order: [{ model: 'faux/old' }], color: 'sky' } },
      },
    }),
  )
  const faux = fauxProvider({ models: [{ id: 'old' }, { id: 'new' }] })
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: home,
    userHome: home,
    home: join(home, 'state'),
    faux,
  })
  const action = (args: unknown) =>
    post(server, '/api/extensions/models/actions/setFamilyOrder', { args })
  const old = [{ model: 'faux/old' }]
  const next = [{ model: 'faux/new' }, { model: 'faux/old' }]
  try {
    const standing = (await post(server, '/api/conversations', {})).data.id as ConversationId
    await server.harness.commit(async (tx) => {
      await configure(tx, standing, {
        model: { provider: 'faux', modelId: 'old' },
      })
      ;(await tx.doc(Family, standing)).name = 'default'
    }, context)
    await until(() => server.api.conversations().some((each) => each.id === standing))

    const stale = await action({
      family: 'default',
      order: next,
      layer: 'user',
      expect: next,
    })
    expect(JSON.stringify(stale.data)).toContain('not the expected one')

    const applied = await action({
      family: 'default',
      order: next,
      layer: 'user',
      expect: old,
    })
    expect(applied.data.result).toEqual({ order: next })
    const settings = JSON.parse(await readFile(join(home, '.ultimate/settings.json'), 'utf8'))
    expect(settings.remotes).toEqual({ kept: true })
    expect(settings.modelFamilies.families.default).toEqual({
      order: next,
      color: 'sky',
    })
    const agent = await (await server.harness.conversation(standing, context))!.agent(context)
    expect(agent.model).toMatchObject({ provider: 'faux', modelId: 'new' })

    expect(
      (
        await action({
          family: 'tiny',
          order: old,
          layer: 'project',
          expect: [],
        })
      ).status,
    ).not.toBe(200)
    const tiny = (
      await post(server, '/api/extensions/models/actions/families', {
        args: null,
      })
    ).data.result.families.find((family: { name: string }) => family.name === 'tiny')
    expect(
      (
        await action({
          family: 'tiny',
          order: old,
          layer: 'project',
          expect: tiny.order,
        })
      ).status,
    ).toBe(200)
    const stored = JSON.parse(await readFile(join(home, '.ultimate/model-families.json'), 'utf8'))
    expect(stored.recent).toBeUndefined()
    expect(Object.values(stored.projects)).toEqual([{ families: { tiny: { order: old } } }])
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
