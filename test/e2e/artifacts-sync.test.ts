import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { copyInto, writeRef } from '../../extensions/artifacts/files.ts'
import { allPages, globalRoot } from '../../extensions/artifacts/scopes.ts'
import { discard, restore } from '../../extensions/artifacts/trash.ts'
import { keep, main, setup, sync, syncFolder, timerFiles } from '../../scripts/artifacts-sync.ts'
import { removeTemp, temp } from '../helpers.ts'

const folders: string[] = []
afterEach(async () => {
  for (const folder of folders.splice(0)) await removeTemp(folder)
})

const raw = (cwd: string, ...args: string[]) => {
  const ran = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (ran.status !== 0) throw new Error(ran.stderr)
  return ran.stdout
}

async function machines() {
  const dir = await temp('ultimate-artifacts-sync-')
  folders.push(dir)
  const remote = join(dir, 'remote.git')
  raw(dir, 'init', '--quiet', '--bare', '--initial-branch=main', remote)
  const machine = async (name: string) => {
    const home = join(dir, name)
    const root = globalRoot(home)
    await mkdir(join(home, '.ultimate'), { recursive: true })
    await writeFile(join(home, '.ultimate/machine-names'), `${name}-laptop\n`)
    await setup(home, remote, '1+user@users.noreply.github.com')
    const source = join(home, 'source')
    const publish = async (slug: string, text: string, title = slug) => {
      await rm(source, { recursive: true, force: true })
      await mkdir(source)
      await writeFile(join(source, 'index.html'), text)
      await copyInto(root, source, slug, {
        title,
        scope: 'global',
        conversation: 4242,
        machine: `${name}-laptop`,
        source,
        cwd: home,
        root: home,
      })
    }
    const text = (slug: string) =>
      existsSync(join(root, slug)) ? readFile(join(root, slug, 'index.html'), 'utf8') : undefined
    const pages = async () =>
      (await allPages(join(home, '.ultimate/artifacts'), root, home)).map((page) => [
        page.slug,
        page.walled ?? false,
      ])
    return { home, root, publish, text, pages, sync: () => sync(home) }
  }
  return { dir, remote, a: await machine('a'), b: await machine('b') }
}

it('carries new and changed pages to the other machine, walled there, without names, paths or conversation', async () => {
  const { dir, remote, a, b } = await machines()
  await a.publish('plan', 'one')
  expect(await a.sync()).toEqual(['Sent plan'])
  expect(await b.sync()).toEqual(['Received plan'])
  expect(await b.text('plan')).toBe('one')
  expect([await a.pages(), await b.pages()]).toEqual([[['plan', false]], [['plan', true]]])

  await a.publish('plan', 'two')
  await b.publish('notes', 'b')
  await a.sync()
  expect((await b.sync()).toSorted()).toEqual(['Received plan', 'Sent notes'])
  await a.sync()
  expect([await b.text('plan'), await a.text('notes')]).toEqual(['two', 'b'])

  const history = raw(remote, 'log', '-p', '--format=%an %ae %cn %ce %B', 'main')
  for (const secret of ['laptop', dir, '4242', 'conversation'])
    expect(history).not.toContain(secret)
  expect(
    new Set(raw(remote, 'log', '--format=%an|%ae|%cn|%ce|%s', 'main').trim().split('\n')),
  ).toEqual(
    new Set([
      'global pages|1+user@users.noreply.github.com|global pages|1+user@users.noreply.github.com|Sync global pages',
    ]),
  )
})

it('deletes a page on the other machine, and restoring it where it was deleted brings it back there', async () => {
  const { a, b } = await machines()
  await a.publish('plan', 'two')
  await a.sync()
  await b.sync()
  const id = await discard(a.root, 'plan', 'deleted')
  expect(await a.sync()).toEqual(['Deleted for all: plan'])
  await b.sync()
  expect(await b.text('plan')).toBeUndefined()
  await restore(a.root, id)
  await a.sync()
  await b.sync()
  expect([await b.text('plan'), await a.pages()]).toEqual([
    'two',
    expect.arrayContaining([['plan', false]]),
  ])
})

it('stops at a conflict, changes nothing, and goes on once a version is chosen', async () => {
  const { remote, a, b } = await machines()
  await a.publish('plan', 'one')
  await a.sync()
  await b.sync()
  await a.publish('plan', 'from a')
  await a.publish('other', 'other')
  await b.publish('plan', 'from b')
  await a.sync()
  const before = raw(remote, 'rev-parse', 'main')
  for (let run = 0; run < 2; run++)
    await expect(b.sync()).rejects.toThrow('plan changed here and on another machine')
  expect([await b.text('plan'), await b.text('other')]).toEqual(['from b', undefined])
  expect(raw(remote, 'rev-parse', 'main')).toBe(before)

  await keep(b.home, 'plan', 'here')
  await b.sync()
  await a.sync()
  expect([await a.text('plan'), await b.text('other')]).toEqual(['from b', 'other'])

  await a.publish('plan', 'a again')
  await a.sync()
  const id = await discard(b.root, 'plan', 'deleted')
  await expect(b.sync()).rejects.toThrow('it was deleted here and comes back')
  await expect(keep(b.home, 'plan', 'here')).rejects.toThrow('No page plan here')
  await keep(b.home, 'plan', 'there')
  await b.sync()
  expect(await b.text('plan')).toBe('a again')
  expect(existsSync(join(b.root, '.trash', id))).toBe(true)
})

it('never takes an emptied folder or an emptied repository for deletes', async () => {
  const { dir, remote, a, b } = await machines()
  await a.publish('plan', 'one')
  await a.publish('notes', 'two')
  await a.sync()
  await b.sync()
  await rm(b.root, { recursive: true })
  expect((await b.sync()).toSorted()).toEqual(['Received notes', 'Received plan'])
  await rm(join(b.root, 'plan'), { recursive: true })
  await b.sync()
  await a.sync()
  expect([await a.text('plan'), await b.text('plan')]).toEqual(['one', 'one'])

  await rm(remote, { recursive: true })
  raw(dir, 'init', '--quiet', '--bare', '--initial-branch=main', remote)
  await expect(a.sync()).rejects.toThrow('not taken as deleted')
  expect(await a.text('plan')).toBe('one')
  await main(a.home, ['forget'])
  await a.sync()
  await main(b.home, ['forget'])
  await b.sync()
  expect([await a.text('plan'), await b.text('plan')]).toEqual(['one', 'one'])
})

it('tells a page lost after a repaired conflict from one that was edited and then deleted before a sync', async () => {
  const { a, b } = await machines()
  await a.publish('plan', 'one')
  await a.sync()
  await b.sync()
  await b.publish('plan', 'from b')
  await b.sync()
  await a.publish('plan', 'from a, later')
  await expect(a.sync()).rejects.toThrow('plan changed here')
  await keep(a.home, 'plan', 'there')
  await a.sync()
  await rm(join(a.root, 'plan'), { recursive: true })
  expect(await a.sync()).toEqual(['Received plan'])
  expect([await a.text('plan'), await b.text('plan')]).toEqual(['from b', 'from b'])

  await a.publish('plan', 'edited, never sent')
  await discard(a.root, 'plan', 'deleted')
  expect(await a.sync()).toEqual(['Deleted for all: plan'])
})

it('repairs a conflict over a page whose record is damaged here', async () => {
  const { a, b } = await machines()
  await a.publish('plan', 'one')
  await a.sync()
  await b.sync()
  await b.publish('plan', 'two')
  await b.sync()
  await writeFile(join(a.root, 'plan/.artifact.json'), '<<<<<<< ours')
  await expect(a.sync()).rejects.toThrow('plan changed here')
  await keep(a.home, 'plan', 'there')
  await a.sync()
  expect(await a.text('plan')).toBe('two')
})

it('holds back a page that names this machine and never sends a reference, without blocking the others', async () => {
  const { a, b } = await machines()
  await a.publish('named', 'made on A-Laptop')
  await a.publish('titled', 'fine', 'Notes from a-laptop')
  await a.publish('fine', 'fine')
  await writeRef(
    a.root,
    'global',
    'listed',
    'Listed',
    { scope: 'local', machineId: 'x', slug: 'listed' },
    () => true,
  )
  await mkdir(join(a.root, 'damaged'))
  await writeFile(join(a.root, 'damaged/.artifact.json'), '<<<<<<< ours')
  const said = await a.sync()
  expect(said).toContain('Sent fine')
  expect(
    said.filter((line) => line.startsWith('Held back')).map((line) => line.split(':')[0]),
  ).toEqual(expect.arrayContaining(['Held back named', 'Held back titled', 'Held back damaged']))
  expect(await b.sync()).toEqual(['Received fine'])

  await b.publish('listed', 'another page')
  await b.sync()
  expect((await a.sync()).join()).toContain('Held back listed: another machine stores a page')
})

it('refuses a page that brings its own machine record or names that collide, and still receives the others', async () => {
  const { dir, remote, a } = await machines()
  const work = join(dir, 'work')
  raw(dir, 'clone', '--quiet', remote, work)
  await mkdir(join(work, 'evil'))
  await writeFile(join(work, 'evil/index.html'), 'x')
  await writeFile(join(work, 'evil/.artifact.json'), '{"title":"E","pages":["index.html"]}')
  await writeFile(join(work, 'evil/.local.json'), '{}')
  raw(work, 'add', '--all', '--force')
  const [record, text] = ['.artifact.json', 'index.html'].map((name) =>
    raw(work, 'rev-parse', `:evil/${name}`).trim(),
  )
  const files = { '.artifact.json': record, 'index.html': text, 'INDEX.html': record }
  for (const [name, blob] of Object.entries(files))
    raw(work, 'update-index', '--add', '--cacheinfo', `100644,${blob},cased/${name}`)
  raw(work, 'update-index', '--add', '--cacheinfo', `100644,${record},good/.artifact.json`)
  raw(work, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '--quiet', '-m', 'x')
  raw(work, 'push', '--quiet', 'origin', 'HEAD:main')
  const said = (await a.sync()).join()
  expect(said).toContain('.local.json is a hidden file')
  expect(said).toContain('Received good')
  const fileSystemTellsCaseApart = !existsSync(join(a.home, '.ULTIMATE'))
  expect(existsSync(join(a.root, 'cased'))).toBe(fileSystemTellsCaseApart)
  expect(existsSync(join(a.root, 'evil'))).toBe(false)
})

it('does nothing where it was not set up, and writes a five-minute timer for both systems', async () => {
  const home = await temp('ultimate-artifacts-sync-')
  folders.push(home)
  await main(home, [])
  expect(existsSync(syncFolder(home))).toBe(false)
  const [mac] = Object.values(timerFiles('darwin', '/Users/me', '/opt/node', '/usr/bin'))
  expect(mac).toContain('<key>StartInterval</key><integer>300</integer>')
  const linux = Object.values(timerFiles('linux', '/home/me', '/opt/node', '/usr/bin')).join('')
  expect(linux).toContain('ExecStart=/opt/node ')
  expect(linux).toContain('OnUnitInactiveSec=5min')
})
