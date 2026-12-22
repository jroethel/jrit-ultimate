import type { Element, ElementContent, Nodes, Properties, Root } from 'hast'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { hastToHtml } from 'shiki/core'
import { unified } from 'unified'
import { PAGE_CSS, keyIn } from './brands.ts'
import type { Brand } from './brands.ts'
import { facesFor } from './fonts.ts'

const MARKDOWN = /\.(md|markdown)$/i
export const isMarkdown = (name: string) => MARKDOWN.test(name)
export const asPage = (name: string) => name.replace(MARKDOWN, '.html')

function linkPages(lineOffset: number) {
  const visit = (node: Nodes) => {
    if (node.type === 'element' && node.position && BLOCKS.has(node.tagName))
      node.properties.dataSourceLine = node.position.start.line + lineOffset
    if (node.type === 'element' && node.tagName === 'a') {
      const href = node.properties.href
      if (typeof href === 'string' && !URL.canParse(href))
        node.properties.href = href.replace(/\.(md|markdown)(?=$|[#?])/i, '.html')
    }
    if ('children' in node) node.children.forEach(visit)
  }
  return (tree: Root) => visit(tree)
}

const BLOCKS = new Set('p h1 h2 h3 h4 h5 h6 li blockquote pre table tr hr'.split(' '))

const pipeline = (lineOffset: number) =>
  unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype)
    .use(rehypeSanitize, { ...defaultSchema, clobberPrefix: '' })
    .use(linkPages, lineOffset)

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const STYLE = `:root{color-scheme:light dark;--fg:#1f2328;--muted:#59636e;--line:#d1d9e0;--code:#f6f8fa;--link:#0969da}
@media (prefers-color-scheme:dark){:root{--fg:#e6edf3;--muted:#9198a1;--line:#3d444d;--code:#151b23;--link:#4493f8}}
body{margin:0;font:16px/1.6 system-ui,sans-serif;color:var(--fg)}
main{max-width:72rem;margin:0 auto;padding:2rem 1.25rem 4rem;overflow-wrap:break-word}
main>:not(table){max-width:46rem;margin-inline:auto}
a{color:var(--link)}h1,h2{border-bottom:1px solid var(--line);padding-bottom:.3em}
code,pre{font:.875em ui-monospace,monospace;background:var(--code);border-radius:6px}
code{padding:.15em .35em}pre{padding:1rem;overflow-x:auto}pre code{padding:0;background:none}
table{display:block;max-width:max-content;margin-inline:auto;overflow-x:auto;border-collapse:collapse}th,td{border:1px solid var(--line);padding:.35em .75em;min-width:6em;overflow-wrap:normal}
blockquote{margin:0;padding:0 1em;color:var(--muted);border-left:.25em solid var(--line)}
img{max-width:100%}hr{border:0;border-top:1px solid var(--line)}
details{color:var(--muted);margin-bottom:1.5rem}details pre{white-space:pre-wrap}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}`

const FRONT = /^(?:---\r?\n([\s\S]*?)\r?\n---|(brand:.*))\r?\n/

export function brandIn(markdown: string) {
  const front = FRONT.exec(markdown)
  const brand = front && keyIn(front[1] ?? front[2], 'brand')
  return brand === 'none' ? undefined : (brand ?? undefined)
}

export function renderMarkdown(markdown: string, title: string, brand?: Brand) {
  const front = FRONT.exec(markdown)
  const body = front ? markdown.slice(front[0].length) : markdown
  const render = pipeline(front ? front[0].split('\n').length - 1 : 0)
  const tree = render.runSync(render.parse(body))
  const head = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title>`
  const matter = front?.[1] ?? ''
  if (brand)
    return `${head}<style>${facesFor(title + markdown, brand.faces)}${brand.css}${PAGE_CSS}</style>${hastToHtml(brandedPage(tree, title, matter.replace(/^brand:.*\n?/m, '').trim()))}`
  const details = front
    ? `<details><summary>Front matter</summary><pre>${escape(matter)}</pre></details>`
    : ''
  return `${head}<style>${STYLE}</style><main>${details}${hastToHtml(tree)}</main>`
}

const el = (
  tagName: string,
  className: string,
  children: ElementContent[],
  properties: Properties = {},
): Element => ({
  type: 'element',
  tagName,
  properties: { ...(className && { className: className.split(' ') }), ...properties },
  children,
})
const text = (value: string): ElementContent => ({ type: 'text', value })
const textOf = (node: Nodes): string =>
  node.type === 'text' ? node.value : 'children' in node ? node.children.map(textOf).join('') : ''

function frameTables(node: Element) {
  node.children = node.children.map((child) => {
    if (child.type !== 'element') return child
    frameTables(child)
    return child.tagName === 'table' ? el('div', 'tbl', [child]) : child
  })
}

function brandedPage(tree: Root, title: string, matter: string): Root {
  const blocks = tree.children.filter((node) => node.type === 'element')
  const heading = blocks[0]?.tagName === 'h1' ? blocks.shift()! : el('h1', '', [text(title)])
  const sections = [el('section', '', matter ? [frontMatter(matter)] : [])]
  const links: { href: string; label: string }[] = []
  const used = new Map<string, number>()
  for (const block of blocks) {
    if (block.tagName === 'section') {
      sections.push(block)
      continue
    }
    if (/^h[1-6]$/.test(block.tagName)) {
      const label = textOf(block)
      const anchor = label
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .trim()
        .replace(/\s/g, '-')
      const seen = used.get(anchor) ?? 0
      used.set(anchor, seen + 1)
      block.properties.id = seen ? `${anchor}-${seen}` : anchor
      if (/^h[12]$/.test(block.tagName)) {
        block.tagName = 'h2'
        block.children = [el('span', 't', block.children)]
        links.push({ href: `#${block.properties.id}`, label })
        sections.push(el('section', '', []))
      }
    }
    sections.at(-1)!.children.push(block)
  }
  const list = () => links.map(({ href, label }) => el('a', '', [text(label)], { href }))
  const contents = links.length > 1
  const main = el('main', '', [
    ...(contents ? [el('nav', 'tabs', list(), { ariaLabel: 'Sections' })] : []),
    ...sections.filter((section) => section.children.length),
  ])
  frameTables(main)
  const count = [text('Contents'), text(String(links.length))].map((part) => el('span', '', [part]))
  const index = el('nav', 'index', [el('div', 'ih', count), ...list()], { ariaLabel: 'Contents' })
  const page = [el('header', 'head', [heading]), contents ? el('div', 'body', [index, main]) : main]
  return { type: 'root', children: [el('div', 'frame', page)] }
}

const frontMatter = (matter: string) =>
  el('details', 'drill', [
    el('summary', '', [
      el('span', 'ico', [
        el(
          'svg',
          'pm',
          [el('path', 'h', [], { d: 'M2 6h8' }), el('path', 'v', [], { d: 'M6 2v8' })],
          { viewBox: '0 0 12 12', ariaHidden: 'true' },
        ),
      ]),
      el('b', '', [text('Front matter')]),
    ]),
    el('div', '', [el('pre', '', [text(matter)])]),
  ])
