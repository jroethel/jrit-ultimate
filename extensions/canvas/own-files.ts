const MAX_BYTES = 8 * 1024 * 1024
const TAG = /<(?:img|script|link)\b(?:"[^"]*"|'[^']*'|[^<>"'])*>/gi
const NOT_A_STYLESHEET = /^<link(?![^>]*\srel\s*=\s*["']?stylesheet\b)/i
const FILE_IN_TAG = /(\s(?:src|href)\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/gi
const FILE_IN_CSS = /(@import\s+(?=["'])|url\(\s*)("[^"]*"|'[^']*'|[^\s"')]+)/gi

async function replaceEach(
  text: string,
  pattern: RegExp,
  replacement: (match: RegExpExecArray) => Promise<string>,
) {
  const parts: string[] = []
  let at = 0
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(at, match.index), await replacement(match))
    at = match.index + match[0].length
  }
  return parts.join('') + text.slice(at)
}

export async function withOwnFiles(html: string, page: URL, folder: string, signal?: AbortSignal) {
  let size = 0
  const count = (bytes: number) => {
    size += bytes
    if (size > MAX_BYTES)
      throw new Error(
        `${page.pathname} and its files are over 8 MB; the canvas frames pages up to 8 MB. Open it from the Artifacts tab, or publish it with smaller files.`,
      )
  }
  const embed = (text: string, pattern: RegExp, from: URL, importers: string[] = []) =>
    replaceEach(text, pattern, async ([whole, start, quoted]) => {
      const [, quote, ref] = /^(["']?)(.*?)\1$/s.exec(quoted)!
      const url = URL.parse(ref, from)
      if (!url?.href.startsWith(folder) || importers.includes(url.href)) return whole
      const response = await fetch(url, { signal, redirect: 'manual' })
      if (!response.ok) return whole
      const type = response.headers.get('content-type')!.replaceAll(' ', '')
      let body = Buffer.from(await response.arrayBuffer())
      if (type.startsWith('text/css'))
        body = Buffer.from(await embed(body.toString(), FILE_IN_CSS, url, [...importers, url.href]))
      count(body.length)
      return `${start}${quote}data:${type};base64,${body.toString('base64')}${quote}`
    })
  count(Buffer.byteLength(html))
  return replaceEach(html, TAG, async ([tag]) =>
    NOT_A_STYLESHEET.test(tag) ? tag : embed(tag, FILE_IN_TAG, page),
  )
}
