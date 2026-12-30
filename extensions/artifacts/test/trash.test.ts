import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { temp } from '../../../test/helpers.ts'
import { copyInto, holdsNoCopy, published, readMeta, writeRef } from '../files.ts'
import { movePage, refuseTaken, setAvailable } from '../moves.ts'
import { allPages, addressesOf, refTo } from '../scopes.ts'
import { artifactServer } from '../serve.ts'
import { cleanUp, discard, keptIn, restore, setKept, trashIn } from '../trash.ts'

const DAY = 864e5

async function pages(...slugs: string[]) {
  const dir = await temp('ultimate-trash-')
  const root = join(dir, 'artifacts')
  const source = join(dir, 'page.html')
  await writeFile(source, 'page')
  for (const slug of slugs) await copyInto(root, source, slug, { title: slug, source })
  const age = async (slug: string, updated: number) => {
    const path = join(root, slug, '.artifact.json')
    await writeFile(path, JSON.stringify({ title: slug, pages: ['page.html'], updated }))
  }
  const live = async () => (await published(root)).map((page) => page.slug)
  return { dir, root, source, age, live }
}

it('expires an unkept page after the set days, never a kept one, and a republish keeps the flag and restarts the days', async () => {
  const { root, source, age, live } = await pages('kept', 'old', 'again')
  const now = Date.now()
  for (const slug of ['kept', 'old', 'again']) await age(slug, now - 31 * DAY)
  await setKept(root, 'kept', true)
  await copyInto(root, source, 'again', { title: 'again' })
  expect(await cleanUp(root, null, now)).toBe(0)
  expect(await cleanUp(root, 32, now)).toBe(0)
  expect(await cleanUp(root, 30, now)).toBe(1)
  expect(await live()).toEqual(['again', 'kept'])
  await copyInto(root, source, 'kept', { title: 'kept' })
  expect((await keptIn(root)).has('kept')).toBe(true)
  expect(await readFile(source, 'utf8')).toBe('page')
})

it('restores an expired page with fresh days, and after 30 days in the trash keeps only its record', async () => {
  const { root, age, live } = await pages('old')
  const now = Date.now()
  await age('old', now - 31 * DAY)
  await cleanUp(root, 30, now)
  await restore(root, (await trashIn(root))[0].id, now)
  expect(await cleanUp(root, 30, now + 29 * DAY)).toBe(0)
  expect(await live()).toEqual(['old'])

  const id = await discard(root, 'old', 'deleted', now)
  await cleanUp(root, 30, now + 31 * DAY)
  expect(existsSync(join(root, '.trash', id, 'page.html'))).toBe(false)
  await expect(restore(root, id, now + 31 * DAY)).rejects.toThrow('no longer in the trash')
  expect((await trashIn(root))[0]).toMatchObject({ slug: 'old', gone: { why: 'deleted' } })
})

it('deletes only real page folders inside the root and never follows a symlink out of it', async () => {
  const { dir, root, source } = await pages('page')
  const outside = join(dir, 'outside')
  await copyInto(dir, source, 'outside', { title: 'outside' })
  await symlink(outside, join(root, 'link'))
  for (const slug of ['../outside', '.trash', 'link', 'missing'])
    await expect(discard(root, slug, 'deleted')).rejects.toThrow(/Invalid slug|No page/)
  await mkdir(join(root, '.trash'), { recursive: true })
  await symlink(outside, join(root, '.trash', 'link.1.deleted'))
  await cleanUp(root, 30)
  expect(existsSync(join(outside, 'page.html'))).toBe(true)
})

// Two Ultimates cleaned one root at once: the slower one failed on the first page the other had moved.
it('lets two cleaners run at once without an error or a lost page', async () => {
  const slugs = Array.from({ length: 12 }, (_, index) => `page-${index}`)
  const { root, age } = await pages(...slugs)
  for (const slug of slugs) await age(slug, 1)
  const moved = await Promise.all([cleanUp(root, 30), cleanUp(root, 30)])
  expect(moved[0] + moved[1]).toBe(12)
  const trash = await trashIn(root)
  expect(new Set(trash.map((page) => page.slug))).toEqual(new Set(slugs))
  expect(await readMeta(join(root, '.trash', trash[0].id))).toBeDefined()
})

it('answers a dead address with what happened and where the source was', async () => {
  const { root, source } = await pages('plan', 'other')
  await discard(root, 'plan', 'expired')
  const server = artifactServer(root, addressesOf(root, join(root, '../global'), root))
  await server.hold()
  try {
    const response = await fetch(`http://127.0.0.1:${server.port()}/plan/page.html`)
    expect(response.status).toBe(410)
    const body = await response.text()
    expect(body).toContain('This page expired on')
    expect(body).toContain(source)
  } finally {
    await server.close()
  }
})

it('trashes a page for every scope that references it, never through a reference, and restoring brings them all back', async () => {
  const { dir, root, source } = await pages()
  const global = join(dir, 'global')
  const { locate, index } = addressesOf(root, global, dir)
  const fields = { title: 'Plan', scope: 'local', source } as const
  await copyInto(root, source, 'plan', fields)
  await writeRef(
    global,
    'global',
    'plan',
    'Plan',
    await refTo('local', 'plan', { local: root, repo: '' }),
  )
  const later = Date.now() + 31 * DAY

  expect(await cleanUp(global, 30, later)).toBe(0)
  await expect(discard(global, 'plan', 'deleted')).rejects.toThrow('exists in local')
  expect(await cleanUp(root, 30, later)).toBe(1)
  expect(await locate('/_global/plan/')).toMatchObject({ gone: { slug: 'plan' } })
  expect((await allPages(root, global, dir)).filter((page) => !page.gone)).toEqual([])

  await restore(root, (await trashIn(root))[0].id, later)
  expect(await locate('/_global/plan/')).toMatchObject({ folder: join(root, 'plan') })

  const id = await discard(root, 'plan', 'deleted')
  await copyInto(root, source, 'plan', { ...fields, title: 'New plan' })
  await movePage(
    { root, global, userHome: dir, projectRoot: join(dir, 'none') },
    '/plan/',
    'global',
  )
  await expect(restore(root, id)).rejects.toThrow('points at the page in global')
  expect(await locate('/plan/')).toMatchObject({ folder: join(global, 'plan') })
  expect(await index()).toMatchObject([{ address: '/plan/', title: 'New plan' }])
  expect(existsSync(join(root, '.trash', id, 'page.html'))).toBe(true)
})

it('holds the addresses of a trashed page until its files are erased', async () => {
  const { dir, root, source } = await pages()
  const global = join(dir, 'global')
  const { locate } = addressesOf(root, global, dir)
  await copyInto(global, source, 'plan', { title: 'First plan', scope: 'global' })
  const at = { root, global, userHome: dir, projectRoot: join(dir, 'none') }
  await setAvailable(at, '/_global/plan/', ['global', 'local'])
  const id = await discard(global, 'plan', 'deleted')
  const taking = () =>
    refuseTaken(at, 'plan', { id: 'local:new:plan', folder: join(root, 'plan') }, [
      { scope: 'local', root },
    ])
  await expect(taking()).rejects.toThrow('can still be restored')
  await restore(global, id)
  expect(await locate('/plan/')).toMatchObject({ folder: join(global, 'plan') })

  await discard(global, 'plan', 'deleted', Date.now() - 31 * DAY)
  await taking()
})

it('never replaces a copy that appeared after the check, by a reference or by a move', async () => {
  const { dir, root, source } = await pages('plan')
  const ref = { scope: 'global', slug: 'plan' } as const
  await expect(writeRef(root, 'local', 'plan', 'Plan', ref)).rejects.toThrow('left as it is')
  const moved = copyInto(root, source, 'plan', { title: 'Moved' }, undefined, holdsNoCopy)
  await expect(moved).rejects.toThrow('left as it is')
  expect(await readMeta(join(root, 'plan'))).toMatchObject({ title: 'plan', pages: ['page.html'] })
  expect((await readdir(root)).toSorted()).toEqual(['plan'])
  expect(existsSync(join(dir, 'page.html'))).toBe(true)
})
