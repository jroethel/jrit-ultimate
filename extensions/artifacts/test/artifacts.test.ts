import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { removeTemp, temp } from '../../../test/helpers.ts'
import { git } from '../../../lib/git.ts'
import { copyInto, holdsCopy, readMeta, sourceState, writeStub } from '../files.ts'
import { movePage, setAvailable } from '../moves.ts'
import { allPages, addressesOf, pagesIn, refTo, register, SCOPES } from '../scopes.ts'
import { artifactServer, readStored } from '../serve.ts'

const anything = () => true
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

async function home() {
  const dir = await temp('ultimate-artifacts-')
  cleanups.push(() => removeTemp(dir))
  return { dir, root: join(dir, 'artifacts'), source: join(dir, 'source') }
}

async function serving(root: string, global = join(root, '../global'), userHome = root) {
  const server = artifactServer(root, addressesOf(root, global, userHome))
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
  const second = artifactServer(root, addressesOf(root, join(root, '../global'), root))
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
  const { key } = await register(root, project, checkout)
  const { key: untrusted } = await register(root, join(dir, 'cloned'), join(dir, 'cloned'))
  const server = await serving(root, global, dir)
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
  await rm(join(root, 'plan'), { recursive: true })
  await writeStub(root, 'plan', { title: 'Plan', pages: [], movedTo: '/_global/plan/' }, anything)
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
  await copyInto(pages, source, 'plan', { ...fields, source, cwd: dir, scope: 'project' })
  const committed = await readMeta(join(pages, 'plan'))
  expect(committed).toMatchObject({ title: 'Plan', project: 'my-app' })
  expect(committed).not.toHaveProperty('conversation')
  for (const local of ['machine', 'source', 'cwd', 'stamp'])
    expect(committed).not.toHaveProperty(local)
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

async function gitProject(dir: string) {
  const project = join(dir, 'my-app')
  await mkdir(project, { recursive: true })
  await git(project, 'init', '-q', '-b', 'main')
  await git(project, 'remote', 'add', 'origin', 'git@github.com:owner/my-app.git')
  await writeFile(join(project, 'README.md'), 'app')
  await git(project, 'add', '.')
  await git(project, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init')
  await git(project, 'config', 'user.name', 't')
  await git(project, 'config', 'user.email', 't@t')
  await mkdir(join(dir, '.ultimate'), { recursive: true })
  await writeFile(join(dir, '.ultimate/trust.json'), JSON.stringify({ [project]: true }))
  return project
}

it('serves a page from its one copy at every address it is available in, keeps them through a move, and commits project writes', async () => {
  const { dir, root, source } = await home()
  await mkdir(source, { recursive: true })
  await writeFile(join(source, 'index.html'), 'the page')
  const global = join(dir, 'global')
  const project = await gitProject(dir)
  const { key, repo } = await register(root, project)
  expect(repo).toBe('github.com/owner/my-app')
  await copyInto(pagesIn(project), source, 'plan', { title: 'Plan', scope: 'project', repo })
  const ref = await refTo('project', 'plan', { local: root, repo })
  await writeStub(root, 'plan', { title: 'Plan', pages: [], ref }, anything)
  await writeStub(global, 'plan', { title: 'Plan', pages: [], ref }, anything)
  const server = await serving(root, global, dir)
  const port = server.port()!
  const listed = await allPages(root, global, dir)
  expect(listed.map((page) => [page.scope, page.available.toSorted()])).toEqual([
    ['project', ['global', 'local', 'project']],
  ])
  for (const path of [
    '/plan/index.html',
    '/_global/plan/index.html',
    `/_project/${key}/plan/index.html`,
  ])
    expect([path, (await get(port, path)).body]).toEqual([path, 'the page'])

  const at = { root, global, userHome: dir, projectRoot: project }
  expect((await movePage(at, '/_global/plan/', 'local')).path).toBe('/plan/')
  expect(await readFile(join(root, 'plan/index.html'), 'utf8')).toBe('the page')
  expect(existsSync(join(pagesIn(project), 'plan/index.html'))).toBe(false)
  for (const path of [
    '/plan/index.html',
    '/_global/plan/index.html',
    `/_project/${key}/plan/index.html`,
  ])
    expect([path, (await get(port, path)).body]).toEqual([path, 'the page'])
  expect(await git(project, 'log', '-1', '--format=%s')).toBe('artifacts: plan now exists in local')
  expect(await git(project, 'status', '--porcelain')).toBe('')

  const reference = await readFile(join(pagesIn(project), 'plan/.artifact.json'), 'utf8')
  expect(JSON.parse(reference).ref).toEqual({
    scope: 'local',
    machineId: expect.any(String),
    slug: 'plan',
  })

  await setAvailable(at, '/plan/', ['local', 'global'])
  const redirected = await get(port, `/_project/${key}/plan/index.html`)
  expect([redirected.status, redirected.headers.location]).toEqual([301, '/plan/index.html'])
  expect((await allPages(root, global, dir))[0].available.toSorted()).toEqual(['global', 'local'])

  await git(project, 'checkout', '-q', '--detach')
  await expect(setAvailable(at, '/plan/', SCOPES)).rejects.toThrow('detached HEAD')
  expect((await readMeta(join(pagesIn(project), 'plan')))?.movedTo).toBe('/plan/')
})

it('lists a reference to a copy this machine does not have as unavailable, and its address says why', async () => {
  const { dir, root } = await home()
  const global = join(dir, 'global')
  await writeStub(
    global,
    'notes',
    {
      title: 'Notes',
      pages: [],
      ref: { scope: 'project', repo: 'github.com/owner/elsewhere', slug: 'notes' },
    },
    anything,
  )
  await writeStub(
    global,
    'scratch',
    {
      title: 'Scratch',
      pages: [],
      ref: { scope: 'local', machineId: 'another', machine: 'other-mac', slug: 'scratch' },
    },
    anything,
  )
  const listed = await allPages(root, global, dir)
  expect(listed.map((page) => [page.title, page.unavailable])).toEqual([
    [
      'Notes',
      'In owner/elsewhere, which is not checked out on this machine; clone it to open the page.',
    ],
    ['Scratch', 'Local to other-mac; open it there.'],
  ])
  const server = await serving(root, global, dir)
  const page = await get(server.port()!, '/_global/notes/index.html')
  expect([page.status, page.body]).toEqual([404, `Notes: ${listed[0].unavailable}`])
})

it('refuses to move a page onto another page of the same slug, keeps its source stamp, and lists a malformed reference as unavailable', async () => {
  const { dir, root, source } = await home()
  await mkdir(source, { recursive: true })
  await writeFile(join(source, 'index.html'), 'local')
  const global = join(dir, 'global')
  const other = join(dir, 'other')
  await mkdir(other)
  await writeFile(join(other, 'index.html'), 'global')
  await copyInto(root, source, 'plan', {
    title: 'Local plan',
    scope: 'local',
    source,
  })
  await copyInto(global, other, 'plan', { title: 'Global plan', scope: 'global' })
  const at = { root, global, userHome: dir, projectRoot: join(dir, 'none') }
  await expect(movePage(at, '/plan/', 'global')).rejects.toThrow(
    'plan in global is already another page',
  )
  expect(await readFile(join(global, 'plan/index.html'), 'utf8')).toBe('global')

  await copyInto(root, source, 'notes', {
    title: 'Notes',
    scope: 'local',
    source,
  })
  const { stamp } = (await readMeta(join(root, 'notes')))!
  await movePage(at, '/notes/', 'global')
  expect((await readMeta(join(global, 'notes')))?.stamp).toBe(stamp)

  await writeStub(
    global,
    'bad',
    {
      title: 'Bad',
      pages: [],
      ref: { scope: 'project', slug: 'x' } as never,
    },
    anything,
  )
  const bad = (await allPages(root, global, dir)).find((page) => page.slug === 'bad')
  expect(bad?.unavailable).toContain(join(global, 'bad/.artifact.json'))
})

it('refuses to take over the address another project holds through a reference', async () => {
  const { dir, root, source } = await home()
  await mkdir(source, { recursive: true })
  await writeFile(join(source, 'index.html'), 'mine')
  const global = join(dir, 'global')
  const ref = { scope: 'project', repo: 'github.com/owner/other', slug: 'plan' } as const
  await writeStub(global, 'plan', { title: 'Their plan', pages: [], ref }, anything)
  await copyInto(root, source, 'plan', { title: 'My plan', scope: 'local' })
  const at = { root, global, userHome: dir, projectRoot: join(dir, 'none') }
  for (const taking of [
    setAvailable(at, '/plan/', ['local', 'global']),
    movePage(at, '/plan/', 'global'),
  ])
    await expect(taking).rejects.toThrow('Their plan')
  expect((await readMeta(join(global, 'plan')))?.ref).toEqual(ref)
})

it('walls a global page from another machine, which still loads its own files, and leaves pages made here as they were', async () => {
  const { dir, root, source } = await home()
  const global = join(dir, 'global')
  await mkdir(source, { recursive: true })
  await writeFile(join(source, 'index.html'), '<script type="module" src="app.js"></script>')
  await writeFile(join(source, 'app.js'), '1')
  for (const slug of ['mine', 'theirs'])
    await copyInto(global, source, slug, {
      title: slug,
      scope: 'global',
      source,
      machine: 'my-mac',
    })
  expect(await readFile(join(global, 'mine/.artifact.json'), 'utf8')).not.toContain('my-mac')
  await rm(join(global, 'theirs/.local.json'))
  const port = (await serving(root, global, dir)).port()!

  const mine = await get(port, '/_global/mine/index.html')
  expect([mine.status, mine.headers['content-security-policy']]).toEqual([200, undefined])
  const redirect = await get(port, '/_global/theirs/index.html')
  const walled = String(redirect.headers.location)
  const page = await get(port, walled)
  expect(page.headers['content-security-policy']).toMatch(/^sandbox (?!.*allow-same-origin)/)
  expect(page.headers['access-control-allow-origin']).toBeUndefined()
  const script = await get(port, walled.replace('index.html', 'app.js'))
  expect(script.headers['access-control-allow-origin']).toBe('*')
  const withoutPass = await get(port, '/_global/theirs/app.js')
  expect(withoutPass.headers['access-control-allow-origin']).toBeUndefined()
  const guessed = await get(port, `/_global/theirs/~${'0'.repeat(32)}/app.js`)
  expect(guessed.status).toBe(404)

  const at = { root, global, userHome: dir, projectRoot: join(dir, 'none') }
  await movePage(at, '/_global/theirs/', 'local')
  expect((await get(port, '/theirs/index.html')).status).toBe(302)
})

it('lists every other page when one record is damaged', async () => {
  const { dir, root, source } = await publishedSet()
  await copyInto(root, source, 'plan', { title: 'Plan' })
  await writeFile(join(root, 'packs/.artifact.json'), '<<<<<<< ours')
  const pages = await allPages(root, join(dir, 'global'), dir)
  expect(pages.map((page) => [page.title, page.unavailable !== undefined])).toEqual(
    expect.arrayContaining([
      ['Plan', false],
      ['packs', true],
    ]),
  )
  await copyInto(root, source, 'packs', { title: 'Knowledge packs' }, undefined, holdsCopy)
  expect((await readMeta(join(root, 'packs')))?.title).toBe('Knowledge packs')
})

it('does not wall a global page this machine published before machine details had a file of their own', async () => {
  const { dir, source } = await publishedSet()
  const global = join(dir, 'global')
  await copyInto(global, source, 'old', { title: 'Old', scope: 'global' })
  await rm(join(global, 'old/.local.json'))
  const record = await readMeta(join(global, 'old'))
  await writeFile(
    join(global, 'old/.artifact.json'),
    JSON.stringify({ ...record, machine: 'my-mac' }),
  )
  const listed = await allPages(join(dir, 'none'), global, dir)
  expect(listed.map((page) => [page.slug, page.walled])).toEqual([['old', undefined]])
})
