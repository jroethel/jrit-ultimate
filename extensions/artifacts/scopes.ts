import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { readDecision } from '../../lib/project-setup.ts'
import { readJson, updateJson } from '../../lib/json-file.ts'
import { published } from './files.ts'
import type { Meta } from './files.ts'
import type { Scope } from './refs.ts'

export type Projects = Record<string, { root: string; checkouts: string[] }>
export type Page = Meta & {
  slug: string
  scope: Scope
  path: string
  folder: string
  projectKey?: string
}

export const pagesIn = (checkout: string) => join(checkout, '.ultimate/artifacts')
export const projectsPath = (local: string) => join(local, '.projects.json')
export const readProjects = (local: string) => readJson<Projects>(projectsPath(local), {})

export function projectKey(projectRoot: string) {
  const hash = createHash('sha256').update(projectRoot).digest('hex').slice(0, 8)
  const name = basename(projectRoot)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${name || 'project'}-${hash}`
}

export function prefixOf(scope: Scope, key?: string) {
  if (scope === 'local') return ''
  return scope === 'global' ? '/_global' : `/_project/${key}`
}

export async function register(local: string, projectRoot: string, checkout = projectRoot) {
  const key = projectKey(projectRoot)
  await mkdir(local, { recursive: true })
  await updateJson(
    projectsPath(local),
    (path) => readJson<Projects>(path, {}),
    (projects) => {
      const known = projects[key] ?? { root: projectRoot, checkouts: [] }
      known.checkouts = [...new Set([...known.checkouts, checkout])].filter(
        (path) => path !== projectRoot && existsSync(path),
      )
      projects[key] = known
    },
  )
  return key
}

const trusted = (root: string, userHome: string) => readDecision(root, userHome).decision === true

export function rootsOf(local: string, global: string, userHome: string) {
  return async (prefix: string) => {
    if (prefix === '_global') return [global]
    const known = (await readProjects(local))[prefix.slice('_project/'.length)]
    if (!known || !trusted(known.root, userHome)) return []
    return [known.root, ...known.checkouts].map(pagesIn)
  }
}

export async function allPages(local: string, global: string, userHome: string) {
  const listed = async (scope: Scope, root: string, key?: string) =>
    (await published(root)).map((page): Page => ({
      ...page,
      scope,
      folder: join(root, page.slug),
      path: `${prefixOf(scope, key)}/${page.slug}/`,
      ...(key && { projectKey: key }),
    }))
  const pages = [...(await listed('local', local)), ...(await listed('global', global))]
  for (const [key, known] of Object.entries(await readProjects(local))) {
    if (!trusted(known.root, userHome)) continue
    const seen = new Set<string>()
    for (const checkout of [known.root, ...known.checkouts])
      for (const page of await listed('project', pagesIn(checkout), key))
        if (!seen.has(page.slug)) {
          seen.add(page.slug)
          pages.push({ ...page, project: page.project ?? basename(known.root) })
        }
  }
  return pages.toSorted(
    (a, b) => (b.updated ?? 0) - (a.updated ?? 0) || a.title.localeCompare(b.title),
  )
}
