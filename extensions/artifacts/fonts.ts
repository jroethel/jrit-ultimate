import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { readJson, writeJson } from '../../lib/json-file.ts'

export type Face = { range: string; css: string }

const WOFF2_BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

async function download(url: string) {
  const response = await fetch(url, {
    headers: { 'User-Agent': WOFF2_BROWSER },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response
}

async function facesFrom(link: string): Promise<Face[]> {
  const sheet = await (await download(link)).text()
  const files = new Map<string, { body: string; weights: number[] }>()
  for (const [, body] of sheet.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2)\)/.exec(body)?.[1]
    if (!url) throw new Error(`${link} lists a font that is not a woff2 file on fonts.gstatic.com`)
    const weights = (/font-weight:\s*([\d ]+)/.exec(body)?.[1] ?? '400').split(' ').map(Number)
    files.set(url, { body, weights: [...(files.get(url)?.weights ?? []), ...weights] })
  }
  if (!files.size) throw new Error(`${link} lists no fonts`)
  return Promise.all(
    [...files].map(async ([url, { body, weights }]) => {
      const data = Buffer.from(await (await download(url)).arrayBuffer()).toString('base64')
      const css = body
        .replace(url, `data:font/woff2;base64,${data}`)
        .replace(/font-weight:[^;]+/, `font-weight:${Math.min(...weights)} ${Math.max(...weights)}`)
      const range = /unicode-range:\s*([^;]+)/.exec(body)?.[1] ?? 'U+0-10FFFF'
      return { range, css: `@font-face{${css.trim()}}` }
    }),
  )
}

export async function storedFonts(link: string, store: string) {
  const path = join(store, `${createHash('sha256').update(link).digest('hex').slice(0, 16)}.json`)
  const stored = await readJson<Face[] | undefined>(path, undefined)
  if (stored) return stored
  const faces = await facesFrom(link).catch((error: unknown) => {
    throw new Error(
      `The brand's fonts are not stored on this machine yet and could not be downloaded (${error instanceof Error ? error.message : String(error)}). Connect to the internet and publish again, or remove the brand: line for the plain look.`,
      { cause: error },
    )
  })
  await writeJson(path, faces)
  return faces
}

export function facesFor(text: string, faces: Face[]) {
  const used = [...new Set(text)].map((char) => char.codePointAt(0)!)
  const covers = (part: string) => {
    const [from, to = from] = part
      .trim()
      .slice(2)
      .split('-')
      .map((hex) => parseInt(hex, 16))
    return used.some((code) => code >= from && code <= to)
  }
  return faces
    .filter(({ range }) => range.split(',').some(covers))
    .map(({ css }) => css)
    .join('')
}
