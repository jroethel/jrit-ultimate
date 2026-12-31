import { existsSync } from 'node:fs'
import { lstat, mkdir, readdir, readlink, symlink, unlink, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { errnoCode, ignoring, isMissing } from '../../lib/errors.shared.ts'
import { published, readMeta } from './files.ts'
import type { Meta } from './files.ts'
import { trashIn } from './trash.ts'

export const linksIn = (projectRoot: string) => join(projectRoot, '.ultimate/published')

async function linkedIn(folder: string, roots: string[]) {
  const found = await lstat(folder).catch(ignoring(isMissing))
  if (found && !found.isDirectory())
    throw new Error(`${folder} is not a real folder; move it away, and the links appear there.`)
  const links = new Map<string, string>()
  const taken = new Set<string>()
  for (const entry of found ? await readdir(folder, { withFileTypes: true }) : []) {
    const target = entry.isSymbolicLink()
      ? resolve(folder, await readlink(join(folder, entry.name)))
      : undefined
    if (target && roots.some((root) => target === join(root, entry.name)))
      links.set(entry.name, target)
    else taken.add(entry.name)
  }
  return { links, taken }
}

export async function linkPages(projectRoot: string, roots: string[]) {
  const folder = linksIn(projectRoot)
  const { links, taken } = await linkedIn(folder, roots)
  const belongsHere = ({ root, project, slug }: Meta & { slug: string }) => {
    if (root === projectRoot) return true
    const ownerUnknownOrMovedAway = !root || !existsSync(root)
    return ownerUnknownOrMovedAway && (project === basename(projectRoot) || links.has(slug))
  }
  const wanted = new Map<string, string>()
  for (const root of roots)
    for (const page of await published(root))
      if (!wanted.has(page.slug) && belongsHere(page)) wanted.set(page.slug, join(root, page.slug))

  const unwanted = [...links].filter(([slug]) => !wanted.has(slug))
  const trashed = new Set(
    unwanted.length ? (await Promise.all(roots.map(trashIn))).flat().map((page) => page.slug) : [],
  )
  for (const [slug, target] of unwanted) {
    const neverOnThisMachine = !trashed.has(slug) && !(await readMeta(target))
    if (!neverOnThisMachine) await unlink(join(folder, slug))
  }

  const missing = [...wanted].filter(
    ([slug, target]) => !taken.has(slug) && links.get(slug) !== target,
  )
  if (missing.length) {
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, '.gitignore'), '*\n', { flag: 'wx' }).catch(
      ignoring((error) => errnoCode(error) === 'EEXIST'),
    )
  }
  for (const [slug, target] of missing) {
    if (links.has(slug)) await unlink(join(folder, slug))
    await symlink(target, join(folder, slug))
  }
  return [...wanted.keys()].filter((slug) => taken.has(slug)).map((slug) => join(folder, slug))
}
