import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync } from 'node:fs'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { removeTemp, temp } from '../../../test/helpers.ts'
import { copyInto, leaveRedirect, readMeta, sourceState } from '../files.ts'
import { allPages, pagesIn, register, rootsOf } from '../scopes.ts'
import { artifactServer, readStored } from '../serve.ts'
import type { Roots } from '../serve.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

async function home() {
  const dir = await temp('ultimate-artifacts-')
  cleanups.push(() => removeTemp(dir))
  return { dir, root: join(dir, 'artifacts'), source: join(dir, 'source') }
}

async function serving(root: string) {
  return serving2(root)
}

async function serving2(root: string, roots?: Roots) {
  const server = artifactServer(root, roots)
  cleanups.push(() => server.close())
  expect(await server.hold()).toBe(true)
  return server
}

function get(port: number, path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>(
    (resolve, reject) => {
      const sent = request(
        { host: '127.0.0.1', port, path, headers: { host: `127.0.0.1:${port}`, ...headers } },
        (response) => {
          let body = ''
          response.on('data', (chunk) => (body += chunk))
          response.on('end', () =>
            resolve({ status: response.statusCode!, body, headers: response.headers }),
          )
        },
      )
      sent.on('error', reject)
      sent.end()
    },
  )
}

async function portOutsideTheSharedRange() {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

async function publishedSet() {
  const paths = await home()
  await mkdir(join(paths.source, 'assets'), { recursive: true })
  await writeFile(join(paths.source, 'a.html'), '<a href="b.html">b</a>')
  await writeFile(join(paths.source, 'b.html'), 'page b')
  await writeFile(join(paths.source, 'assets/style.css'), 'body{}')
  await writeFile(join(paths.source, 'a.finalize.json'), '{"path":"/Users/me/secret"}')
  await writeFile(join(paths.source, '.env'), 'TOKEN=1')
  await writeFile(join(paths.dir, 'outside.html'), 'outside')
  await symlink(join(paths.dir, 'outside.html'), join(paths.source, 'link.html'))
  const copied = await copyInto(paths.root, paths.source, 'packs', { title: 'Knowledge packs' })
  return { ...paths, copied }
}

it('copies pages and assets, skipping receipts, dotfiles and symlinks, and a re-publish replaces the content', async () => {
  const { root, source, copied } = await publishedSet()
  expect(copied.pages).toEqual(['a.html', 'b.html'])
  expect(copied.skipped.map((line) => line.replace(source, ''))).toEqual(
    expect.arrayContaining([
      '/.env (dotfile)',
      '/link.html (symlink)',
      '/a.finalize.json (type not served)',
    ]),
  )
  expect(existsSync(join(root, 'packs/a.finalize.json'))).toBe(false)
  expect(existsSync(join(root, 'packs/link.html'))).toBe(false)
  expect(await readFile(join(root, 'packs/assets/style.css'), 'utf8')).toBe('body{}')

  await writeFile(join(source, 'b.html'), 'page b, regenerated')
  await writeFile(join(source, 'a.html'), 'a again')
  await import('node:fs/promises').then((fs) => fs.rm(join(source, 'assets'), { recursive: true }))
  // An agent ran two publishes of one slug at once: the second rename met the first's new folder (ENOTEMPTY).
  await Promise.all([
    copyInto(root, source, 'packs', { title: 'Knowledge packs' }),
    copyInto(root, source, 'packs', { title: 'Knowledge packs' }),
  ])
  expect(await readFile(join(root, 'packs/b.html'), 'utf8')).toBe('page b, regenerated')
  expect(existsSync(join(root, 'packs/assets'))).toBe(false)

  await mkdir(join(root, 'mine'))
  await expect(copyInto(root, source, 'mine', { title: 'Mine' })).rejects.toThrow(
    'was not published',
  )
  expect(existsSync(join(root, 'mine'))).toBe(true)
})

it('lists the page published last at the top of the index, with its date', async () => {
  const { root, source } = await publishedSet()
  await copyInto(root, source, 'atlas', { title: 'Atlas' })
  const publishedOn = async (slug: string, updated?: number) =>
    writeFile(
      join(root, slug, '.artifact.json'),
      JSON.stringify({ ...(await readMeta(join(root, slug))), updated }),
    )
  await publishedOn('atlas', new Date(2026, 2, 5, 12).getTime())
  await publishedOn('packs', new Date(2026, 1, 3, 12).getTime())
  const port = (await serving(root)).port()!
  const rows = async () =>
    [...(await get(port, '/')).body.matchAll(/<li>(.*?)<\/li>/g)].map(([, row]) =>
      row.replace(/<[^>]+>/g, ''),
    )
  expect(await rows()).toEqual(['Atlas March 5, 2026', 'Knowledge packs February 3, 2026'])

  await copyInto(root, source, 'packs', { title: 'Knowledge packs' })
  const today = new Date().toLocaleDateString('en', { dateStyle: 'long' })
  expect(await rows()).toEqual([`Knowledge packs ${today}`, 'Atlas March 5, 2026'])

  await publishedOn('atlas')
  expect(await rows()).toEqual([`Knowledge packs ${today}`, 'Atlas'])
})

it('serves only published files inside the root, with nosniff and no CORS grant', async () => {
  const { dir, root } = await publishedSet()
  await mkdir(join(root, 'unlisted'))
  await writeFile(join(root, 'unlisted/x.html'), 'not published')
  await writeFile(join(root, 'packs/notes.sh'), 'echo')
  await symlink(join(dir, 'outside.html'), join(root, 'packs/escape.html'))
  const server = await serving(root)
  const port = server.port()!
  expect(await readStored(root)).toEqual({ port })

  const page = await get(port, '/packs/b.html')
  expect(page).toMatchObject({ status: 200, body: 'page b' })
  expect(page.headers['x-content-type-options']).toBe('nosniff')
  expect(page.headers['content-type']).toBe('text/html; charset=utf-8')
  expect(page.headers['access-control-allow-origin']).toBeUndefined()
  expect((await get(port, '/packs/assets/style.css')).status).toBe(200)

  const index = await get(port, '/')
  expect(index.body).toContain('Knowledge packs')
  expect(index.body).not.toContain('unlisted')
  expect((await get(port, '/packs/')).body).toContain('/packs/b.html')

  for (const [path, status] of [
    ['/packs/../unlisted/x.html', 404],
    ['/packs/%2e%2e/unlisted/x.html', 404],
    ['/packs/..%2funlisted%2fx.html', 403],
    ['/packs/%2e%2e%2f%2e%2e%2foutside.html', 403],
    [`/packs/${encodeURIComponent(join(dir, 'outside.html'))}`, 404],
    ['/packs//etc/passwd', 404],
    ['/packs/escape.html', 403],
    ['/packs/.artifact.json', 403],
    ['/.server.json', 404],
    ['/packs/notes.sh', 403],
    ['/unlisted/x.html', 404],
    ['/packs/%E0%A4%A', 400],
  ] as const)
    expect([path, (await get(port, path)).status]).toEqual([path, status])
})

it('admits a tailnet request only through the mapped host with a login the tailscale check allows', async () => {
  const { root } = await publishedSet()
  const server = await serving(root)
  const port = server.port()!
  const forwarded = { 'x-forwarded-for': '100.64.0.2' }
  const viaServe = (login?: string) =>
    get(port, '/packs/b.html', {
      ...forwarded,
      host: 'mac.example.ts.net:4790',
      ...(login && { 'tailscale-user-login': login }),
    })
  expect((await viaServe('owner@example.com')).status).toBe(403)

  await server.setTailnet({
    url: 'https://mac.example.ts.net:4790',
    verify: async ({ headers }) => headers['tailscale-user-login'] === 'owner@example.com',
  })
  expect(await readStored(root)).toEqual({ port, tailnet: 'https://mac.example.ts.net:4790' })
  expect((await viaServe('owner@example.com')).status).toBe(200)
  expect((await viaServe('stranger@example.com')).status).toBe(403)
  expect((await viaServe()).status).toBe(403)
  expect(
    (
      await get(port, '/packs/b.html', {
        host: 'evil.example:4790',
        'tailscale-user-login': 'owner@example.com',
      })
    ).status,
  ).toBe(403)
  expect((await get(port, '/packs/b.html', forwarded)).status).toBe(403)
})

it('lets one holder serve the shared root and another take over on the same port when it stops', async () => {
  const { root } = await publishedSet()
  const port = await portOutsideTheSharedRange()
  await writeFile(join(root, '.server.json'), JSON.stringify({ port }))
  const first = await serving(root)
  expect(first.port()).toBe(port)
  const second = artifactServer(root)
  cleanups.push(() => second.close())
  expect(await second.hold()).toBe(false)
  await first.close()
  expect(await second.hold()).toBe(true)
  expect(second.port()).toBe(port)
  expect((await get(port, '/packs/b.html')).status).toBe(200)
})

it('serves global and trusted project pages under their prefixes, and a moved page redirects from its old address', async () => {
  const { dir, root, source } = await home()
  await mkdir(source, { recursive: true })
  await writeFile(join(source, 'index.html'), 'page')
  const global = join(dir, 'global')
  const project = join(dir, 'my-app')
  const checkout = join(dir, 'worktree')
  await mkdir(join(dir, '.ultimate'), { recursive: true })
  await writeFile(join(dir, '.ultimate/trust.json'), JSON.stringify({ [project]: true }))
  await mkdir(project)
  await copyInto(root, source, 'plan', { title: 'Plan', scope: 'local' })
  await copyInto(pagesIn(checkout), source, 'mock', { title: 'Mock', scope: 'project' })
  const key = await register(root, project, checkout)
  const untrusted = await register(root, join(dir, 'cloned'), join(dir, 'cloned'))
  const server = await serving2(root, rootsOf(root, global, dir))
  const port = server.port()!

  expect((await get(port, `/_project/${key}/mock/index.html`)).body).toBe('page')
  expect((await get(port, `/_project/${untrusted}/mock/index.html`)).status).toBe(404)
  expect((await allPages(root, global, dir)).map((page) => [page.scope, page.path])).toEqual(
    expect.arrayContaining([
      ['local', '/plan/'],
      ['project', `/_project/${key}/mock/`],
    ]),
  )

  await copyInto(global, join(root, 'plan'), 'plan', { title: 'Plan', scope: 'global' })
  await leaveRedirect(root, 'plan', '/_global/plan/')
  const moved = await get(port, '/plan/index.html')
  expect([moved.status, moved.headers.location]).toEqual([301, '/_global/plan/index.html'])
  expect((await get(port, '/_global/plan/index.html')).body).toBe('page')
  expect((await allPages(root, global, dir)).map((page) => page.scope)).toEqual(
    expect.arrayContaining(['global', 'project']),
  )
  expect((await allPages(root, global, dir)).some((page) => page.scope === 'local')).toBe(false)
})

it('records the conversation and machine of a local page, never of a project page', async () => {
  const { dir, root, source } = await home()
  await mkdir(source, { recursive: true })
  await writeFile(join(source, 'index.html'), 'page')
  const fields = { title: 'Plan', project: 'my-app', conversation: 7, machine: 'build-box' }

  await copyInto(root, source, 'plan', { ...fields, scope: 'local' })
  expect(await readMeta(join(root, 'plan'))).toMatchObject(fields)

  const pages = pagesIn(join(dir, 'worktree'))
  await copyInto(pages, source, 'plan', { ...fields, scope: 'project' })
  const committed = await readMeta(join(pages, 'plan'))
  expect(committed).toMatchObject({ title: 'Plan', project: 'my-app' })
  expect(committed).not.toHaveProperty('conversation')
  expect(committed).not.toHaveProperty('machine')
})

it('renders Markdown to a page without raw HTML, links sibling pages, and tells when its source changed', async () => {
  const { root, source } = await home()
  await mkdir(source, { recursive: true })
  await writeFile(
    join(source, 'guide.md'),
    '---\ntitle: Guide\n---\n# Guide\n\n<script>alert(1)</script><img src=x onerror="alert(2)">\n\n[next](notes.md#top) [bad](javascript:alert(3)) ![chart](chart.png)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n',
  )
  await writeFile(join(source, 'notes.md'), 'notes')
  await writeFile(join(source, 'chart.png'), 'png')
  const fields = { title: 'Guide', source, machine: 'mac' }
  expect((await copyInto(root, source, 'guide', fields)).pages).toEqual([
    'guide.html',
    'notes.html',
  ])
  const page = await readFile(join(root, 'guide/guide.html'), 'utf8')
  expect(page).toContain('<h1 data-source-line="4">Guide</h1>')
  expect(page).toContain('<tr data-source-line="10">')
  expect(page).toContain('<td>1</td>')
  expect(page).toContain('<a href="notes.html#top">next</a>')
  expect(page).toContain('<img src="chart.png" alt="chart">')
  expect(page).toContain('<summary>Front matter</summary><pre>title: Guide</pre>')
  expect(page).not.toMatch(/<script>|onerror|javascript:/)
  expect(existsSync(join(root, 'guide/chart.png'))).toBe(true)

  const { stamp } = (await readMeta(join(root, 'guide')))!
  expect(await sourceState(source, stamp!)).toBe('same')
  await writeFile(join(source, 'notes.md'), 'notes, edited')
  expect(await sourceState(source, stamp!)).toBe('changed')
  await copyInto(root, source, 'guide', fields)
  expect(await sourceState(source, (await readMeta(join(root, 'guide')))!.stamp!)).toBe('same')
  expect(await readFile(join(root, 'guide/notes.html'), 'utf8')).toContain('notes, edited')
  expect(await sourceState(join(source, 'gone.md'), stamp!)).toBe('missing')
})
