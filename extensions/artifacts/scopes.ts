import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { readDecision } from '../../lib/project-setup.ts'
import { githubRepo } from '../../lib/project-identity.ts'
import { readJson, updateJson } from '../../lib/json-file.ts'
import { folders, readMeta } from './files.ts'
import type { Meta } from './files.ts'
import type { Ref, Scope } from './refs.ts'

export type Projects = Record<string, { root: string; checkouts: string[]; repo?: string }>
export type Page = Meta & {
  slug: string
  scope: Scope
  path: string
  folder: string
  available: Scope[]
  addresses: Partial<Record<Scope, string>>
  places: Partial<Record<Scope, string>>
  served: string[]
  unavailable?: string
  projectKey?: string
}

export const SCOPES: readonly Scope[] = ['project', 'local', 'global']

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

export const repoOf = (projects: Projects, key: string) => projects[key]?.repo ?? `local/${key}`

export async function register(local: string, projectRoot: string, checkout = projectRoot) {
  const key = projectKey(projectRoot)
  const repo = (await githubRepo(projectRoot)) ?? `local/${key}`
  await mkdir(local, { recursive: true })
  await updateJson(
    projectsPath(local),
    (path) => readJson<Projects>(path, {}),
    (projects) => {
      const known = projects[key] ?? { root: projectRoot, checkouts: [] }
      known.checkouts = [...new Set([...known.checkouts, checkout])].filter(
        (path) => path !== projectRoot && existsSync(path),
      )
      known.repo = repo
      projects[key] = known
    },
  )
  return { key, repo }
}

const trusted = (root: string, userHome: string) => readDecision(root, userHome).decision === true

export function rootsOf(local: string, global: string, userHome: string) {
  return async (prefix: string) => {
    if (prefix === '') return [local]
    if (prefix === '_global') return [global]
    const known = (await readProjects(local))[prefix.slice('_project/'.length)]
    if (!known || !trusted(known.root, userHome)) return []
    return [known.root, ...known.checkouts].map(pagesIn)
  }
}

export const refKey = (ref: Ref) =>
  ref.scope === 'project'
    ? `project:${ref.repo}:${ref.slug}`
    : ref.scope === 'local'
      ? `local:${ref.machine}:${ref.slug}`
      : `global:${ref.slug}`

export const refTo = (scope: Scope, slug: string, repo: string, machine: string): Ref =>
  scope === 'project'
    ? { scope, repo, slug }
    : scope === 'local'
      ? { scope, machine, slug }
      : { scope, slug }

function whyMissing(ref: Ref, projects: Projects) {
  if (ref.scope === 'local') return `Local to ${ref.machine}; open it there.`
  if (ref.scope === 'global')
    return 'Not in the global folder on this machine yet; it arrives once the global folder syncs.'
  const name = ref.repo.replace(/^github\.com\//, '')
  return Object.values(projects).some((known) => known.repo === ref.repo)
    ? `Not in ${name} here; pull it, or check out the branch that published it.`
    : `In ${name}, which is not checked out on this machine; clone it to open the page.`
}

type Found = Meta & { slug: string; scope: Scope; root: string; key?: string; repo: string }

export async function allPages(
  local: string,
  global: string,
  userHome: string,
  machine: string,
): Promise<Page[]> {
  const projects = await readProjects(local)
  const found: Found[] = []
  const add = async (scope: Scope, root: string, repo: string, key?: string) => {
    for (const meta of await folders(root))
      found.push({ ...meta, scope, root, repo: meta.repo ?? repo, ...(key && { key }) })
  }
  await add('local', local, '')
  await add('global', global, '')
  for (const [key, known] of Object.entries(projects)) {
    if (!trusted(known.root, userHome)) continue
    const newest = new Map<string, Found>()
    for (const checkout of [known.root, ...known.checkouts]) {
      const before = found.length
      await add('project', pagesIn(checkout), repoOf(projects, key), key)
      for (const entry of found.splice(before)) {
        const other = newest.get(entry.slug)
        if (!other || (entry.updated ?? 0) > (other.updated ?? 0))
          newest.set(entry.slug, { ...entry, project: entry.project ?? basename(known.root) })
      }
    }
    found.push(...newest.values())
  }
  const placeKey = (entry: Found) => refKey(refTo(entry.scope, entry.slug, entry.repo, machine))
  const byKey = new Map(found.map((entry) => [placeKey(entry), entry]))
  const address = (entry: Found) => `${prefixOf(entry.scope, entry.key)}/${entry.slug}/`
  const pages = new Map<string, Page>()
  for (const entry of found) {
    if (entry.ref) continue
    const { root, key, broken, ...meta } = entry
    pages.set(placeKey(entry), {
      ...meta,
      folder: join(root, entry.slug),
      path: address(entry),
      available: [entry.scope],
      addresses: { [entry.scope]: address(entry) },
      places: { [entry.scope]: root },
      served: [address(entry)],
      ...(key && { projectKey: key }),
      ...(broken && {
        unavailable: `Its reference is malformed; publish it again, or fix or delete ${join(root, entry.slug, '.artifact.json')}.`,
      }),
    })
  }
  for (const entry of found) {
    if (!entry.ref) continue
    let ref = entry.ref
    for (let hops = 0; hops < 4 && byKey.get(refKey(ref))?.ref; hops++)
      ref = byKey.get(refKey(ref))!.ref!
    const target = pages.get(refKey(ref)) ?? {
      title: entry.title,
      slug: ref.slug,
      scope: ref.scope,
      pages: [],
      folder: join(entry.root, entry.slug),
      path: address(entry),
      available: [],
      addresses: {},
      places: {},
      served: [],
      unavailable: whyMissing(ref, projects),
      ...(ref.scope === 'project' && { repo: ref.repo }),
      ...(ref.scope === 'local' && { machine: ref.machine }),
    }
    pages.set(refKey(ref), target)
    target.served.push(address(entry))
    if (target.addresses[entry.scope]) continue
    target.available.push(entry.scope)
    target.addresses[entry.scope] = address(entry)
    target.places[entry.scope] = entry.root
    if (entry.key) target.projectKey ??= entry.key
  }
  return [...pages.values()]
    .filter((page) => page.available.length > 0)
    .toSorted((a, b) => (b.updated ?? 0) - (a.updated ?? 0) || a.title.localeCompare(b.title))
}

export const pageAt = (pages: Page[], address: unknown) =>
  pages.find((found) => found.served.includes(String(address)))

export async function locateIn(
  pages: Page[],
  address: string,
  rootsFor: (prefix: string) => Promise<string[]>,
) {
  const page = pageAt(pages, address)
  if (page)
    return page.unavailable
      ? { unavailable: page.unavailable, title: page.title }
      : { folder: page.folder, meta: page }
  const [, prefix, slug] =
    /^\/(?:(_global|_project\/[a-z0-9-]+)\/)?([a-z0-9][a-z0-9-]*)\/$/.exec(address) ?? []
  if (!slug) return undefined
  for (const root of await rootsFor(prefix ?? '')) {
    const movedTo = (await readMeta(join(root, slug)))?.movedTo
    if (movedTo) return { movedTo }
  }
  return undefined
}

export const checkoutOf = (pagesRoot: string) => dirname(dirname(pagesRoot))
