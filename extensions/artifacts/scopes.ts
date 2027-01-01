import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { readDecision } from '../../lib/project-setup.ts'
import { githubRepo } from '../../lib/project-identity.ts'
import { errnoCode, ignoring, isMissing } from '../../lib/errors.shared.ts'
import { readJson, updateJson } from '../../lib/json-file.ts'
import { machineHostname } from '../../lib/machine.ts'
import { folders, newestFirst, readMeta } from './files.ts'
import type { Meta } from './files.ts'
import type { Ref, Scope } from './refs.ts'
import type { Addresses } from './serve.ts'
import { trashIn } from './trash.ts'
import type { Trashed } from './trash.ts'

export type Projects = Record<string, { root: string; checkouts: string[]; repo?: string }>
export type Page = Meta & {
  id: string
  slug: string
  scope: Scope
  path: string
  folder: string
  available: Scope[]
  addresses: Partial<Record<Scope, string>>
  places: Partial<Record<Scope, string>>
  served: string[]
  unavailable?: string
  gone?: Trashed
  projectKey?: string
}

export const SCOPES: readonly Scope[] = ['project', 'local', 'global']

export const globalRoot = (userHome: string) => join(userHome, '.ultimate/artifacts-global')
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

const machineIdPath = (local: string) => join(local, '.machine-id')
const machineIdIn = (local: string) =>
  readFile(machineIdPath(local), 'utf8').catch(ignoring(isMissing))

async function ensureMachineId(local: string) {
  await mkdir(local, { recursive: true })
  await writeFile(machineIdPath(local), randomUUID(), { flag: 'wx' }).catch(
    ignoring((error) => errnoCode(error) === 'EEXIST'),
  )
  return readFile(machineIdPath(local), 'utf8')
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

function rootsOf(local: string, global: string, userHome: string) {
  return async (prefix: string) => {
    if (prefix === '') return [local]
    if (prefix === '_global') return [global]
    const known = (await readProjects(local))[prefix.slice('_project/'.length)]
    if (!known || !trusted(known.root, userHome)) return []
    return [known.root, ...known.checkouts].map(pagesIn)
  }
}

const localKey = (machineId: string | undefined, slug: string) => `local:${machineId}:${slug}`
const projectPageKey = (repo: string, slug: string) => `project:${repo}:${slug}`
const globalKey = (slug: string) => `global:${slug}`

export function refKey(ref: Ref) {
  if (ref.scope === 'project') return projectPageKey(ref.repo, ref.slug)
  return ref.scope === 'local' ? localKey(ref.machineId, ref.slug) : globalKey(ref.slug)
}

export async function refTo(
  scope: Scope,
  slug: string,
  { local, repo }: { local: string; repo: string },
): Promise<Ref> {
  if (scope === 'project') return { scope, repo, slug }
  if (scope === 'global') return { scope, slug }
  return { scope, machineId: await ensureMachineId(local), machine: machineHostname(), slug }
}

function whyMissing(ref: Ref, projects: Projects, machineId: string | undefined) {
  if (ref.scope === 'local')
    return ref.machineId === machineId
      ? 'Its files are gone from this machine; publish it again.'
      : `Local to ${ref.machine ?? 'another machine'}; open it there.`
  if (ref.scope === 'global')
    return 'Not in the global folder on this machine: it has not arrived yet, or it was deleted on another machine.'
  const name = ref.repo.replace(/^github\.com\//, '')
  return Object.values(projects).some((known) => known.repo === ref.repo)
    ? `Not in ${name} here; pull it, or check out the branch that published it.`
    : `In ${name}, which is not checked out on this machine; clone it to open the page.`
}

type Found = Meta & { slug: string; scope: Scope; place: string; key?: string; repo: string }

export async function allPages(local: string, global: string, userHome: string): Promise<Page[]> {
  const projects = await readProjects(local)
  const machineId = await machineIdIn(local)
  const trashed = new Map<string, Trashed>()
  for (const page of (await trashIn(local)).toReversed())
    trashed.set(localKey(machineId, page.slug), page)
  for (const page of (await trashIn(global)).toReversed()) trashed.set(globalKey(page.slug), page)
  const found: Found[] = []
  const add = async (scope: Scope, place: string, repo: string, key?: string) => {
    for (const meta of await folders(place))
      found.push({ ...meta, scope, place, repo: meta.repo ?? repo, ...(key && { key }) })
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
          newest.set(entry.slug, {
            ...entry,
            project: entry.project ?? basename(known.root),
            root: known.root,
          })
      }
    }
    found.push(...newest.values())
  }
  const placeKey = ({ scope, slug, repo }: Found) => {
    if (scope === 'project') return projectPageKey(repo, slug)
    return scope === 'local' ? localKey(machineId, slug) : globalKey(slug)
  }
  const byKey = new Map(found.map((entry) => [placeKey(entry), entry]))
  const address = (entry: Found) => `${prefixOf(entry.scope, entry.key)}/${entry.slug}/`
  const pages = new Map<string, Page>()
  for (const entry of found) {
    if (entry.ref) continue
    const { place, key, broken, here, ...meta } = entry
    const fromAnotherMachine = entry.scope === 'global' && !here && !entry.machine
    pages.set(placeKey(entry), {
      ...meta,
      id: placeKey(entry),
      folder: join(place, entry.slug),
      path: address(entry),
      available: [entry.scope],
      addresses: { [entry.scope]: address(entry) },
      places: { [entry.scope]: place },
      served: [address(entry)],
      ...(key && { projectKey: key }),
      ...((entry.walled || fromAnotherMachine) && { walled: true }),
      ...(broken && {
        unavailable: `Its record is damaged; publish it again, or fix or delete ${join(place, entry.slug, '.artifact.json')}.`,
      }),
    })
  }
  for (const entry of found) {
    if (!entry.ref) continue
    let ref = entry.ref
    for (let hops = 0; hops < 4 && byKey.get(refKey(ref))?.ref; hops++)
      ref = byKey.get(refKey(ref))!.ref!
    const gone = trashed.get(refKey(ref))
    const target: Page = pages.get(refKey(ref)) ?? {
      id: refKey(ref),
      title: entry.title,
      slug: ref.slug,
      scope: ref.scope,
      pages: [],
      folder: join(entry.place, entry.slug),
      path: address(entry),
      available: [],
      addresses: {},
      places: {},
      served: [],
      ...(gone ? { gone } : { unavailable: whyMissing(ref, projects, machineId) }),
      ...(ref.scope === 'project' && { repo: ref.repo }),
      ...(ref.scope === 'local' && { machine: ref.machine }),
    }
    pages.set(refKey(ref), target)
    target.served.push(address(entry))
    if (target.addresses[entry.scope]) continue
    target.available.push(entry.scope)
    target.addresses[entry.scope] = address(entry)
    target.places[entry.scope] = entry.place
    if (entry.key) target.projectKey ??= entry.key
  }
  return [...pages.values()].filter((page) => page.available.length > 0).toSorted(newestFirst)
}

export const pageAt = (pages: Page[], address: unknown) =>
  pages.find((found) => found.served.includes(String(address)))

const ADDRESS = /^\/(?:(_global|_project\/[a-z0-9-]+)\/)?([a-z0-9][a-z0-9-]*)\/$/

export function addressesOf(local: string, global: string, userHome: string): Addresses {
  const roots = rootsOf(local, global, userHome)
  return {
    locate: async (address) => {
      const page = pageAt(await allPages(local, global, userHome), address)
      if (page?.gone) return { gone: page.gone }
      if (page?.unavailable) return { unavailable: page.unavailable, title: page.title }
      if (page) return { folder: page.folder, meta: page }
      const [, prefix = '', slug] = ADDRESS.exec(address) ?? []
      if (!slug) return undefined
      const candidates = await roots(prefix)
      for (const root of candidates) {
        const movedTo = (await readMeta(join(root, slug)))?.movedTo
        if (movedTo) return { movedTo }
      }
      for (const root of candidates) {
        const gone = (await trashIn(root)).find((each) => each.slug === slug)
        if (gone) return { gone }
      }
      return undefined
    },
    index: async () =>
      (await allPages(local, global, userHome)).flatMap(
        ({ addresses, title, updated, gone, unavailable }) =>
          addresses.local && !gone && !unavailable
            ? [{ address: addresses.local, title, updated }]
            : [],
      ),
  }
}

export const checkoutOf = (pagesRoot: string) => dirname(dirname(pagesRoot))
