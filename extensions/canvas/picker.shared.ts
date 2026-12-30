import type { Anchor, Box, FramePin, FromFrame, ToFrame } from './refs.ts'

export function picker(scheme: 'dark' | 'light') {
  const themed = (query: string) =>
    query.replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/g, (_, want: string) =>
      want === scheme ? '(min-width: 0px)' : '(max-width: -1px)',
    )
  const nativeMatch = matchMedia.bind(window)
  window.matchMedia = (query: string) => nativeMatch(themed(query))
  const theme = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule && rule.media.mediaText.includes('prefers-color-scheme'))
        rule.media.mediaText = themed(rule.media.mediaText)
      if (rule instanceof CSSGroupingRule) theme(rule.cssRules)
      if (rule instanceof CSSImportRule) themeSheet(rule.styleSheet)
    }
  }
  const themeSheet = (sheet: CSSStyleSheet | null) => {
    if (sheet && (!sheet.href || sheet.href.startsWith('data:'))) theme(sheet.cssRules)
  }
  const themeAll = () => {
    document.documentElement.style.colorScheme = scheme
    for (const sheet of document.styleSheets) themeSheet(sheet)
  }
  const send = (message: FromFrame) => parent.postMessage(message, '*')
  const YOU = '#8b5cf6'
  const AGENT = '#14b8a6'
  let pins: FramePin[] = []
  let focus: number | null = null
  let active: Anchor | null = null
  let lastActive = ''
  const layer = document.createElement('div')
  layer.setAttribute('data-canvas-layer', '')
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647'
  const style = document.createElement('style')
  style.textContent = `
[data-canvas-mark]{outline:2px solid var(--canvas-mark);outline-offset:3px;border-radius:2px}
[data-canvas-mark][data-canvas-focus]{outline-width:3px;box-shadow:0 0 0 6px color-mix(in srgb,var(--canvas-mark) 22%,transparent)}
[data-canvas-hover]{outline:2px dashed ${YOU};outline-offset:3px;cursor:copy}
svg [data-canvas-mark],svg [data-canvas-hover]{outline:none;filter:drop-shadow(0 0 1.5px var(--canvas-mark,${YOU})) drop-shadow(0 0 3px var(--canvas-mark,${YOU}))}
::highlight(canvas-you){background:color-mix(in srgb,${YOU} 30%,transparent)}
::highlight(canvas-agent){background:color-mix(in srgb,${AGENT} 32%,transparent)}
::highlight(canvas-focus){background:color-mix(in srgb,${YOU} 55%,transparent)}`

  const words = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim()
  const boxOf = (rect: DOMRect): Box => ({
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  })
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
  const NODE = '[data-node-label]:not([data-node-label=""])'
  const target = (element: Element) =>
    element.closest(NODE) ??
    element.closest('img,svg,figure,table,pre,button,a,li,h1,h2,h3,h4,h5,h6,p,blockquote') ??
    element
  const lineOf = (element: Element) => {
    const line = Number(element.closest('[data-source-line]')?.getAttribute('data-source-line'))
    return Number.isSafeInteger(line) && line > 0 ? line : undefined
  }
  const anchorOf = (element: Element, quote?: string): Anchor => ({
    kind: quote ? 'text' : 'element',
    selector: cssPath(element),
    quote: quote ?? (words(element.textContent).slice(0, 200) || undefined),
    label: element.closest(NODE)?.getAttribute('data-node-label') ?? undefined,
    line: lineOf(element),
    tag: element.tagName.toLowerCase(),
  })

  const ours = (node: Node) =>
    !!(node instanceof Element ? node : node.parentElement)?.closest(
      '[data-canvas-layer],script,style',
    )
  const findText = (quote: string) => {
    const needle = words(quote).slice(0, 80)
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
    let found: Element | null = null
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (found && !found.contains(node)) break
      if (ours(node)) continue
      if (words(node.textContent).includes(needle)) found = node as Element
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
  const rangeIn = (element: Element, quote: string) => {
    const spots: [Text, number][] = []
    let flat = ''
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null)
      for (let i = 0; i < node.data.length; i++) {
        const space = /\s/.test(node.data[i])
        if (space && (flat.endsWith(' ') || !flat)) continue
        flat += space ? ' ' : node.data[i]
        spots.push([node, i])
      }
    const at = flat.indexOf(words(quote))
    if (at < 0) return null
    const end = spots[at + words(quote).length - 1]
    const range = document.createRange()
    range.setStart(spots[at][0], spots[at][1])
    range.setEnd(end[0], end[1] + 1)
    return range
  }
  const spotOf = (pin: { anchor: Anchor }) => {
    const element = locate(pin.anchor)
    if (!element) return null
    const range =
      pin.anchor.kind === 'text' && pin.anchor.quote ? rangeIn(element, pin.anchor.quote) : null
    return { element, range }
  }

  const badges = new Map<number, HTMLElement>()
  const draw = () => {
    for (const badge of badges.values()) badge.remove()
    badges.clear()
    for (const marked of document.querySelectorAll('[data-canvas-mark]')) {
      marked.removeAttribute('data-canvas-mark')
      marked.removeAttribute('data-canvas-focus')
      ;(marked as HTMLElement).style?.removeProperty('--canvas-mark')
    }
    const highlights = { you: new Highlight(), agent: new Highlight(), focus: new Highlight() }
    for (const pin of pins) {
      if (pin.anchor.kind === 'page') continue
      const spot = spotOf(pin)
      if (!spot) continue
      const color = pin.by === 'agent' ? AGENT : YOU
      if (spot.range)
        highlights[focus === pin.n ? 'focus' : pin.by === 'agent' ? 'agent' : 'you'].add(spot.range)
      else {
        spot.element.setAttribute('data-canvas-mark', pin.by)
        ;(spot.element as HTMLElement).style.setProperty('--canvas-mark', color)
        if (focus === pin.n) spot.element.setAttribute('data-canvas-focus', '')
      }
      const badge = document.createElement('button')
      badge.textContent = String(pin.n)
      badge.title = `Pin ${pin.n}${pin.type ? ` · ${pin.type}` : ''}${pin.by === 'agent' ? ' · from the agent' : ''}`
      badge.style.cssText = `position:fixed;pointer-events:auto;cursor:pointer;min-width:18px;height:18px;padding:0 5px;border-radius:9px;border:0;background:${color};color:#fff;font:600 11px/18px ui-sans-serif,system-ui,sans-serif;box-shadow:0 1px 3px #0005;${pin.queued ? `background:#fff;color:${color};box-shadow:inset 0 0 0 1.5px ${color},0 1px 3px #0003;` : ''}`
      badge.addEventListener('click', (event) => {
        event.stopPropagation()
        event.preventDefault()
        send({ canvas: 'select', n: pin.n, box: boxOf(badge.getBoundingClientRect()) })
      })
      layer.append(badge)
      badges.set(pin.n, badge)
    }
    CSS.highlights.set('canvas-you', highlights.you)
    CSS.highlights.set('canvas-agent', highlights.agent)
    CSS.highlights.set('canvas-focus', highlights.focus)
  }
  const place = () => {
    for (const pin of pins) {
      const badge = badges.get(pin.n)
      if (!badge) continue
      const spot = spotOf(pin)
      const rect = (spot?.range ?? spot?.element)?.getBoundingClientRect()
      const shown = !!rect && rect.bottom > 0 && rect.top < innerHeight
      badge.style.display = shown ? '' : 'none'
      if (!rect) continue
      badge.style.left = `${Math.max(2, rect.right - 9)}px`
      badge.style.top = `${Math.max(2, rect.top - 11)}px`
    }
    const at = active && spotOf({ anchor: active })
    const box = at ? boxOf((at.range ?? at.element).getBoundingClientRect()) : null
    const key = JSON.stringify(box)
    if (key !== lastActive) {
      lastActive = key
      send({ canvas: 'active', box })
    }
    requestAnimationFrame(place)
  }

  addEventListener('message', (event: MessageEvent<ToFrame>) => {
    if (event.source !== parent || !event.data || typeof event.data !== 'object') return
    const data = event.data
    if (data.canvas === 'pins') {
      pins = data.pins
      draw()
    }
    if (data.canvas === 'focus') {
      focus = data.n
      draw()
      const pin = pins.find((found) => found.n === data.n)
      const spot = pin && data.scroll ? spotOf(pin) : null
      spot?.element.scrollIntoView({ block: 'center' })
    }
    if (data.canvas === 'active') {
      active = data.anchor
      lastActive = ''
    }
  })

  let hovered: Element | null = null
  const unhover = () => {
    hovered?.removeAttribute('data-canvas-hover')
    hovered = null
  }
  document.addEventListener(
    'mousemove',
    (event) => {
      if (!event.altKey) return unhover()
      const element = document.elementFromPoint(event.clientX, event.clientY)
      if (!element || ours(element)) return unhover()
      const next = target(element)
      if (next === hovered) return
      unhover()
      hovered = next
      hovered.setAttribute('data-canvas-hover', '')
    },
    true,
  )
  addEventListener('keyup', (event) => event.key === 'Alt' && unhover())
  const pick = (event: MouseEvent) => {
    const element = document.elementFromPoint(event.clientX, event.clientY)
    if (!element || ours(element)) return
    event.preventDefault()
    event.stopPropagation()
    unhover()
    const spot = target(element)
    send({ canvas: 'pick', anchor: anchorOf(spot), box: boxOf(spot.getBoundingClientRect()) })
  }
  document.addEventListener('click', (event) => event.altKey && pick(event), true)
  document.addEventListener('contextmenu', pick, true)
  document.addEventListener('mousedown', () => send({ canvas: 'selection', anchor: null }), true)
  document.addEventListener(
    'mouseup',
    (event) => {
      if (event.altKey || event.button !== 0) return
      const selection = getSelection()
      const quote = selection && !selection.isCollapsed ? words(selection.toString()) : ''
      if (!quote || !selection) return
      const range = selection.getRangeAt(0)
      const node = range.commonAncestorContainer
      const element = node instanceof Element ? node : node.parentElement
      if (!element || ours(element)) return
      send({
        canvas: 'selection',
        anchor: anchorOf(element, quote.slice(0, 400)),
        box: boxOf(range.getBoundingClientRect()),
      })
    },
    true,
  )
  addEventListener('load', themeAll)
  addEventListener('DOMContentLoaded', () => {
    themeAll()
    document.head.append(style)
    document.body.append(layer)
    requestAnimationFrame(place)
  })
}
