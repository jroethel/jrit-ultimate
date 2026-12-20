import { PIN_TYPES } from './types.shared.ts'
import type { Anchor, PinType, SentPins } from './refs.ts'

const NOTE = 4000
const QUOTE = 400
const SELECTOR = 600
const LABEL = 120

export function pageOf(args: unknown) {
  const path = (args as { path?: unknown } | null)?.path
  if (typeof path !== 'string' || !/^\/[^\s?#]*$/.test(path) || path.includes('..'))
    throw new Error(
      'path must be a page address on the pages server, such as "/my-page/index.html".',
    )
  return path
}

const text = (value: unknown, name: string, max: number) => {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') throw new Error(`${name} must be text`)
  return value.trim().slice(0, max) || undefined
}

export function anchorOf(value: unknown): Anchor {
  if (!value || typeof value !== 'object') throw new Error('anchor must be an object')
  const raw = value as Record<string, unknown>
  const kind = raw.kind === 'text' || raw.kind === 'page' ? raw.kind : 'element'
  const line = raw.line
  return {
    kind,
    selector: text(raw.selector, 'selector', SELECTOR) ?? '',
    ...(text(raw.quote, 'quote', QUOTE) && {
      quote: text(raw.quote, 'quote', QUOTE),
    }),
    ...(text(raw.label, 'label', LABEL) && {
      label: text(raw.label, 'label', LABEL),
    }),
    ...(text(raw.tag, 'tag', 20) && { tag: text(raw.tag, 'tag', 20) }),
    ...(typeof line === 'number' && Number.isSafeInteger(line) && line > 0 && { line }),
  }
}

export function typeOf(value: unknown): PinType {
  const found = PIN_TYPES.find((type) => type === value)
  if (!found) throw new Error(`type must be one of ${PIN_TYPES.join(', ')}`)
  return found
}

export function noteOf(value: unknown, blankAllowed: boolean) {
  if (value === undefined && blankAllowed) return ''
  if (typeof value !== 'string') throw new Error('note must be text')
  if (!blankAllowed && !value.trim()) throw new Error('note must say something about the spot')
  if (value.length > NOTE) throw new Error(`note is longer than ${NOTE} characters`)
  return value.trim()
}

const quoted = (quote: string) => `"${quote.replace(/\s+/g, ' ')}"`

export function where(anchor: Anchor) {
  if (anchor.kind === 'page') return 'the whole page'
  const parts = [
    anchor.label && `"${anchor.label}"`,
    anchor.kind === 'text' && anchor.quote ? `text ${quoted(anchor.quote)}` : undefined,
    anchor.kind === 'element' && !anchor.label && anchor.quote
      ? `${anchor.tag ?? 'element'} ${quoted(anchor.quote.slice(0, 120))}`
      : undefined,
    anchor.line && `source line ${anchor.line}`,
  ].filter(Boolean)
  return parts.length ? parts.join(', ') : `\`${anchor.selector}\``
}

export function pinsText(sent: SentPins, source?: string) {
  const head = [
    `Pins on the canvas page "${sent.title}" (${sent.path}${source ? `, source ${source}` : ''}):`,
    sent.note,
  ].filter(Boolean)
  const pins = sent.pins.map(
    (pin) =>
      `pin ${pin.n} · ${pin.type ?? 'note'} · ${where(pin.anchor)}${pin.anchor.kind === 'page' ? '' : `\n  selector: ${pin.anchor.selector || '(none)'}`}\n  ${pin.note}`,
  )
  const how = `Process these pins: group them by what they are about, then show the groups (name each, list its pins as \`pin N\` in backticks so they show as chips that point at the spot) and work through one group at a time, starting with the first; ask before moving to the next. A pin's type says what the user wants: question (answer it), explain (explain that part further), follow-up (a task to do), design (a change to how it looks or reads: apply it to every element of the same kind on the page, such as all its tables, unless the note says only this one). To point at a spot yourself, call canvas/pin in codemode: tools.action({extension: 'canvas', action: 'pin', args: {path: '${sent.path}', quote or selector or label, note}}), then cite the number it returns.`
  return [...head, '', ...pins, '', how].join('\n')
}

export function framed(html: string, base: string, picker: string) {
  const head = `<base href="${base.replace(/"/g, '&quot;')}" target="_blank"><script>${picker}</script>`
  const csp = /<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi
  const cleaned = html.replace(csp, '')
  const at = cleaned.search(/<head[^>]*>|<!doctype[^>]*>/i)
  if (at < 0) return head + cleaned
  const end = cleaned.indexOf('>', at) + 1
  return cleaned.slice(0, end) + head + cleaned.slice(end)
}
