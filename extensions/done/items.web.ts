import type { ConversationId } from '@earendil-works/pi-durable'
import { compareUrl } from '../../lib/compare.shared.ts'
import { KINDS } from './kinds.shared.ts'
import { local, messageKey } from './origin.shared.ts'
import type { Item, Kind } from './refs.ts'

export const SURFACE = 'done'
export const SELECTED = 'ext.done.selected'
export const FILTER = 'ext.done.filter'
export const UNREAD = 'ext.done.unread'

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
  moved: 'Moved',
}

export const filterWord: Record<Filter, string> = {
  all: 'All',
  landed: 'Landed',
  assessment: 'Assessments',
  artefact: 'Pages',
  decision: 'Decisions',
  settings: 'Settings & memory',
  closed: 'Closed',
  moved: 'Moved',
}

export const emptyWord: Record<Filter, string> = {
  all: 'Nothing filed yet',
  landed: 'Nothing landed yet',
  assessment: 'No assessments yet',
  artefact: 'No pages published yet',
  decision: 'No decisions filed yet',
  settings: 'No settings or memory changes yet',
  closed: 'Nothing closed without building',
  moved: 'No to-dos moved to other projects yet',
}

export const newestFirst = (items: readonly Item[]) =>
  items.toSorted((a, b) => b.at - a.at || b.id - a.id)

export const filtered = (items: readonly Item[], filter: Filter) =>
  filter === 'all' ? items : items.filter((item) => item.kind === filter)

const haystack = (item: Item) =>
  [
    item.title,
    item.gist,
    item.text,
    item.feature,
    ...(item.origin?.quotes ?? []).map((quote) => quote.excerpt),
  ]
    .join('\n')
    .toLowerCase()

export function searched(items: readonly Item[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length
    ? items.filter((item) => words.every((word) => haystack(item).includes(word)))
    : items
}

export const unreadOf = (items: readonly Item[]) => items.filter((item) => !item.read).length

export const unreadOnly = (items: readonly Item[], on: boolean) =>
  on ? items.filter((item) => !item.read) : items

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

export type Said = { key: string; at?: number; excerpts: string[]; items: Item[] }

const saidBy = (item: Item) => item.origin?.quotes.find(local) ?? item.origin?.quotes[0]

export function excerptOf(item: Item) {
  const first = saidBy(item)
  return (item.origin?.quotes ?? [])
    .filter((quote) => first && messageKey(quote) === messageKey(first))
    .map((quote) => quote.excerpt)
    .join(' … ')
}

export function groupByMessage(items: readonly Item[]): Said[] {
  const groups = new Map<string, Said>()
  for (const item of items) {
    const quote = saidBy(item)
    const key = quote ? messageKey(quote) : ''
    const group = groups.get(key) ?? { key, at: quote?.at, excerpts: [], items: [] }
    const excerpt = excerptOf(item)
    if (excerpt && !group.excerpts.includes(excerpt)) group.excerpts.push(excerpt)
    group.items.push(item)
    groups.set(key, group)
  }
  const none = groups.get('')
  groups.delete('')
  const newest = (said: Said) => said.at ?? said.items[0].at
  return [
    ...[...groups.values()].toSorted((a, b) => newest(b) - newest(a)),
    ...(none ? [none] : []),
  ]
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
export const LIST_GROUP = 'ext.done.listGroup'
export type ListGrouping = 'date' | 'message'
export const asListGrouping = (stored: unknown): ListGrouping =>
  stored === 'message' ? 'message' : 'date'
export type Grouping = 'kind' | 'feature' | 'read' | 'message' | 'time'
export const groupings: readonly Grouping[] = ['time', 'feature', 'message', 'read', 'kind']
export const groupingWord: Record<Grouping, string> = {
  kind: 'Type',
  feature: 'Feature',
  read: 'Read',
  message: 'Message',
  time: 'Date',
}
export const LAYOUT = 'ext.done.boardLayout'
export type Layout = 'columns' | 'rows'
export const asLayout = (stored: unknown): Layout => (stored === 'rows' ? 'rows' : 'columns')
export const asView = (stored: unknown): View => (stored === 'board' ? 'board' : 'list')
export const asGrouping = (stored: unknown): Grouping =>
  groupings.find((grouping) => grouping === stored) ?? 'kind'

export type Column = {
  key: string
  label: string
  feature?: string
  said?: Said
  quoted?: boolean
  items: Item[]
}

export function columnsOf(items: readonly Item[], grouping: Grouping, now: number): Column[] {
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
  if (grouping === 'time')
    return groupByDay(items, now).map((group) => ({
      key: `day:${group.day}`,
      label: group.label,
      items: group.items,
    }))
  if (grouping === 'read') {
    const groups = by((item) => (item.read ? 'read' : 'unread'))
    return (['unread', 'read'] as const)
      .filter((key) => groups.has(key))
      .map((key) => ({ key, label: key === 'read' ? 'Read' : 'Unread', items: groups.get(key)! }))
  }
  if (grouping === 'message') {
    const said = groupByMessage(items)
    const single = said.filter((group) => group.key && group.items.length === 1)
    return [
      ...(single.length
        ? [
            {
              key: 'one-row',
              label: 'One-offs',
              quoted: true,
              items: single.flatMap((group) => group.items),
            },
          ]
        : []),
      ...said
        .filter((group) => !group.key || group.items.length > 1)
        .map((group) => ({
          key: `message:${group.key}`,
          label: group.key ? `You said: ${group.excerpts[0]}` : 'Origin not recorded',
          said: group,
          quoted: group.excerpts.length > 1,
          items: group.items,
        })),
    ]
  }
  const groups = by((item) => item.feature)
  const none = groups.get('') ?? []
  groups.delete('')
  const shared = [...groups].filter(([, rows]) => rows.length > 1)
  const oneOffs = [...groups].filter(([, rows]) => rows.length === 1).flatMap(([, rows]) => rows)
  return [
    ...(oneOffs.length ? [{ key: 'one-offs', label: 'One-offs', items: oneOffs }] : []),
    ...shared.map(([feature, rows]) => ({
      key: `feature:${feature}`,
      label: feature,
      feature,
      items: rows,
    })),
    ...(none.length ? [{ key: 'no-feature', label: 'No feature', items: none }] : []),
  ]
}
