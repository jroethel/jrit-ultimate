import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { temp } from '../../../test/helpers.ts'
import { PAGE_CSS, packsFor } from '../brands.ts'
import { copyInto } from '../files.ts'

const face = (family: string, weight: number, file: string, range: string) =>
  `@font-face { font-family: '${family}'; font-weight: ${weight}; src: url(https://fonts.gstatic.com/${file}.woff2) format('woff2'); unicode-range: ${range}; }`
const SHEET = [
  face('Face One', 400, 'latin', 'U+0000-00FF, U+0131'),
  face('Face One', 600, 'latin', 'U+0000-00FF, U+0131'),
  face('Face One', 400, 'cyrillic', 'U+0400-045F'),
].join('\n')
const google = vi.fn<(url: string) => Promise<Response>>(
  async (url) => new Response(url.includes('css2') ? SHEET : url),
)
const inlined = (file: string) =>
  Buffer.from(`https://fonts.gstatic.com/${file}.woff2`).toString('base64')
afterEach(() => {
  vi.unstubAllGlobals()
  google.mockClear()
})

const PAGE = `# Report

Opening.

## Costs

| a | b |
|---|---|
| 1 | 2 |

## Costs

<script>alert(1)</script>Done.
`

async function setup() {
  vi.stubGlobal('fetch', google)
  const dir = await temp('ultimate-brands-')
  const root = join(dir, 'artifacts')
  const source = join(dir, 'report.md')
  const packs = await packsFor(dir, join(dir, 'home'))
  const { roots } = packs
  const names = [...PAGE_CSS.matchAll(/var\((--[\w-]+)\)/g)].map(([, name]) => `${name}:0;`)
  const css = `:root{--sans:"Face One",sans-serif;--mono:"Face Two",monospace;${names.join('')}}.frame,.head,.body,.index,.tabs,.tbl,.drill{margin:0}`
  const pack = async (home: string, slug: string, kit?: string) => {
    const folder = join(home, slug)
    await mkdir(join(folder, 'kit'), { recursive: true })
    await writeFile(join(folder, 'pack.md'), `---\nbrand-book: book.html\nslug: ${slug}\n---\n`)
    await writeFile(
      join(folder, 'book.html'),
      '<link href="https://fonts.googleapis.com/css2?family=Face+One:wght@400&family=Unused:wght@400&family=Face+Two&display=swap">',
    )
    if (kit !== undefined) await writeFile(join(folder, 'kit', `${slug}.css`), kit)
  }
  const publish = async (markdown: string) => {
    await writeFile(source, markdown)
    await copyInto(root, source, 'report', { title: 'Report', source }, packs)
    return live()
  }
  const live = () => readFile(join(root, 'report/report.html'), 'utf8')
  return { root, roots, css, pack, publish, live }
}

it('gives a page with a brand line the nearest pack’s look, contents and fonts, and still blocks scripts', async () => {
  const { roots, css, pack, publish } = await setup()
  await pack(roots.at(-1)!, 'acme', `${css}/* shipped */`)
  await pack(roots[0], 'acme', `${css}/* project */`)
  for (const markdown of [`brand: acme\n${PAGE}`, `---\ntitle: R\nbrand: "acme"\n---\n${PAGE}`]) {
    const page = await publish(markdown)
    expect(page).toContain('/* project */')
    expect(page).not.toContain('/* shipped */')
    expect(page).toContain('font-weight:400 600')
    expect(page.split(inlined('latin')).length).toBe(2)
    expect(page).not.toContain(inlined('cyrillic'))
    expect(page).not.toMatch(/googleapis|gstatic/)
    expect(page).toContain('<a href="#costs">Costs</a><a href="#costs-1">Costs</a>')
    expect(page).toContain('<div class="tbl"><table')
    expect(page).toContain("script-src 'none'")
    expect(page).not.toMatch(/<script|<p[^>]*>brand:/)
  }
  expect(google.mock.calls.map(([url]) => url)).toEqual([
    'https://fonts.googleapis.com/css2?family=Face+One:wght@400&family=Face+Two&display=swap',
    'https://fonts.gstatic.com/latin.woff2',
    'https://fonts.gstatic.com/cyrillic.woff2',
  ])
  expect(await publish(`brand: acme\n${PAGE}Привет`)).toContain(inlined('cyrillic'))
})

it('leaves a page without a brand line on the plain look, and drops the brand when the line goes', async () => {
  const { roots, css, pack, publish } = await setup()
  await pack(roots[0], 'acme', css)
  const plain = await publish(PAGE)
  expect(plain).toContain('<main><h1 data-source-line="1">Report</h1>')
  expect(plain).not.toMatch(/googleapis|class="frame"/)
  await publish(`brand: acme\n${PAGE}`)
  expect(await publish(PAGE)).toBe(plain)
  expect(await publish(`${PAGE}\nbrand: acme\n`)).not.toContain('class="frame"')
})

it('refuses a brand it cannot apply, names the fix, and keeps the page that is live', async () => {
  const { root, roots, css, pack, publish, live } = await setup()
  const before = await publish(PAGE)
  const refused = async (brand: string, ...messages: string[]) => {
    const error = await publish(`brand: ${brand}\n# New`).then(
      () => 'published',
      (failure: Error) => failure.message,
    )
    for (const message of messages) expect(error).toContain(message)
    expect(await live()).toBe(before)
    expect(await readdir(root)).toEqual(['report'])
  }
  await refused(
    'acme',
    'No brand pack "acme". Found: none',
    roots[0],
    'remove it for the plain look',
  )
  await pack(roots[0], 'acme', css)
  google.mockRejectedValueOnce(new Error('offline'))
  await refused('acme', 'could not be downloaded (offline)', 'publish again')
  await refused('acmee', 'No brand pack "acmee". Found: acme', 'Correct the brand: line')
  await pack(roots[1], 'bookonly')
  await refused('bookonly', 'bookonly.css', 'remove the brand: line', 'craft-build')
  for (const broken of [`${css}}`, `${css}/* open`, '<p>404</p>', `${css}</style><script>`]) {
    await pack(roots[0], 'broken', broken)
    await refused('broken', 'broken.css', 'Fix the stylesheet')
  }
})
