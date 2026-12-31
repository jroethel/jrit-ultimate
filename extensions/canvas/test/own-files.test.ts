import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { addressesOf } from '../../artifacts/scopes.ts'
import { artifactServer } from '../../artifacts/serve.ts'
import { withOwnFiles } from '../own-files.ts'

let base: string
let server: ReturnType<typeof artifactServer>
const data = (type: string, text: string) =>
  `data:${type};base64,${Buffer.from(text).toString('base64')}`
const framed = (html: string) =>
  withOwnFiles(html, new URL(`${origin()}/page/index.html`), `${origin()}/page/`)
const origin = () => `http://127.0.0.1:${server.port()}`

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'canvas-files-'))
  const root = join(base, 'root')
  for (const slug of ['page', 'other']) {
    await mkdir(join(root, slug), { recursive: true })
    await writeFile(join(root, slug, '.artifact.json'), JSON.stringify({ title: slug, pages: [] }))
    await writeFile(join(root, slug, 'app.js'), `"${slug}"`)
  }
  await writeFile(join(base, 'outside.js'), '"outside"')
  await writeFile(join(root, 'page/look.css'), `@import 'type.css';b{background:url(dot.png)}`)
  await writeFile(join(root, 'page/type.css'), `@import "look.css";i{color:red}`)
  await writeFile(join(root, 'page/dot.png'), 'dot')
  await writeFile(join(root, 'page/big.png'), Buffer.alloc(8 * 1024 * 1024))
  await symlink(join(base, 'outside.js'), join(root, 'page/link.js'))
  await symlink('../other/app.js', join(root, 'page/sibling.js'))
  server = artifactServer(root, addressesOf(root, join(base, 'global'), base))
  await server.hold()
})
afterAll(async () => {
  await server.close()
  await rm(base, { recursive: true })
})

it("puts a page's stylesheet with its imports, deferred script and image into its HTML", async () => {
  const type = data('text/css;charset=utf-8', `@import "look.css";i{color:red}`)
  const look = `@import '${type}';b{background:url(${data('image/png', 'dot')})}`
  expect(
    await framed(
      `<link rel="stylesheet" href="look.css" /><script src='app.js' defer></script><img alt="a > b" src=dot.png><a href="dot.png">`,
    ),
  ).toBe(
    `<link rel="stylesheet" href="${data('text/css;charset=utf-8', look)}" /><script src='${data('text/javascript;charset=utf-8', '"page"')}' defer></script><img alt="a > b" src=${data('image/png', 'dot')}><a href="dot.png">`,
  )
})

it.each([
  '../other/app.js',
  '/other/app.js',
  '%2e%2e/other/app.js',
  '..%2fother%2fapp.js',
  '..\\other\\app.js',
  '//example.com/app.js',
  'https://example.com/app.js',
  'file:///etc/hosts',
  '/etc/hosts',
  'link.js',
  'sibling.js',
  '.artifact.json',
])('leaves %s as written, outside the page’s own files', async (ref) => {
  const html = `<script src="${ref}"></script>`
  expect(await framed(html)).toBe(html)
})

it('refuses a page whose files take it over 8 MB, naming the fix', async () => {
  await expect(framed('<img src="big.png">')).rejects.toThrow('publish it with smaller files')
})
