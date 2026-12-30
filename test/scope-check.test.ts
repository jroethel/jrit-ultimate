import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { decisionRoot } from '../lib/project-setup.ts'
import { checkProjects, checkRunning, compareSnapshots, oldClone } from '../scripts/scope-check.ts'
import type { Snapshot } from '../scripts/scope-check.ts'
import { temp } from './helpers.ts'

const clone = resolve(import.meta.dirname, '..')
afterEach(() => vi.unstubAllGlobals())

async function home(files: Record<string, unknown> = {}) {
  const path = await temp('ultimate-scope-check-')
  const store = {
    'claude-code': { models: [{ id: 'claude-opus-5-6' }] },
    openrouter: {
      models: [{ id: 'google/gemini-nano-banana-3' }, { id: 'google/gemini-3-pro-image' }],
    },
  }
  for (const [file, value] of Object.entries({ '.pi/agent/models-store.json': store, ...files })) {
    await mkdir(dirname(join(path, file)), { recursive: true })
    await writeFile(join(path, file), typeof value === 'string' ? value : JSON.stringify(value))
  }
  return path
}
const check = async (files?: Record<string, unknown>) =>
  (
    await checkProjects({
      home: await home({
        '.ultimate/trust.json': { [decisionRoot(clone)]: true },
        '.ultimate/settings.json': {
          modelFamilies: { families: { 'fast-zai': { model: 'zai/glm-5.3' } } },
        },
        ...files,
      }),
      clone,
      projects: [clone],
    })
  ).problems

it("finds no problems in the clone's own .ultimate", async () => {
  expect(await check()).toEqual([])
})

it('names an agent whose family does not exist', async () => {
  expect(
    await check({
      '.ultimate/agents/lost.md': '---\nname: lost\ndescription: x\nfamily: nope\n---\nWork.\n',
    }),
  ).toEqual([expect.stringMatching(/^family-missing .*lost names family nope/)])
})

it('names a families layer that fails to parse', async () => {
  expect(
    await check({
      '.ultimate/model-families.json': { recent: { families: { fast: { order: [] } } } },
    }),
  ).toEqual([expect.stringMatching(/^family-error .*fast\.order must list/)])
})

it('names a family model no provider lists', async () => {
  expect(
    await check({
      '.ultimate/settings.json': {
        modelFamilies: { families: { 'fast-zai': { order: [{ model: 'nowhere/none' }] } } },
      },
    }),
  ).toEqual([expect.stringMatching(/^family-model .*fast-zai runs on nowhere\/none/)])
})

it('names an alias two families carry', async () => {
  const family = { model: 'openai-codex/gpt-6.1-sol', aliases: ['shared'] }
  expect(
    await check({
      '.ultimate/settings.json': {
        modelFamilies: { families: { 'fast-zai': family, b: family } },
      },
    }),
  ).toEqual([expect.stringMatching(/^alias .*shared is carried by fast-zai and b/)])
})

it("reads this clone's families as current and an older clone's as old", async () => {
  const current = await readFile(join(clone, 'lib/families.shared.ts'), 'utf8')
  expect(oldClone('host:~/clone', current, ['zai/glm-5.3'])).toEqual([])
  expect(oldClone('host:~/clone', 'model?: string', ['zai/glm-5.3'])).toEqual([
    expect.stringMatching(/^old-clone .*too old to read families with an order/),
    expect.stringMatching(
      /^old-clone .*too old to skip the models off on this host \(zai\/glm-5\.3\)/,
    ),
  ])
})

it('names a family model a running host does not list, but not one switched off', async () => {
  // 2026-12-21: the check read the catalog on disk and said ok while three running hosts did not list Opus 5.6.
  const order = ['opus-5-6', 'fable', 'opus-5-5'].map((id) => ({
    model: `claude-code/${id}`,
  }))
  const path = await home({
    '.ultimate/settings.json': {
      modelsOff: ['claude-code/fable'],
      modelFamilies: {
        families: Object.fromEntries(
          ['lead', 'review', 'fast', 'tiny', 'design', 'visual'].map((name) => [name, { order }]),
        ),
      },
    },
  })
  const project = join(path, 'app')
  await mkdir(project)
  await mkdir(join(path, '.ultimate/projects/app'), { recursive: true })
  await writeFile(
    join(path, '.ultimate/projects/app/ultimate.lock'),
    JSON.stringify({ pid: process.pid, port: 4999, project }),
  )
  const models = [{ provider: 'claude-code', id: 'opus-5-5', available: true }]
  vi.stubGlobal('fetch', async (url: string) =>
    Response.json(url.endsWith('/api/models') ? { models } : { result: [] }),
  )
  expect((await checkRunning(path)).problems).toEqual([
    "host-model     ~/app: doesn't list claude-code/opus-5-6 (review, fast, tiny, design, visual, lead) -> run Refresh model catalog (⌘K) there",
  ])
  expect((await checkRunning(path, [clone])).problems).toEqual([])
})

it('compares two snapshots: changed rows, a host gone down, a stale host', () => {
  const state = (rows: Record<string, string>, stale = false) => ({
    url: 'http://127.0.0.1:1',
    sha: 'abc1234',
    generation: 2,
    stale,
    rows,
  })
  const before: Snapshot = {
    takenAt: '2026-12-21T00:00:00.000Z',
    hosts: {
      '~/a': state({
        'agent scout': 'zai/glm-5.3-flash · low',
        'agent worker': 'zai/glm-5.3 · high',
      }),
      '~/b': state({}),
      '~/c': state({}),
    },
  }
  const after: Snapshot = {
    takenAt: '2026-12-25T00:00:00.000Z',
    hosts: {
      '~/a': state({
        'agent scout': 'openai-codex/gpt-6-luna · low',
        'agent worker': 'zai/glm-5.3 · high',
      }),
      '~/b': { down: 'pid 7 is gone' },
      '~/c': state({}, true),
    },
  }
  expect(compareSnapshots(before, after)).toEqual({
    changed: [
      '~/a (abc1234 gen 2 -> abc1234 gen 2)',
      '  agent scout: zai/glm-5.3-flash · low -> openai-codex/gpt-6-luna · low',
      '~/b (abc1234 gen 2 -> down)',
      '  host down (pid 7 is gone): nothing to read -> start it, then compare again',
      '~/c (abc1234 gen 2 -> abc1234 gen 2)',
      '  stale: runs core older than its clone at abc1234 -> restart it, then compare again',
    ],
    unread: [],
  })
})
