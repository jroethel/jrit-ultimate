import type { ConversationId } from '@earendil-works/pi-durable'
import { compareUrl } from '../../lib/compare.shared.ts'
import { KINDS } from './kinds.shared.ts'
import type { Item, Kind } from './refs.ts'

export const SURFACE = 'done'
export const SELECTED = 'ext.done.selected'
export const FILTER = 'ext.done.filter'

export type Filter = 'all' | Kind
export type Selection = { id: number; open: boolean } | null

export const filters: readonly Filter[] = ['all', ...KINDS]
export const asFilter = (stored: unknown): Filter =>
  filters.find((filter) => filter === stored) ?? 'all'

export const kindWord: Record<Kind, string> = {
  landed: 'Landed',
  assessment: 'Assessment',
  artefact: 'Page',
  decision: 'Decision',
  settings: 'Settings & memory',
  closed: 'Closed',
}

export const filterWord: Record<Filter, string> = {
  all: 'All',
  landed: 'Landed',
  assessment: 'Assessments',
  artefact: 'Pages',
  decision: 'Decisions',
  settings: 'Settings & memory',
  closed: 'Closed',
}

export const emptyWord: Record<Filter, string> = {
  all: 'Nothing filed yet',
  landed: 'Nothing landed yet',
  assessment: 'No assessments yet',
  artefact: 'No pages published yet',
  decision: 'No decisions filed yet',
  settings: 'No settings or memory changes yet',
  closed: 'Nothing closed without building',
}

export const newestFirst = (items: readonly Item[]) =>
  items.toSorted((a, b) => b.at - a.at || b.id - a.id)

export const filtered = (items: readonly Item[], filter: Filter) =>
  filter === 'all' ? items : items.filter((item) => item.kind === filter)

export const unreadOf = (items: readonly Item[]) => items.filter((item) => !item.read).length

export function shown(items: readonly Item[], selected: Selection): Item | undefined {
  const id = selected?.id
  return id === undefined ? undefined : items.find((item) => item.id === id)
}

const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0)
const day = new Intl.DateTimeFormat([], { weekday: 'short', day: 'numeric', month: 'short' })
const dayWithYear = new Intl.DateTimeFormat([], {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

export function dayWord(at: number, now: number) {
  const date = new Date(dayStart(at))
  const today = new Date(dayStart(now))
  if (date.getTime() === today.getTime()) return 'Today'
  if (date.getTime() === new Date(today).setDate(today.getDate() - 1)) return 'Yesterday'
  return (date.getFullYear() === today.getFullYear() ? day : dayWithYear).format(date)
}

export type Group = { day: number; label: string; items: Item[] }

export function groupByDay(items: readonly Item[], now: number): Group[] {
  const groups: Group[] = []
  for (const item of items) {
    const start = dayStart(item.at)
    const last = groups.at(-1)
    if (last?.day === start) last.items.push(item)
    else groups.push({ day: start, label: dayWord(item.at, now), items: [item] })
  }
  return groups
}

export function httpUrl(value: string | undefined): string | undefined {
  if (!value || !URL.canParse(value)) return undefined
  const url = new URL(value)
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
}

export const overTailnet = () => location.hostname.endsWith('.ts.net')

export type Chip =
  | { type: 'url'; label: string; href: string; page: boolean }
  | { type: 'text'; label: string }
  | { type: 'commits'; count: number; href?: string }
  | { type: 'conversation'; id: ConversationId }
  | { type: 'path'; path: string; label?: string }

export function chipsOf(
  item: Item,
  repo: string | null | undefined,
  tailnet = overTailnet(),
): Chip[] {
  const chips: Chip[] = []
  const conversations = new Set<ConversationId>()
  for (const link of item.links) {
    if (link.url !== undefined) {
      const href = (tailnet ? httpUrl(link.tailnet) : undefined) ?? httpUrl(link.url)
      const page = item.kind === 'artefact' && !chips.some((chip) => chip.type === 'url')
      chips.push(
        href
          ? { type: 'url', label: link.label ?? new URL(href).host, href, page }
          : { type: 'text', label: link.label ? `${link.label}: ${link.url}` : link.url },
      )
    }
    if (link.conversation !== undefined) conversations.add(link.conversation)
    if (link.path !== undefined) chips.push({ type: 'path', path: link.path, label: link.label })
  }
  if (item.landing)
    chips.unshift({
      type: 'commits',
      count: item.landing.commits,
      ...(repo ? { href: compareUrl(repo, item.landing.base, item.landing.sha) } : {}),
    })
  if (item.conversation !== undefined) conversations.add(item.conversation)
  const pages = chips.filter((chip) => chip.type === 'url' && chip.page)
  return [
    ...pages,
    ...chips.filter((chip) => !pages.includes(chip)),
    ...[...conversations].map((id) => ({ type: 'conversation' as const, id })),
  ]
}

export const VIEW = 'ext.done.view'
export const GROUP = 'ext.done.group'
export type View = 'list' | 'board'
export type Grouping = 'kind' | 'feature' | 'read'
export const groupings: readonly Grouping[] = ['kind', 'feature', 'read']
export const groupingWord: Record<Grouping, string> = {
  kind: 'Type',
  feature: 'Feature',
  read: 'Read',
}
export const asView = (stored: unknown): View => (stored === 'board' ? 'board' : 'list')
export const asGrouping = (stored: unknown): Grouping =>
  groupings.find((grouping) => grouping === stored) ?? 'kind'

export type Column = { key: string; label: string; feature?: string; items: Item[] }

export function columnsOf(items: readonly Item[], grouping: Grouping): Column[] {
  const by = (key: (item: Item) => string | undefined) => {
    const groups = new Map<string, Item[]>()
    for (const item of items) {
      const value = key(item) ?? ''
      groups.set(value, [...(groups.get(value) ?? []), item])
    }
    return groups
  }
  if (grouping === 'kind') {
    const groups = by((item) => item.kind)
    return KINDS.filter((kind) => groups.has(kind)).map((kind) => ({
      key: kind,
      label: filterWord[kind],
      items: groups.get(kind)!,
    }))
  }
  if (grouping === 'read') {
    const groups = by((item) => (item.read ? 'read' : 'unread'))
    return (['unread', 'read'] as const)
      .filter((key) => groups.has(key))
      .map((key) => ({ key, label: key === 'read' ? 'Read' : 'Unread', items: groups.get(key)! }))
  }
  const groups = by((item) => item.feature)
  const none = groups.get('') ?? []
  groups.delete('')
  const shared = [...groups].filter(([, rows]) => rows.length > 1)
  const oneOffs = [...groups].filter(([, rows]) => rows.length === 1).flatMap(([, rows]) => rows)
  return [
    ...shared.map(([feature, rows]) => ({
      key: `feature:${feature}`,
      label: feature,
      feature,
      items: rows,
    })),
    ...(oneOffs.length ? [{ key: 'one-offs', label: 'One-offs', items: oneOffs }] : []),
    ...(none.length ? [{ key: 'no-feature', label: 'No feature', items: none }] : []),
  ]
}
