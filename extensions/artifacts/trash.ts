import { lstat, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { errnoCode, ignoring, isMissing } from '../../lib/errors.shared.ts'
import { LOCAL_RECORD, published, readMeta, sharedRecord, slugOf } from './files.ts'
import type { Meta } from './files.ts'
import type { Gone } from './refs.ts'

const DAY_MS = 864e5
const TRASH_DAYS = 30
const TRASHED = /^([a-z0-9][a-z0-9-]{0,63})\.(\d+)\.(deleted|expired)$/

const damaged = (folder: string) =>
  `The record ${join(folder, '.artifact.json')} is damaged; publish the page again, or fix or delete ${folder}.`

export type Trashed = Meta & { id: string; slug: string; gone: Gone }

async function ownFolder(root: string, name: string) {
  const folder = join(root, name)
  await mkdir(folder, { recursive: true })
  if (!(await lstat(folder)).isDirectory())
    throw new Error(`${folder} is a symlink; replace it with a real folder, then try again.`)
  return folder
}

export async function setKept(root: string, slug: string, keep: boolean) {
  const marker = join(await ownFolder(root, '.kept'), slugOf(slug, slug))
  if (keep) await writeFile(marker, '')
  else await rm(marker, { force: true })
}

export const keptIn = async (root: string) =>
  new Set(await readdir(join(root, '.kept')).catch(ignoring(isMissing)))

export const expiresAt = (page: Meta, kept: boolean, days: number | null) =>
  kept || days === null || !page.updated
    ? undefined
    : Math.max(page.updated, page.renewed ?? 0) + days * DAY_MS

export async function discard(root: string, slug: string, why: Gone['why'], now = Date.now()) {
  const page = join(root, slugOf(slug, slug))
  const found = await lstat(page).catch(ignoring(isMissing))
  const meta = found?.isDirectory() ? await readMeta(page) : undefined
  if (!meta || meta.movedTo)
    throw new Error(`No page ${slug} in ${root}; list the pages to see where it is.`)
  if (meta.broken) throw new Error(damaged(page))
  if (meta.ref)
    throw new Error(`${slug} exists in ${meta.ref.scope} and is only listed here; delete it there.`)
  const id = `${slug}.${now}.${why}`
  await rename(page, join(await ownFolder(root, '.trash'), id))
  return id
}

export async function trashIn(root: string) {
  const found: Trashed[] = []
  const entries = await readdir(join(root, '.trash'), { withFileTypes: true }).catch(
    ignoring(isMissing),
  )
  for (const entry of entries ?? []) {
    const id = entry.name
    const [, slug, at, why] = TRASHED.exec(id) ?? []
    const meta = slug && entry.isDirectory() && (await readMeta(join(root, '.trash', id)))
    if (meta)
      found.push({
        ...meta,
        id,
        slug,
        gone: { at: Number(at), why: why as Gone['why'], until: Number(at) + TRASH_DAYS * DAY_MS },
      })
  }
  return found.toSorted((a, b) => b.gone.at - a.gone.at)
}

const putBack = (root: string, { id, slug }: Pick<Trashed, 'id' | 'slug'>) =>
  rename(join(root, '.trash', id), join(root, slug)).catch((error: unknown) => {
    if (!['ENOTEMPTY', 'EEXIST'].includes(errnoCode(error) ?? '')) throw error
    throw new Error(`${slug} was published again since; delete that page first, then restore this.`)
  })

export async function restore(root: string, id: string, now = Date.now()) {
  await ownFolder(root, '.trash')
  const page = (await trashIn(root)).find((each) => each.id === id)
  if (!page || page.gone.until <= now)
    throw new Error(`${id} is no longer in the trash; publish the page again from its source.`)
  const folder = join(root, '.trash', id)
  if (page.broken) throw new Error(damaged(folder))
  const { id: _id, slug, gone: _gone, here: _here, ...meta } = page
  const there = await readMeta(join(root, slug))
  if (there?.ref)
    throw new Error(
      `${slug} here now points at the page in ${there.ref.scope}; make that one unavailable here first, then restore this.`,
    )
  if (there?.movedTo) await rm(join(root, slug), { recursive: true })
  const renewed = { ...meta, renewed: now }
  await writeFile(
    join(folder, '.renewed.json'),
    JSON.stringify(page.here ? sharedRecord(renewed) : renewed),
  )
  await rename(join(folder, '.renewed.json'), join(folder, '.artifact.json'))
  await putBack(root, page)
  return slug
}

export async function dueIn(root: string, days: number | null, now = Date.now()) {
  const kept = await keptIn(root)
  const expired = (await published(root)).filter(
    (page) => (expiresAt(page, kept.has(page.slug), days) ?? Infinity) <= now,
  )
  const purged: string[] = []
  for (const { id, gone } of await trashIn(root)) {
    if (gone.until > now) continue
    const folder = join(root, '.trash', id)
    for (const name of await readdir(folder))
      if (name !== '.artifact.json' && name !== LOCAL_RECORD) purged.push(join(folder, name))
  }
  return { expired, purged }
}

export async function cleanUp(root: string, days: number | null, now = Date.now()) {
  const { expired, purged } = await dueIn(root, days, now)
  if (purged.length) await ownFolder(root, '.trash')
  for (const path of purged) await rm(path, { recursive: true, force: true })
  let moved = 0
  for (const { slug, updated } of expired) {
    const current = await readMeta(join(root, slug))
    const alreadyTakenOrRepublished = current?.updated !== updated
    if (alreadyTakenOrRepublished) continue
    const id = await discard(root, slug, 'expired', now).catch(
      async (error: unknown): Promise<undefined> => {
        if (await readMeta(join(root, slug))) throw error
      },
    )
    if (!id) continue
    const taken = await readMeta(join(root, '.trash', id))
    if (taken?.updated !== updated || (await keptIn(root)).has(slug))
      await putBack(root, { id, slug })
    else moved++
  }
  return moved
}
