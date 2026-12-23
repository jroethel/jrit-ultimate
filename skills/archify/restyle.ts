import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { loadBrand, packsFor } from '../../extensions/artifacts/brands.ts'
import { facesFor } from '../../extensions/artifacts/fonts.ts'
import type { Face } from '../../extensions/artifacts/fonts.ts'

const LOOK = 'elucid-flow-look'
const NAME = 'Elucid Flow'
const HINT = 'Slate, amber and square corners'

export function restyle(page: string, css: string, faces: Face[]) {
  if (page.includes(`<style id="${LOOK}">`))
    throw new Error('it is restyled already; run this on the page Archify made')
  const swap = (part: RegExp, next: (...match: string[]) => string) => {
    if (!part.test(page))
      throw new Error(
        `no match for ${part}, so it is not an Archify diagram page or Archify changed its markup; deliver the untouched page and report this`,
      )
    page = page.replace(part, next)
  }
  const shown = page.replace(/<(style|script)\b[\s\S]*?<\/\1>|<[^>]*>/g, '')
  const say = (key: string, text: string) =>
    swap(
      new RegExp(`("viewer\\.preset\\.${key}":)"(?:[^"\\\\]|\\\\.)*"`),
      (_, name) => `${name}${JSON.stringify(text)}`,
    )
  say('flow', NAME)
  say('flow\\.short', NAME)
  say('flow\\.hint', HINT)
  say('badge\\.signalFlow', NAME)
  swap(/(data-preset-badge-signal-flow=)"[^"]*"/, (_, name) => `${name}"${NAME}"`)
  swap(
    /(data-preset-value="signal-flow"[\s\S]*?<strong>)[^<]*(<\/strong><small>)[^<]*/,
    (_, open, middle) => `${open}${NAME}${middle}${HINT}`,
  )
  const elsewhere = `document.documentElement.getAttribute('data-preset') !== 'signal-flow'`
  swap(/(h = layout\.cardHeight, r = )16;/, (_, frame) => `${frame}${elsewhere} ? 16 : 0;`)
  swap(
    /if \(layout\.light\) \{(?=\s*ctx\.shadowColor)/,
    () => `if (layout.light && ${elsewhere}) {`,
  )
  swap(
    /(<style id="archify-fonts">[\s\S]*?)(<\/style>)/,
    (_, fonts, end) => `${fonts}${facesFor(NAME + shown, faces)}\n${end}`,
  )
  swap(/<\/body>\s*<\/html>\s*$/, (end) => `<style id="${LOOK}">\n${css}</style>\n${end}`)
  return page
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    options: { out: { type: 'string' } },
    allowPositionals: true,
  })
  if (!values.out || !positionals.length)
    throw new Error('Usage: node restyle.ts <page.html>... --out <folder for the restyled copies>')
  const out = resolve(values.out)
  const css = await readFile(join(import.meta.dirname, 'elucid-flow.css'), 'utf8')
  const { faces } = await loadBrand('elucid-flow', await packsFor(process.cwd(), homedir()))
  await mkdir(out, { recursive: true })
  for (const page of positionals) {
    const to = join(out, basename(page))
    if (dirname(resolve(page)) === out)
      throw new Error(`${page} is in ${out}; name another --out folder so the original stays.`)
    const original = await readFile(page, 'utf8')
    let restyled: string
    try {
      restyled = restyle(original, css, faces)
    } catch (error) {
      throw new Error(`${page} was not restyled: ${(error as Error).message}.`, { cause: error })
    }
    await writeFile(to, restyled)
    const added = Buffer.byteLength(restyled) - Buffer.byteLength(original)
    console.log(`${to} (+${Math.round(added / 1000)} KB)`)
  }
}
