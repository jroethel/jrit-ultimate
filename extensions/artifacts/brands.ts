import { readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import { storedFonts } from './fonts.ts'
import type { Face } from './fonts.ts'

export type Brand = { slug: string; folder: string; css: string; faces: Face[] }
export type Packs = { roots: string[]; fontStore: string }

const readIfThere = (path: string) => readFile(path, 'utf8').catch(ignoring(isMissing))

export function keyIn(frontMatter: string, key: string) {
  const line = new RegExp(`^${key}:([^\\r\\n]*)`, 'm').exec(frontMatter)
  return line?.[1]
    .replace(/\s#.*$/, '')
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2')
}

export async function packsFor(cwd: string, userHome: string): Promise<Packs> {
  const config = join(userHome, '.config/jrit')
  const pointer = (await readIfThere(join(config, 'inventory-pointer.md'))) ?? ''
  const team = keyIn(pointer, 'team-inventory-home')?.replace(/^~(?=\/|$)/, userHome)
  const homes = [
    cwd,
    config,
    ...(team ? [team] : []),
    join(userHome, '.ultimate/skills/craft-build'),
  ]
  return {
    roots: homes.map((home) => join(home, 'brand-packs')),
    fontStore: join(userHome, '.ultimate/brand-fonts'),
  }
}

async function packsIn(root: string) {
  const packs: { slug: string; folder: string; about: string }[] = []
  for (const name of (await readdir(root).catch(ignoring(isMissing))) ?? []) {
    if (name.startsWith('.')) continue
    const folder = join(root, name)
    const about = await readFile(join(folder, 'pack.md'), 'utf8').catch(
      ignoring(isMissing, (error) => (error as NodeJS.ErrnoException).code === 'ENOTDIR'),
    )
    if (about !== undefined) packs.push({ slug: keyIn(about, 'slug') || name, folder, about })
  }
  return packs
}

export async function loadBrand(slug: string, { roots, fontStore }: Packs): Promise<Brand> {
  const packs = (await Promise.all(roots.map(packsIn))).flat()
  const pack = packs.find((found) => found.slug === slug)
  if (!pack)
    throw new Error(
      `No brand pack "${slug}". Found: ${[...new Set(packs.map((found) => found.slug))].join(', ') || 'none'}. Correct the brand: line, remove it for the plain look, or add the pack to one of: ${roots.join(', ')}.`,
    )
  const kit = join(pack.folder, 'kit', `${basename(pack.folder)}.css`)
  const css = await readIfThere(kit)
  if (css === undefined)
    throw new Error(
      `Brand pack "${slug}" has no ${kit}, the stylesheet a Markdown page needs. Use another brand, remove the brand: line for the plain look, or build the page as HTML with the craft-build skill and publish that.`,
    )
  const broken = problemIn(css)
  if (broken) throw new Error(`${kit} ${broken}. Fix the stylesheet, then publish again.`)
  const book = join(pack.folder, keyIn(pack.about, 'brand-book') ?? 'brandbook.html')
  const link = /https:\/\/fonts\.googleapis\.com\/css2\?[^"'<>\s]+/.exec(
    (await readIfThere(book)) ?? '',
  )
  if (!link)
    throw new Error(
      `${book} is missing or links no Google Fonts stylesheet, so the page would lose the brand's type. Restore the brand book or its font link, then publish again.`,
    )
  const stacks = css.match(/--(?:sans|mono):[^;]+/g)!.join()
  const fonts = link[0].replace(/family=([^:&]+)[^&]*&?/g, (family, name: string) =>
    stacks.includes(`"${name.replaceAll('+', ' ')}"`) ? family : '',
  )
  return { slug, folder: pack.folder, css, faces: await storedFonts(fonts, fontStore) }
}

function problemIn(css: string) {
  if (/<\/style|@import|url\(\s*["']?(?!data:)/i.test(css))
    return 'closes its style block or loads another file, which a published page cannot carry'
  const code = css.replace(/\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'/g, '')
  if (code.includes('/*') || code.split('{').length !== code.split('}').length)
    return 'has an unclosed comment or unbalanced braces'
  const missing = [...NEEDS].filter((name) => !code.includes(name))
  return missing.length
    ? `does not define ${missing.join(', ')}, which a Markdown page uses`
    : undefined
}

export const PAGE_CSS = `
.head{grid-template-columns:minmax(0,1fr)}h1{margin-bottom:0}
.index a{grid-template-columns:minmax(0,1fr)}.index,.tabs{scroll-target-group:auto}
:is(.index,.tabs) a:target-current{background:var(--th-action);color:var(--th-action-ink)}.index a:target-current{padding-left:8px;font-weight:700}
main>section:first-of-type{margin-top:34px}main>.tabs+section>h2:first-child{margin-top:0}
h2 .t{grid-column:2/-1}h5,h6{font:700 var(--t-item)/1.3 var(--sans);margin:0}
section>:is(h4,h5,h6,blockquote,hr){margin-left:var(--hang)}
blockquote{max-width:var(--measure);margin-right:0;padding:2px 0 2px 18px;border-left:1px solid var(--th-action-edge);color:var(--th-ink-2)}
hr{border:0;border-top:1px solid var(--th-line)}section>hr:last-child{display:none}
:is(li,blockquote,td)>:first-child{margin-top:0}:is(li,blockquote)>:last-child{margin-bottom:0}
table{min-width:0}th,td{min-width:7em}td code{overflow-wrap:break-word}[align=right]{text-align:right}[align=center]{text-align:center}
img{max-width:100%}.task-list-item{list-style:none}details.drill pre{border:0;padding:0;margin:0;white-space:pre-wrap}
.footnotes{font-size:var(--t-small);border-top:1px solid var(--th-line);margin-top:var(--sp-section);padding-top:var(--sp-block)}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media (max-width:1080px){html{scroll-padding-top:68px}}
@media (max-width:640px){h2 .t{grid-column:1/-1}:is(th,td):not(:first-child){min-width:11em}}`

const NEEDS = new Set([
  ...'--sans: --mono: .frame .head .body .index .tabs .tbl .drill'.split(' '),
  ...[...PAGE_CSS.matchAll(/var\((--[\w-]+)\)/g)].map(([, name]) => `${name}:`),
])
