import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { git } from '../lib/git.ts'
import { check, checkoutOf, install, listPath, stateOf } from '../scripts/toolbench.ts'
import { temp } from './helpers.ts'

async function commit(repo: string, text: string) {
  await writeFile(join(repo, 'tool.txt'), text)
  await git(repo, 'add', '.')
  await git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', text)
  return git(repo, 'rev-parse', 'HEAD')
}

async function setup(list?: string[]) {
  const root = await temp()
  const home = join(root, 'home')
  const repo = join(root, 'upstream')
  await mkdir(repo, { recursive: true })
  await git(repo, 'init', '-q')
  await git(repo, 'config', 'uploadpack.allowAnySHA1InWant', 'true')
  await writeFile(join(repo, '.gitignore'), 'bin/\n')
  const pin = await commit(repo, 'one')
  const later = await commit(repo, 'two')
  const manifest = join(root, 'tools.json')
  const tool = {
    name: 'mapper',
    repo,
    commit: pin,
    kind: 'pinned',
    env: 'MAPPER_HOME',
    subpath: '.',
  }
  await writeFile(
    manifest,
    JSON.stringify({
      tools: [
        { ...tool, platforms: ['test'], needs: ['git'] },
        { ...tool, name: 'elsewhere', platforms: ['other'], needs: [] },
      ],
    }),
  )
  if (list) {
    await mkdir(dirname(listPath(home)), { recursive: true })
    await writeFile(listPath(home), JSON.stringify({ tools: list }))
  }
  const lines: string[] = []
  const options = {
    home,
    manifest,
    platform: 'test',
    arch: 'x64',
    log: (line: string) => lines.push(line),
  }
  return { home, pin, later, lines, options, path: checkoutOf(home, 'mapper') }
}

it('installs a listed tool at its pin and reports it', async () => {
  const { options, path, pin, lines } = await setup(['mapper', 'elsewhere'])
  expect(await check(options)).toBe(false)
  expect(lines[0]).toMatch(/^mapper {2}absent .* listed .*fix: node \S+scripts\/toolbench\.ts$/)
  expect(lines[1]).toContain('not for test')
  expect(await stateOf(path, pin)).toEqual({ state: 'absent' })

  expect(await install(options)).toBe(true)
  expect(await readFile(join(path, 'tool.txt'), 'utf8')).toBe('one')
  expect(await stateOf(path, pin)).toEqual({ state: 'at-pin', head: pin })
  expect(await stateOf(checkoutOf(options.home, 'elsewhere'), pin)).toEqual({
    state: 'absent',
  })
  expect(await check(options)).toBe(true)
})

it('installs nothing without a list, and a named tool joins the list', async () => {
  const { options, path, pin, lines } = await setup()
  expect(await install(options)).toBe(true)
  expect(lines.join('\n')).toContain('nothing to install')
  expect(await stateOf(path, pin)).toEqual({ state: 'absent' })
  expect(await check(options)).toBe(true)
  expect(lines.at(-2)).toMatch(/^mapper {2}absent .* not listed .*to install: .* mapper$/)

  expect(await install({ ...options, add: ['mapper'] })).toBe(true)
  expect(JSON.parse(await readFile(listPath(options.home), 'utf8'))).toEqual({
    tools: ['mapper'],
  })
  expect((await stateOf(path, pin)).state).toBe('at-pin')
  await expect(install({ ...options, add: ['nope'] })).rejects.toThrow('no tool "nope"')
})

it('leaves a checkout at another commit alone until told to repin', async () => {
  const { options, path, pin, later, lines } = await setup(['mapper'])
  await install(options)
  await git(path, 'fetch', '-q', 'origin', later)
  await git(path, 'checkout', '-q', '--detach', later)

  expect(await install(options)).toBe(false)
  expect(lines.at(-1)).toContain('left untouched. Fix: node ')
  expect(lines.at(-1)).toMatch(/toolbench\.ts --repin$/)
  expect(await stateOf(path, pin)).toEqual({
    state: 'other-commit',
    head: later,
  })

  expect(await install({ ...options, repin: true })).toBe(true)
  expect((await stateOf(path, pin)).state).toBe('at-pin')
})

it('never touches a checkout with local changes, even on repin', async () => {
  const { options, path, pin, lines } = await setup(['mapper'])
  await install(options)
  await writeFile(join(path, 'tool.txt'), 'mine')

  expect(await install({ ...options, repin: true })).toBe(false)
  expect(lines.at(-1)).toContain('has local changes')
  expect(await check(options)).toBe(false)
  expect(await readFile(join(path, 'tool.txt'), 'utf8')).toBe('mine')
  expect(await stateOf(path, pin)).toEqual({ state: 'dirty', head: pin })
})

it('reports an app as present with its version or absent with its hint, and never runs it on install', async () => {
  const root = await temp()
  const home = join(root, 'home')
  const ran = join(root, 'ran')
  const fake = join(root, 'fake-app')
  await writeFile(fake, `#!/bin/sh\necho run >> ${ran}\necho "fake 2.0"\necho "commit: abc"\n`, {
    mode: 0o755,
  })
  const app = {
    kind: 'app',
    platforms: ['test'],
    install: { test: 'get it from the vendor' },
  }
  const manifest = join(root, 'tools.json')
  await writeFile(
    manifest,
    JSON.stringify({
      tools: [
        { ...app, name: 'here', detect: `${fake} version` },
        { ...app, name: 'gone', detect: join(root, 'missing') },
      ],
    }),
  )
  const lines: string[] = []
  const options = {
    home,
    manifest,
    platform: 'test',
    arch: 'x64',
    log: (line: string) => lines.push(line),
  }

  expect(await check(options)).toBe(true)
  expect(lines[0]).toMatch(/^here {2}present \(fake 2\.0\) {2}app {2}not listed/)
  expect(lines[1]).toMatch(/^gone {2}absent .*to install: get it from the vendor$/)
  await rm(ran)

  expect(await install({ ...options, add: ['here', 'gone'], repin: true })).toBe(true)
  expect(lines.slice(2)).toEqual([
    expect.stringMatching(
      /^here: an app the toolbench never installs; .*Install: get it from the vendor$/,
    ),
    expect.stringMatching(/^gone: an app .*Install: get it from the vendor$/),
  ])
  await expect(stat(ran)).rejects.toThrow('ENOENT')
  await expect(stat(checkoutOf(home, 'here'))).rejects.toThrow('ENOENT')
  expect(await check(options)).toBe(false)
  expect(lines.at(-1)).toMatch(/^gone {2}absent .* listed .*fix: get it from the vendor$/)
})

it('fetches a release asset into the checkout only when its sha256 matches the pin', async () => {
  const { options, path } = await setup()
  const body = 'engine bytes'
  const server = createServer((_request, response) => response.end(body))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/engine`
  const manifest = JSON.parse(await readFile(options.manifest, 'utf8'))
  const asset = { url, path: 'bin/engine' }
  const write = (sha256: string) => {
    manifest.tools[0].assets = { 'test-x64': { ...asset, sha256 } }
    return writeFile(options.manifest, JSON.stringify(manifest))
  }
  try {
    await write('0'.repeat(64))
    await expect(install({ ...options, add: ['mapper'] })).rejects.toThrow(/nothing was written/)
    await expect(stat(join(path, 'bin/engine'))).rejects.toThrow('ENOENT')
    expect(await check(options)).toBe(false)

    await write(createHash('sha256').update(body).digest('hex'))
    expect(await install(options)).toBe(true)
    expect(await readFile(join(path, 'bin/engine'), 'utf8')).toBe(body)
    expect((await stat(join(path, 'bin/engine'))).mode & 0o111).toBeTruthy()
    expect(await check(options)).toBe(true)
    expect(await check({ ...options, arch: 'arm64' })).toBe(false)

    manifest.tools[0].assets['test-x64'].path = '../outside'
    await writeFile(options.manifest, JSON.stringify(manifest))
    await expect(check(options)).rejects.toThrow('a path inside the checkout')
  } finally {
    server.close()
  }
})
