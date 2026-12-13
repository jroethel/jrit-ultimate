import { request } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { removeTemp, temp } from '../../../test/helpers.ts'
import { copyInto } from '../files.ts'
import { artifactServer, readStored } from '../serve.ts'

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
  const server = artifactServer(root)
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
  const copied = await copyInto(paths.root, paths.source, 'packs', 'Knowledge packs')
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
    copyInto(root, source, 'packs', 'Knowledge packs'),
    copyInto(root, source, 'packs', 'Knowledge packs'),
  ])
  expect(await readFile(join(root, 'packs/b.html'), 'utf8')).toBe('page b, regenerated')
  expect(existsSync(join(root, 'packs/assets'))).toBe(false)

  await mkdir(join(root, 'mine'))
  await expect(copyInto(root, source, 'mine', 'Mine')).rejects.toThrow('was not published')
  expect(existsSync(join(root, 'mine'))).toBe(true)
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
  const first = await serving(root)
  const port = first.port()
  const second = artifactServer(root)
  cleanups.push(() => second.close())
  expect(await second.hold()).toBe(false)
  await first.close()
  expect(await second.hold()).toBe(true)
  expect(second.port()).toBe(port)
  expect((await get(port!, '/packs/b.html')).status).toBe(200)
})
