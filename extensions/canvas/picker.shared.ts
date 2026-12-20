import type { Anchor, FramePin, FromFrame, ToFrame } from './refs.ts'

export function picker() {
  const send = (message: FromFrame) => parent.postMessage(message, '*')
  let point = true
  let pins: FramePin[] = []
  let focus: number | null = null
  const layer = document.createElement('div')
  layer.setAttribute('data-canvas-layer', '')
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647'
  const hover = document.createElement('div')
  hover.style.cssText =
    'position:fixed;display:none;border:2px solid #a371f7;background:#a371f71a;border-radius:3px;pointer-events:none'
  layer.append(hover)

  const cssPath = (start: Element) => {
    const parts: string[] = []
    for (let node: Element | null = start; node && node !== document.documentElement;) {
      if (node.id && !/^\d/.test(node.id)) {
        parts.unshift(`#${CSS.escape(node.id)}`)
        break
      }
      const tag = node.tagName.toLowerCase()
      const same = node.parentElement
        ? [...node.parentElement.children].filter((child) => child.tagName === node!.tagName)
        : []
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag)
      node = node.parentElement
    }
    return parts.join(' > ')
  }
  const labelOf = (element: Element) =>
    element
      .closest('[data-node-label]:not([data-node-label=""])')
      ?.getAttribute('data-node-label') ?? undefined
  const target = (element: Element) =>
    element.closest('[data-node-label]:not([data-node-label=""])') ??
    element.closest('[data-source-line]') ??
    element
  const lineOf = (element: Element) => {
    const line = Number(element.closest('[data-source-line]')?.getAttribute('data-source-line'))
    return Number.isSafeInteger(line) && line > 0 ? line : undefined
  }
  const words = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim()
  const anchorOf = (element: Element, quote?: string): Anchor => ({
    kind: quote ? 'text' : 'element',
    selector: cssPath(element),
    quote: quote ?? (words(element.textContent).slice(0, 200) || undefined),
    label: labelOf(element),
    line: lineOf(element),
    tag: element.tagName.toLowerCase(),
  })

  const findText = (quote: string) => {
    const needle = words(quote).slice(0, 80)
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
    let found: Element | null = null
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node as Element
      if (found && !found.contains(element)) break
      if (element.closest('[data-canvas-layer]') || element.matches('script,style')) continue
      if (words(element.textContent).includes(needle)) found = element
    }
    return found
  }
  const locate = (anchor: Anchor): Element | null => {
    if (anchor.label) {
      const node = document.querySelector(`[data-node-label="${CSS.escape(anchor.label)}"]`)
      if (node) return node
    }
    if (anchor.selector && CSS.supports(`selector(${anchor.selector})`)) {
      const node = document.querySelector(anchor.selector)
      if (node && (!anchor.quote || words(node.textContent).includes(words(anchor.quote))))
        return node
    }
    if (anchor.quote) {
      const node = findText(anchor.quote)
      if (node) return node
    }
    if (anchor.line) return document.querySelector(`[data-source-line="${anchor.line}"]`)
    return null
  }

  const markers = new Map<number, { badge: HTMLElement; ring: HTMLElement }>()
  const draw = () => {
    for (const { badge, ring } of markers.values()) {
      badge.remove()
      ring.remove()
    }
    markers.clear()
    for (const pin of pins) {
      const color = pin.by === 'agent' ? '#2f9e8f' : '#a371f7'
      const badge = document.createElement('button')
      badge.textContent = String(pin.n)
      badge.title = `Pin ${pin.n}${pin.by === 'agent' ? ' (agent)' : ''}`
      badge.style.cssText = `position:fixed;pointer-events:auto;cursor:pointer;min-width:22px;height:22px;padding:0 6px;border-radius:11px 11px 11px 3px;border:2px solid #fff;background:${color};color:#fff;font:600 12px/18px ui-monospace,monospace;box-shadow:0 1px 4px #0006;${pin.draft ? 'border-style:dashed;' : ''}`
      badge.addEventListener('click', (event) => {
        event.stopPropagation()
        event.preventDefault()
        send({ canvas: 'select', n: pin.n })
      })
      const ring = document.createElement('div')
      ring.style.cssText = `position:fixed;pointer-events:none;border:2px solid ${color};border-radius:4px;background:${color}14`
      layer.append(ring, badge)
      markers.set(pin.n, { badge, ring })
    }
  }
  const place = () => {
    for (const pin of pins) {
      const marker = markers.get(pin.n)
      if (!marker) continue
      const element = locate(pin.anchor)
      const rect = element?.getBoundingClientRect()
      const shown = !!rect && rect.bottom > 0 && rect.top < innerHeight
      marker.badge.style.display = shown ? '' : 'none'
      marker.ring.style.display = shown && (focus === pin.n || pin.draft) ? '' : 'none'
      marker.ring.style.opacity = focus === pin.n ? '1' : '0.45'
      if (!rect) continue
      marker.badge.style.left = `${Math.max(2, rect.left - 12)}px`
      marker.badge.style.top = `${Math.max(2, rect.top - 12)}px`
      Object.assign(marker.ring.style, {
        left: `${rect.left - 3}px`,
        top: `${rect.top - 3}px`,
        width: `${rect.width + 6}px`,
        height: `${rect.height + 6}px`,
      })
    }
    requestAnimationFrame(place)
  }

  addEventListener('message', (event: MessageEvent<ToFrame>) => {
    if (event.source !== parent || !event.data || typeof event.data !== 'object') return
    const data = event.data
    if (data.canvas === 'point') {
      point = data.on
      hover.style.display = 'none'
      document.documentElement.style.cursor = point ? 'crosshair' : ''
    }
    if (data.canvas === 'pins') {
      pins = data.pins
      draw()
    }
    if (data.canvas === 'focus') {
      focus = data.n
      const pin = pins.find((found) => found.n === data.n)
      if (pin && data.scroll)
        locate(pin.anchor)?.scrollIntoView({
          block: 'center',
          behavior: 'smooth',
        })
    }
  })
  document.addEventListener(
    'mousemove',
    (event) => {
      if (!point) return
      const element = document.elementFromPoint(event.clientX, event.clientY)
      if (!element || element.closest('[data-canvas-layer]')) return
      const rect = target(element).getBoundingClientRect()
      Object.assign(hover.style, {
        display: 'block',
        left: `${rect.left - 2}px`,
        top: `${rect.top - 2}px`,
        width: `${rect.width + 4}px`,
        height: `${rect.height + 4}px`,
      })
    },
    true,
  )
  let selected = false
  document.addEventListener('mousedown', () => (selected = false), true)
  document.addEventListener(
    'mouseup',
    () => {
      const selection = getSelection()
      const quote = selection && !selection.isCollapsed ? words(selection.toString()) : ''
      if (!point || !quote || !selection) return
      const node = selection.getRangeAt(0).commonAncestorContainer
      const element = node instanceof Element ? node : node.parentElement
      if (element)
        send({
          canvas: 'pick',
          anchor: anchorOf(element, quote.slice(0, 400)),
        })
      selection.removeAllRanges()
      selected = true
    },
    true,
  )
  document.addEventListener(
    'click',
    (event) => {
      if (!point || (event.target as Element).closest?.('[data-canvas-layer]')) return
      event.preventDefault()
      event.stopPropagation()
      if (selected) {
        selected = false
        return
      }
      const element = document.elementFromPoint(event.clientX, event.clientY)
      if (element) send({ canvas: 'pick', anchor: anchorOf(target(element)) })
    },
    true,
  )
  addEventListener('DOMContentLoaded', () => {
    document.body.append(layer)
    document.documentElement.style.cursor = 'crosshair'
    requestAnimationFrame(place)
  })
}
