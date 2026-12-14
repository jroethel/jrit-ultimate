import type { Item, Quote } from './refs.ts'

export const QUOTES = 4
export const REPLIES = 20
export const EXCERPT_CHARS = 200

const pattern = (excerpt: string) =>
  new RegExp(
    excerpt
      .trim()
      .split(/\s+/)
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s+'),
    'g',
  )

export const quotes = (text: string, excerpt: string) => pattern(excerpt).test(text)

export function spans(text: string, excerpts: readonly string[]) {
  const marked = Array.from({ length: text.length }, () => false)
  for (const excerpt of excerpts)
    for (const match of text.matchAll(pattern(excerpt)))
      marked.fill(true, match.index, match.index + match[0].length)
  const parts: { text: string; quoted: boolean }[] = []
  for (let at = 0; at < text.length; at++) {
    const last = parts.at(-1)
    if (last && last.quoted === marked[at]) last.text += text[at]
    else parts.push({ text: text[at], quoted: marked[at] })
  }
  return parts
}

export function originLines(text: string) {
  return [...text.matchAll(/^Origin: #(\d+)\/(\d+)\s*$/gm)]
    .slice(0, QUOTES)
    .map((match) => ({ conversation: Number(match[1]), entry: Number(match[2]) }))
}

export const local = (quote: Quote) => quote.project === undefined

export const messageKey = (quote: Quote) =>
  `${quote.project ?? ''}/${quote.machine ?? ''}/${quote.conversation}/${quote.entry}`

export function siblingsOf(item: Item, items: readonly Item[]) {
  const mine = new Set(
    (item.origin?.quotes ?? [])
      .filter(local)
      .map((quote) => `${quote.conversation}/${quote.entry}`),
  )
  return items.filter(
    (other) =>
      other.id !== item.id &&
      other.origin?.quotes.some(
        (quote) => local(quote) && mine.has(`${quote.conversation}/${quote.entry}`),
      ),
  )
}
