import { existsSync } from 'node:fs'
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { basename, join } from 'node:path'
import type { JsonObject } from '@earendil-works/pi-durable'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apis, createTestExtensionHost, openers, temp } from '../../../test/helpers.ts'
import { git } from '../../../lib/git.ts'
import { machineHostname } from '../../../lib/machine.ts'
import { copyInto, readMeta } from '../files.ts'
import { linkPages, linksIn } from '../links.ts'
import artifacts, { actions } from '../server.ts'
import { globalRoot } from '../scopes.ts'
import type { Scope } from '../refs.ts'
import { cleanUp } from '../trash.ts'

const cleanups: (() => Promise<void>)[] = []
beforeEach(() => void vi.stubEnv('ULTIMATE_INSTANCE_OWNER', undefined))
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
  vi.unstubAllEnvs()
})

async function setup() {
  const dir = await temp('ultimate-links-')
  const project = join(dir, 'my-app')
  const worktree = join(dir, 'worktrees/12')
  const root = join(dir, '.ultimate/artifacts')
  const global = globalRoot(dir)
  await mkdir(project)
  await mkdir(worktree, { recursive: true })
  await writeFile(join(worktree, 'page.html'), 'page')
  const folder = linksIn(project)
  const add = (slug: string, fields: object = { project: 'my-app' }) =>
    copyInto(root, join(worktree, 'page.html'), slug, { title: slug, ...fields })
  const links = async () =>
    existsSync(folder)
      ? (await readdir(folder)).filter((name) => name !== '.gitignore').toSorted()
      : undefined
  const sync = () => linkPages(project, [root, global])
  return { dir, project, worktree, root, global, folder, add, links, sync }
}

function ultimate(dir: string, projectRoot: string, cwd: string) {
  const { onOpen, open, close } = openers()
  const notices: string[] = []
  const extension = artifacts(
    createTestExtensionHost({
      ...apis(),
      onOpen,
      projectRoot,
      userHome: dir,
      notice: (message: string) => void notices.push(message),
      projectSettings: async () => ({}),
      emit: () => {},
    }),
  )
  cleanups.push(close)
  const publish = (slug: string, scope: Scope = 'local', available: Scope[] = [scope]) =>
    extension.tools![0].execute(
      { path: join(cwd, 'page.html'), title: slug, slug, scope, available },
      {
        conversationId: 12,
        env: { cwd, absolutePath: async (path: string) => ({ ok: true, value: path }) },
        commit: async (work: (tx: unknown) => unknown) => work({}),
      } as never,
      undefined as never,
    )
  return { open, notices, publish }
}
const act = (action: 'available' | 'move' | 'refresh' | 'delete' | 'restore', args: JsonObject) =>
  actions[action](args, {
    host: { harness: () => ({ commit: async () => {} }) },
    uiChanged: () => {},
  } as never)

it('links a page a branch publishes in the project root, and follows it through move, delete and restore', async () => {
  const { dir, project, worktree, root, global, folder, add, links } = await setup()
  await add('older')
  const { open, publish, notices } = ultimate(dir, project, worktree)
  await open()
  expect(await links()).toEqual(['older'])

  await publish('plan')
  expect(await readlink(join(folder, 'plan'))).toBe(join(root, 'plan'))
  expect(await readFile(join(folder, 'plan/page.html'), 'utf8')).toBe('page')
  expect(await readFile(join(folder, '.gitignore'), 'utf8')).toBe('*\n')
  expect(existsSync(linksIn(worktree))).toBe(false)

  await act('move', { path: '/plan/', to: 'global' })
  expect(await readlink(join(folder, 'plan'))).toBe(join(global, 'plan'))
  const { id } = (await act('delete', { slug: 'plan', scope: 'global' })) as { id: string }
  expect(await links()).toEqual(['older'])
  await act('restore', { id, scope: 'global' })
  expect(await links()).toEqual(['older', 'plan'])
  expect(notices).toEqual([])
})

it('never links from a preview, which may run on the real project', async () => {
  const { dir, project, worktree, add, links } = await setup()
  await add('older')
  vi.stubEnv('ULTIMATE_INSTANCE_OWNER', '1')
  const { open, publish } = ultimate(dir, project, worktree)
  await open()
  await publish('plan')
  expect(await links()).toBeUndefined()
})

it('publishes the page and names the fix when something else has its place', async () => {
  const { dir, project, worktree, root, folder } = await setup()
  await mkdir(join(project, '.ultimate'), { recursive: true })
  await writeFile(folder, 'a file')
  const { open, publish, notices } = ultimate(dir, project, worktree)
  await open()
  await publish('plan')
  expect(existsSync(join(root, 'plan/page.html'))).toBe(true)
  expect(await readFile(folder, 'utf8')).toBe('a file')
  expect(notices).toEqual([expect.stringContaining('move it away')])
})

it('drops the link of a page another Ultimate expired', async () => {
  const { root, add, links, sync } = await setup()
  await add('old')
  await sync()
  await cleanUp(root, 30, Date.now() + 31 * 864e5)
  await sync()
  expect(await links()).toEqual([])
})

it('leaves real files, foreign symlinks and an existing .gitignore alone', async () => {
  const { dir, folder, add, sync } = await setup()
  await mkdir(join(folder, 'folder'), { recursive: true })
  await writeFile(join(folder, 'file'), 'mine')
  await writeFile(join(folder, '.gitignore'), 'mine')
  await symlink(dir, join(folder, 'foreign'))
  for (const slug of ['folder', 'file', 'foreign', 'free']) await add(slug)
  expect((await sync()).map((path) => basename(path)).toSorted()).toEqual([
    'file',
    'folder',
    'foreign',
  ])
  expect((await lstat(join(folder, 'folder'))).isDirectory()).toBe(true)
  expect(await readFile(join(folder, 'file'), 'utf8')).toBe('mine')
  expect(await readFile(join(folder, '.gitignore'), 'utf8')).toBe('mine')
  expect(await readlink(join(folder, 'foreign'))).toBe(dir)
  expect((await lstat(join(folder, 'free'))).isSymbolicLink()).toBe(true)
})

it('links only its own pages: a namesake project keeps its new ones, a project without pages gets no folder', async () => {
  const { dir, project, root, add, links, sync } = await setup()
  const namesake = join(dir, 'elsewhere/my-app')
  await mkdir(namesake, { recursive: true })
  await add('theirs', { project: 'my-app', root: namesake })
  await add('other', { project: 'other-app' })
  await sync()
  expect(await links()).toBeUndefined()
  await add('mine', { project: 'my-app', root: project })
  await sync()
  expect(await links()).toEqual(['mine'])
  await linkPages(namesake, [root])
  expect(await readdir(linksIn(namesake))).toContain('theirs')
  expect(await readdir(linksIn(namesake))).not.toContain('mine')

  const moved = join(dir, 'moved')
  await rename(project, moved)
  await linkPages(moved, [root])
  await linkPages(namesake, [root])
  expect(await readdir(linksIn(moved))).toContain('mine')
  expect(await readdir(linksIn(namesake))).not.toContain('mine')
})

it('keeps the link of a page that stayed behind on another machine', async () => {
  const { root, folder, links, sync } = await setup()
  await mkdir(folder, { recursive: true })
  await symlink(join(root, 'left-behind'), join(folder, 'left-behind'))
  await sync()
  expect(await links()).toEqual(['left-behind'])
})

async function gitProject() {
  const made = await setup()
  const { dir, project } = made
  await mkdir(join(dir, '.ultimate'), { recursive: true })
  await writeFile(join(dir, '.ultimate/trust.json'), JSON.stringify({ [project]: true }))
  await writeFile(join(project, 'page.html'), 'page')
  await git(project, 'init', '-q', '-b', 'main')
  await git(project, 'config', 'user.name', 't')
  await git(project, 'config', 'user.email', 't@t')
  await git(project, 'add', '.')
  await git(project, 'commit', '-q', '-m', 'init')
  return { ...made, ...ultimate(dir, project, project) }
}

it('links the one copy, never a reference or a page kept in the project', async () => {
  const { project, root, global, folder, links, open, publish } = await gitProject()
  await open()
  await publish('plan')
  await act('available', { path: '/plan/', in: ['local', 'global'] })
  expect(await readlink(join(folder, 'plan'))).toBe(join(root, 'plan'))
  await act('refresh', { path: '/plan/' })
  expect((await readMeta(join(root, 'plan')))?.root).toBe(project)
  await act('move', { path: '/plan/', to: 'project' })
  expect(await links()).toEqual([])
  await act('move', { path: '/plan/', to: 'global' })
  expect(await readlink(join(folder, 'plan'))).toBe(join(global, 'plan'))
  expect((await readMeta(join(global, 'plan')))?.root).toBe(project)
  expect(await git(project, 'status', '--porcelain')).toBe('')
})

it('never commits a hostname, a conversation or a path of this machine, whatever the field is called', async () => {
  const { dir, project, add, open, publish } = await gitProject()
  await open()
  await publish('kept', 'project', ['project', 'local', 'global'])
  await publish('shared', 'local', ['local', 'project'])
  await publish('from-local')
  await act('available', { path: '/from-local/', in: ['local', 'project'] })
  await act('move', { path: '/from-local/', to: 'project' })
  await act('move', { path: '/from-local/', to: 'local' })
  await act('available', { path: '/from-local/', in: ['local'] })
  await publish('from-global', 'global')
  await act('move', { path: '/_global/from-global/', to: 'project' })
  await add('from-elsewhere', { project: 'other-app', scope: 'local' })
  await act('move', { path: '/from-elsewhere/', to: 'project' })

  const values = (value: unknown): unknown[] =>
    value && typeof value === 'object' ? Object.values(value).flatMap(values) : [value]
  const records: string[] = []
  for (const commit of (await git(project, 'rev-list', '--all')).split('\n'))
    for (const file of (await git(project, 'ls-tree', '-r', '--name-only', commit)).split('\n')) {
      expect(file).not.toContain('.ultimate/published')
      if (!file.endsWith('.artifact.json')) continue
      const record = await git(project, 'show', `${commit}:${file}`)
      records.push(record)
      for (const secret of [dir, homedir(), hostname(), machineHostname(), 'other-app'])
        expect(record).not.toContain(secret)
      expect(values(JSON.parse(record))).not.toContain(12)
    }
  const kinds = records.map((record) => JSON.parse(record))
  expect(kinds.some((record) => record.pages.length)).toBe(true)
  expect(kinds.some((record) => record.ref)).toBe(true)
  expect(kinds.some((record) => record.movedTo)).toBe(true)
})
