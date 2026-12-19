import type { Root, Nodes } from 'hast'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { hastToHtml } from 'shiki/core'
import { unified } from 'unified'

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

export function renderMarkdown(markdown: string, title: string) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(markdown)
  const body = front ? markdown.slice(front[0].length) : markdown
  const render = pipeline(front ? front[0].split('\n').length - 1 : 0)
  const html = hastToHtml(render.runSync(render.parse(body)))
  const details = front
    ? `<details><summary>Front matter</summary><pre>${escape(front[1])}</pre></details>`
    : ''
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title><style>${STYLE}</style><main>${details}${html}</main>`
}
