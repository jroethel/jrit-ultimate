import { join } from 'node:path'
import { ignoring, isExitCode, meansNone } from '../../lib/errors.shared.ts'
import { git } from '../../lib/git.ts'
import { copyInto, holdsNoCopy, occupied, writeRef, writeStub } from './files.ts'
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
}

export const isScope = (scope: unknown): scope is Scope => SCOPES.includes(scope as Scope)

export function fieldsOf(page: Page) {
  const {
    pages: _pages,
    movedTo: _moved,
    updated: _updated,
    stamp: _stamp,
    renewed: _renewed,
    broken: _broken,
    gone: _gone,
    ref: _ref,
    id: _id,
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
  const page = pageAt(await allPages(at.root, at.global, at.userHome), path)
  if (!page) throw new Error(`No page at ${String(path)}; list the pages to see where it is.`)
  if (page.gone)
    throw new Error(`${page.title} is in the trash; restore it from the Artifacts tab first.`)
  if (page.unavailable) throw new Error(`${page.title} is not on this machine: ${page.unavailable}`)
  return page
}

export async function refuseTaken(
  at: Pick<Places, 'root' | 'global' | 'userHome'>,
  slug: string,
  own: { id: string; folder: string },
  targets: { scope: Scope; root: string; key?: string }[],
) {
  const pages = await allPages(at.root, at.global, at.userHome)
  for (const { scope, root, key } of targets) {
    const holder = pageAt(pages, `${prefixOf(scope, key)}/${slug}/`)
    const another = holder && holder.id !== own.id ? holder : undefined
    if (another?.gone && another.gone.gone.until > Date.now())
      throw new Error(
        `${slug} in ${scope} belongs to "${another.title}", which is in the trash and can still be restored; restore it from the Artifacts tab, use another slug for this one, or leave ${scope} out.`,
      )
    const heldByAnother = another && !another.gone
    if (heldByAnother || (join(root, slug) !== own.folder && (await occupied(root, slug))))
      throw new Error(
        `${slug} in ${scope} is already another page${holder ? ` ("${holder.title}", which exists in ${holder.scope})` : ''}; publish that one again with its own scope, use another slug for this one, or leave ${scope} out.`,
      )
  }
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
  await refuseTaken(
    at,
    page.slug,
    page,
    touched.map((scope) => ({ scope, root: places[scope], key: places.key })),
  )
  const commit = await committing(
    at,
    touched.map((scope) => places[scope]),
    page.slug,
    `artifacts: ${page.slug} now exists in ${to}`,
  )
  await copyInto(
    places[to],
    page.folder,
    page.slug,
    {
      ...fieldsOf(page),
      scope: to,
      ...(places.repo && { repo: places.repo }),
      ...(page.stamp && { stamp: page.stamp }),
    },
    undefined,
    holdsNoCopy,
  )
  const ref = await refTo(to, page.slug, { local: at.root, repo: places.repo })
  for (const scope of touched.filter((listed) => listed !== to))
    await writeRef(
      places[scope],
      scope,
      page.slug,
      page.title,
      ref,
      (old) => holdsNoCopy(old) || (scope === page.scope && old.updated === page.updated),
    )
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
  await refuseTaken(
    at,
    page.slug,
    page,
    changed
      .filter((scope) => wanted.includes(scope))
      .map((scope) => ({ scope, root: places[scope], key: places.key })),
  )
  const commit = await committing(
    at,
    changed.map((scope) => places[scope]),
    page.slug,
    `artifacts: ${page.slug} available in ${wanted.join(', ')}`,
  )
  const ref = await refTo(page.scope, page.slug, { local: at.root, repo: places.repo })
  for (const scope of changed)
    if (wanted.includes(scope)) await writeRef(places[scope], scope, page.slug, page.title, ref)
    else
      await writeStub(places[scope], page.slug, {
        title: page.title,
        pages: [],
        movedTo: page.path,
      })
  await commit()
  return { path: page.path }
}
