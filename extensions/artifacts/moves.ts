import { join } from 'node:path'
import { ignoring, isExitCode, meansNone } from '../../lib/errors.shared.ts'
import { git } from '../../lib/git.ts'
import { copyInto, readMeta, writeStub } from './files.ts'
import {
  allPages,
  checkoutOf,
  pageAt,
  pagesIn,
  prefixOf,
  readProjects,
  refTo,
  register,
  repoOf,
  SCOPES,
} from './scopes.ts'
import type { Page } from './scopes.ts'
import type { Scope } from './refs.ts'

export type Places = {
  root: string
  global: string
  userHome: string
  projectRoot: string
  machine: string
}

export const isScope = (scope: unknown): scope is Scope => SCOPES.includes(scope as Scope)

export function fieldsOf(page: Page) {
  const {
    pages: _pages,
    movedTo: _moved,
    updated: _updated,
    stamp: _stamp,
    ref: _ref,
    slug: _slug,
    path: _path,
    folder: _folder,
    projectKey: _key,
    available: _available,
    addresses: _addresses,
    places: _places,
    served: _served,
    unavailable: _unavailable,
    ...fields
  } = page
  return fields
}

async function reachable(at: Places, path: unknown) {
  const page = pageAt(await allPages(at.root, at.global, at.userHome, at.machine), path)
  if (!page) throw new Error(`No page at ${String(path)}; list the pages to see where it is.`)
  if (page.unavailable) throw new Error(`${page.title} is not on this machine: ${page.unavailable}`)
  return page
}

async function placesOf(at: Places, page: Page, scopes: Scope[]) {
  const project =
    page.places.project && page.projectKey
      ? {
          key: page.projectKey,
          repo: repoOf(await readProjects(at.root), page.projectKey),
          place: page.places.project,
        }
      : scopes.includes('project')
        ? { ...(await register(at.root, at.projectRoot)), place: pagesIn(at.projectRoot) }
        : undefined
  const places: Record<Scope, string> = {
    local: at.root,
    global: at.global,
    project: project?.place ?? pagesIn(at.projectRoot),
  }
  return { ...places, key: project?.key, repo: project?.repo ?? '' }
}

export async function onBranch(checkout: string) {
  const outside = `leave project out of scope and available, or set artifacts.defaultScope and artifacts.defaultAvailable in ${checkout}/.ultimate/settings.json`
  if (!(await git(checkout, 'rev-parse', '--git-dir').catch(meansNone)))
    throw new Error(
      `${checkout} is not a Git repository, so a project artifact has nowhere to be committed; ${outside}.`,
    )
  const branch = await git(checkout, 'symbolic-ref', '--quiet', '--short', 'HEAD').catch(
    ignoring(isExitCode(1)),
  )
  if (!branch)
    throw new Error(
      `${checkout} is on a detached HEAD, where a project artifact cannot be committed; publish from a branch's checkout, or ${outside}.`,
    )
}

export async function commitIn(checkout: string, slug: string, message: string) {
  const path = join('.ultimate/artifacts', slug)
  await git(checkout, 'add', '--all', '--', path)
  if (await git(checkout, 'diff', '--cached', '--name-only', '--', path))
    await git(checkout, 'commit', '--quiet', '-m', message, '--', path)
}

async function committing(at: Places, places: string[], slug: string, message: string) {
  const checkouts = [
    ...new Set(places.filter((place) => place !== at.root && place !== at.global).map(checkoutOf)),
  ]
  for (const checkout of checkouts) await onBranch(checkout)
  return async () => {
    for (const checkout of checkouts) await commitIn(checkout, slug, message)
  }
}

export async function movePage(at: Places, path: unknown, to: unknown) {
  if (!isScope(to)) throw new Error(`move takes {path, to} with to one of ${SCOPES.join(', ')}.`)
  const page = await reachable(at, path)
  if (page.scope === to) return { path: page.path }
  const places = await placesOf(at, page, [...page.available, to])
  const touched = [...new Set([...page.available, to])]
  for (const scope of touched)
    if (
      join(places[scope], page.slug) !== page.folder &&
      (await readMeta(join(places[scope], page.slug)))?.pages.length
    )
      throw new Error(
        `${scope} already has its own page ${page.slug}; move or rename that one first, or publish this one under another slug.`,
      )
  const commit = await committing(
    at,
    touched.map((scope) => places[scope]),
    page.slug,
    `artifacts: ${page.slug} now exists in ${to}`,
  )
  await copyInto(places[to], page.folder, page.slug, {
    ...fieldsOf(page),
    scope: to,
    ...(places.repo && { repo: places.repo }),
    ...(page.stamp && { stamp: page.stamp }),
  })
  const ref = refTo(to, page.slug, places.repo, at.machine)
  for (const scope of touched.filter((listed) => listed !== to))
    await writeStub(places[scope], page.slug, { title: page.title, pages: [], ref })
  await commit()
  return { path: `${prefixOf(to, places.key)}/${page.slug}/` }
}

export async function setAvailable(at: Places, path: unknown, wanted: unknown) {
  if (!Array.isArray(wanted) || !wanted.every(isScope))
    throw new Error(`available takes {path, in} with in a list of ${SCOPES.join(', ')}.`)
  const page = await reachable(at, path)
  if (!wanted.includes(page.scope))
    throw new Error(
      `${page.title} exists in ${page.scope}, so it stays available there; move it first.`,
    )
  const changed = SCOPES.filter(
    (scope) => scope !== page.scope && wanted.includes(scope) !== page.available.includes(scope),
  )
  const places = await placesOf(at, page, [page.scope, ...changed])
  for (const scope of changed)
    if (wanted.includes(scope) && (await readMeta(join(places[scope], page.slug)))?.pages.length)
      throw new Error(
        `${scope} already has its own page ${page.slug}; publish this one under another slug.`,
      )
  const commit = await committing(
    at,
    changed.map((scope) => places[scope]),
    page.slug,
    `artifacts: ${page.slug} available in ${wanted.join(', ')}`,
  )
  const ref = refTo(page.scope, page.slug, places.repo, at.machine)
  for (const scope of changed)
    await writeStub(
      places[scope],
      page.slug,
      wanted.includes(scope)
        ? { title: page.title, pages: [], ref }
        : { title: page.title, pages: [], movedTo: page.path },
    )
  await commit()
  return { path: page.path }
}
