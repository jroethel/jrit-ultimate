import type { ArtifactPage, Scope } from '../artifacts/refs.ts'
import { dayWord } from './items.web.ts'
import type { Item } from './refs.ts'

export const ARTIFACTS = 'artifacts'
export const ART_SELECTED = 'ext.done.artifacts.selected'
export const ART_SCOPE = 'ext.done.artifacts.scope'
export const ART_UNREAD = 'ext.done.artifacts.unread'
export const ART_VIEW = 'ext.done.artifacts.view'
export const ART_GROUP = 'ext.done.artifacts.group'
export const ART_LAYOUT = 'ext.done.artifacts.layout'

export type Artifact = ArtifactPage & { at: number; read: boolean; row?: number }
export type ScopeFilter = 'all' | Scope
export type ArtGrouping = 'time' | 'project' | 'scope' | 'conversation'

export const scopes: readonly Scope[] = ['project', 'local', 'global']
export const scopeFilters: readonly ScopeFilter[] = ['all', ...scopes]
export const asScope = (stored: unknown): ScopeFilter =>
  scopeFilters.find((scope) => scope === stored) ?? 'all'
export const scopeWord: Record<ScopeFilter, string> = {
  all: 'All',
  global: 'Global',
  local: 'Local',
  project: 'Project',
}
export const scopeHint: Record<Scope, string> = {
  global: 'Listed under Global on this machine. Only “Exists in: Global” sends a page',
  local: 'On this machine only',
  project: "In the project's repository",
}
export const existsHint: Record<Scope, string> = {
  global: 'Stored in the global folder, sent to your other machines that sync it',
  local: 'Stored on this machine only',
  project: "Stored in the project's repository, committed with it",
}
export const artGroupings: readonly ArtGrouping[] = ['time', 'conversation', 'project', 'scope']
export const artGroupingWord: Record<ArtGrouping, string> = {
  time: 'Date',
  conversation: 'Conversation',
  project: 'Project',
  scope: 'Scope',
}
export const asArtGrouping = (stored: unknown): ArtGrouping =>
  artGroupings.find((grouping) => grouping === stored) ?? 'time'

export const keyOf = (page: ArtifactPage) => page.path

export const isAt = (page: ArtifactPage, address: string | undefined) =>
  address !== undefined &&
  (page.path === address || Object.values(page.addresses).includes(address))

export const availableWords = (page: ArtifactPage) =>
  scopes.filter((scope) => page.available.includes(scope)).map((scope) => scopeWord[scope])

export function artifactsOf(pages: readonly ArtifactPage[], items: readonly Item[]): Artifact[] {
  const rows = new Map<string, Item>()
  for (const item of items)
    if (item.kind === 'artefact' && item.slug && !rows.has(item.slug)) rows.set(item.slug, item)
  return pages
    .map((page) => {
      const row = rows.get(page.slug)
      return {
        ...page,
        at: page.updated ?? row?.at ?? 0,
        read: row?.read ?? true,
        ...(row && { row: row.id }),
      }
    })
    .toSorted((a, b) => b.at - a.at || a.title.localeCompare(b.title))
}

const haystack = (page: Artifact) =>
  [page.title, page.slug, page.project, page.scope, ...page.pages].join('\n').toLowerCase()

export function searchedArtifacts(pages: readonly Artifact[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length
    ? pages.filter((page) => words.every((word) => haystack(page).includes(word)))
    : pages
}

export const inScope = (pages: readonly Artifact[], scope: ScopeFilter) =>
  scope === 'all' ? pages : pages.filter((page) => page.available.includes(scope))

const SOON_DAYS = 7

export function expiryOf(page: ArtifactPage, now: number) {
  if (page.expires === undefined) return undefined
  const days = Math.ceil((page.expires - now) / 864e5)
  if (days > SOON_DAYS) return { soon: false, when: dayWord(page.expires, now) }
  return { soon: true, when: days <= 1 ? 'within a day' : `in ${days} days` }
}

export type ArtGroup = { key: string; label: string; items: Artifact[] }

const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0)

export function groupArtifacts(
  pages: readonly Artifact[],
  grouping: ArtGrouping,
  now: number,
): ArtGroup[] {
  const label = (page: Artifact) => {
    if (grouping === 'time') return page.at ? dayWord(page.at, now) : 'Date not recorded'
    if (grouping === 'scope') return scopeWord[page.scope]
    if (grouping === 'project') return page.project ?? 'Project not recorded'
    return page.conversation ? `#${page.conversation}` : 'Conversation not recorded'
  }
  const key = (page: Artifact) =>
    grouping === 'time' ? String(page.at ? dayStart(page.at) : 0) : label(page)
  const groups = new Map<string, ArtGroup>()
  for (const page of pages) {
    const group = groups.get(key(page)) ?? { key: key(page), label: label(page), items: [] }
    group.items.push(page)
    groups.set(group.key, group)
  }
  const list = [...groups.values()]
  if (grouping === 'scope')
    return scopes.flatMap((scope) => list.filter((group) => group.label === scopeWord[scope]))
  if (grouping === 'time') return list
  return list.toSorted((a, b) => b.items[0].at - a.items[0].at)
}
