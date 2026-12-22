import { partOf, parts, selectorOf } from './parts.shared.ts'
import type { Part } from './parts.shared.ts'

export type Target = { part: Part; element: Element; owner?: Part }
export type Spot = { element: Element; label?: string }
export type Found = { path: Target[]; level: number; spot?: Spot }

const EDGE_REACH_PX = { left: 8, top: 5 }
const OPPOSITE = { left: 'right', top: 'bottom' }
const LABEL_CHARS = 40
const COVERS_ITS_PART = 0.6
const CONTROLS =
  'button, a, input, textarea, select, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="menuitem"], [role="option"]'

const areas = parts.filter((part) => !part.edge)
const edges = parts
  .filter((part) => part.edge)
  .map((part) => [part, part.of!.map((key) => selectorOf(partOf(key)!)).join(', ')] as const)
const matching = areas.map((part) => [part, selectorOf(part)] as const)
const partAt = (element: Element) => matching.find(([, selector]) => element.matches(selector))?.[0]

function standsOut(element: Element, edge: 'left' | 'top') {
  const style = getComputedStyle(element)
  const width = (side: string) => parseFloat(style.getPropertyValue(`border-${side}-width`))
  return width(edge) > width(OPPOSITE[edge])
}

function pathFrom(start: Element | null) {
  const path: Target[] = []
  for (let element = start; element; element = element.parentElement) {
    const part = partAt(element)
    if (!part || (part.surface && path.some((target) => target.part === part))) continue
    for (const [edge, owners] of edges)
      if (element.matches(owners) && standsOut(element, edge.edge!))
        path.push({ part: edge, element, owner: part })
    path.push({ part, element })
  }
  return path
}

const smallestArea = (path: Target[]) => path.findIndex((target) => !target.owner)
const areaOf = ({ width, height }: DOMRect) => width * height

function hasBox(element: Element) {
  const { backgroundColor, borderTopWidth, borderLeftWidth } = getComputedStyle(element)
  const filled = !/^(transparent|rgba\(.*, 0\)|)$/.test(backgroundColor)
  return filled || parseFloat(borderTopWidth) > 0 || parseFloat(borderLeftWidth) > 0
}

function spokenText(node: Node): string {
  if (node instanceof Element) {
    if (node.ariaHidden === 'true') return ''
    if (node.ariaLabel) return node.ariaLabel
  }
  const text = node instanceof Text ? node.data : [...node.childNodes].map(spokenText).join(' ')
  return text.replace(/\s+/g, ' ').trim()
}

const clipped = (text: string) =>
  text.length > LABEL_CHARS ? `${text.slice(0, LABEL_CHARS)}…` : text

function spotIn(hit: Element, { part, element: whole }: Target): Spot | undefined {
  const limit = COVERS_ITS_PART * areaOf(whole.getBoundingClientRect())
  const inside = (element: Element) =>
    element !== whole && whole.contains(element) && areaOf(element.getBoundingClientRect()) < limit
  const control = hit.closest(CONTROLS)
  if (control && inside(control))
    return { element: control, label: clipped(spokenText(control)) || undefined }
  let element: Element | null = hit
  while (element && inside(element) && !hasBox(element)) element = element.parentElement
  if (element && inside(element)) return { element }
  return part.surface && inside(hit) ? { element: hit } : undefined
}

const under = (x: number, y: number, sheet: Element) =>
  document.elementsFromPoint(x, y).find((element) => !sheet.contains(element))

export function findAt(x: number, y: number, sheet: Element): Found | undefined {
  const hit = under(x, y, sheet)
  const path = pathFrom(hit ?? null)
  if (!hit || !path.length) return undefined
  const edge = path.findIndex(({ part, element }) => {
    if (!part.edge) return false
    const from = (part.edge === 'top' ? y : x) - element.getBoundingClientRect()[part.edge]
    return from >= 0 && from <= EDGE_REACH_PX[part.edge]
  })
  if (edge >= 0) return { path, level: edge }
  const level = smallestArea(path)
  return { path, level, spot: spotIn(hit, path[level]) }
}

export function neighbour(from: Element | undefined, step: 1 | -1, sheet: Element) {
  const reachable = (element: Element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect()
    const x = (Math.max(left, 0) + Math.min(right, innerWidth)) / 2
    const y = (Math.max(top, 0) + Math.min(bottom, innerHeight)) / 2
    return element.contains(under(x, y, sheet) ?? null)
  }
  const all = [
    ...document.querySelectorAll(matching.map(([, selector]) => selector).join(', ')),
  ].filter((element) => element === from || reachable(element))
  const at = from ? all.indexOf(from) : -1
  const next = all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length]
  const path = pathFrom(next ?? null)
  return path.length ? { path, level: smallestArea(path) } : undefined
}

export function scrollUnder(event: WheelEvent, sheet: Element) {
  const hit = under(event.clientX, event.clientY, sheet)
  hit?.dispatchEvent(new WheelEvent('wheel', event))
  for (let element = hit; element; element = element.parentElement ?? undefined) {
    const { scrollTop, scrollLeft } = element
    if (!/auto|scroll/.test(getComputedStyle(element).overflow)) continue
    element.scrollBy({ left: event.deltaX, top: event.deltaY, behavior: 'instant' })
    if (element.scrollTop !== scrollTop || element.scrollLeft !== scrollLeft) return
  }
}
