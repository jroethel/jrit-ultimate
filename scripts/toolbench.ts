import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { git, slowGitTimeoutMs } from '../lib/git.ts'
import { ignoring, isMissing } from '../lib/errors.shared.ts'
import { readJson, writeJson } from '../lib/json-file.ts'
import { exec } from '../lib/exec.ts'

export type Pinned = {
  name: string
  repo: string
  commit: string
  kind: 'pinned' | 'fork'
  platforms: string[]
  env: string
  subpath: string
  needs: string[]
}

export type App = {
  name: string
  kind: 'app'
  platforms: string[]
  detect: string
  install: Record<string, string>
}

export type Tool = Pinned | App

export type State = 'absent' | 'at-pin' | 'other-commit' | 'dirty' | 'not-a-checkout'

export type Options = {
  home: string
  manifest: string
  platform: string
  log: (line: string) => void
}

const command = `node ${import.meta.filename}`
const exists = (path: string) => stat(path).then(() => true, ignoring(isMissing))
const short = (sha: string) => sha.slice(0, 8)

export const listPath = (home: string) => join(home, '.ultimate/operations/toolbench/host.json')
export const checkoutOf = (home: string, name: string) => join(home, 'ai/tools', name)

export async function readManifest(path: string): Promise<Tool[]> {
  const { tools } = JSON.parse(await readFile(path, 'utf8')) as { tools: Tool[] }
  for (const tool of tools)
    if (tool.kind !== 'app' && !/^[0-9a-f]{40}$/.test(tool.commit))
      throw new Error(`${path}: ${tool.name} needs a full 40-character commit sha as its pin`)
  return tools
}

export async function readList(home: string, tools: Tool[]): Promise<string[]> {
  const path = listPath(home)
  const value = await readJson<{ tools?: unknown }>(path, {})
  const names = value.tools ?? []
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string'))
    throw new Error(`${path} must be {"tools": ["<name>", …]}; fix or delete it`)
  const unknown = names.find((name) => !tools.some((tool) => tool.name === name))
  if (unknown)
    throw new Error(
      `${path} lists "${unknown}", which toolbench/tools.json does not have; remove it or add the tool`,
    )
  return names as string[]
}

export async function stateOf(path: string, pin: string): Promise<{ state: State; head?: string }> {
  if (!(await exists(path))) return { state: 'absent' }
  if (!(await exists(join(path, '.git')))) return { state: 'not-a-checkout' }
  const head = await git(path, 'rev-parse', 'HEAD')
  if (await git(path, '--no-optional-locks', 'status', '--porcelain'))
    return { state: 'dirty', head }
  return { state: head === pin ? 'at-pin' : 'other-commit', head }
}

export async function detectApp(app: App): Promise<string | undefined> {
  const [file = '', ...args] = app.detect.split(/\s+/)
  const result = await exec(file, args, { timeout: 10000 }).catch(ignoring(isMissing))
  return result && (result.stdout.trim().split('\n')[0] ?? '')
}

const hintFor = (app: App, platform: string) =>
  app.install[platform] ?? `no install hint for ${platform} in toolbench/tools.json`

async function fetchPin(path: string, tool: Pinned, ...depth: string[]) {
  await git({ cwd: path, timeout: slowGitTimeoutMs }, 'fetch', ...depth, tool.repo, tool.commit)
  await git(path, 'checkout', '--detach', tool.commit)
}

async function clone(path: string, tool: Pinned) {
  const partial = join(dirname(path), `.${tool.name}.partial`)
  await rm(partial, { recursive: true, force: true })
  await mkdir(partial, { recursive: true })
  await git(partial, 'init', '--quiet')
  await git(partial, 'remote', 'add', 'origin', tool.repo)
  await fetchPin(partial, tool, '--depth', '1')
  await rename(partial, path)
}

const wording: Record<State, string> = {
  absent: 'absent',
  'at-pin': 'at the pin',
  'other-commit': 'at another commit',
  dirty: 'has local changes',
  'not-a-checkout': 'is not a git checkout',
}

function fixFor(state: State, tool: Pinned, path: string, listed: boolean): string | undefined {
  const run = listed ? command : `${command} ${tool.name}`
  const fixes: Record<State, string | undefined> = {
    'at-pin': undefined,
    absent: run,
    'other-commit': `${run} --repin`,
    dirty: `stash or move the changes in ${path} away (git -C ${path} status), then ${run} --repin`,
    'not-a-checkout': `move ${path} away, then ${run}`,
  }
  return fixes[state]
}

export async function check(options: Options): Promise<boolean> {
  const tools = await readManifest(options.manifest)
  const list = await readList(options.home, tools)
  let ok = true
  for (const tool of tools) {
    const listed = list.includes(tool.name)
    const supported = tool.platforms.includes(options.platform)
    const listing = supported ? (listed ? 'listed' : 'not listed') : `not for ${options.platform}`
    if (tool.kind === 'app') {
      const version = supported ? await detectApp(tool) : undefined
      if (listed && supported && version === undefined) ok = false
      options.log(
        [
          tool.name,
          version === undefined ? 'absent' : `present (${version})`,
          'app',
          listing,
          tool.detect,
          ...(supported && version === undefined
            ? [`${listed ? 'fix' : 'to install'}: ${hintFor(tool, options.platform)}`]
            : []),
        ].join('  '),
      )
      continue
    }
    const path = checkoutOf(options.home, tool.name)
    const { state, head } = await stateOf(path, tool.commit)
    const wanted = listed && supported
    if (wanted && state !== 'at-pin') ok = false
    const fix = supported ? fixFor(state, tool, path, listed) : undefined
    options.log(
      [
        tool.name,
        wording[state] + (head && state !== 'at-pin' ? ` (${short(head)})` : ''),
        `pin ${short(tool.commit)}`,
        listing,
        path,
        ...(fix ? [`${listed ? 'fix' : 'to install'}: ${fix}`] : []),
      ].join('  '),
    )
  }
  return ok
}

export async function install(
  options: Options & { add?: string[]; repin?: boolean },
): Promise<boolean> {
  const tools = await readManifest(options.manifest)
  const before = await readList(options.home, tools)
  const list = [...new Set([...before, ...(options.add ?? [])])]
  if (list.length > before.length) {
    const unknown = list.find((name) => !tools.some((tool) => tool.name === name))
    if (unknown)
      throw new Error(
        `toolbench/tools.json has no tool "${unknown}"; it has: ${tools.map((tool) => tool.name).join(', ')}`,
      )
    await mkdir(dirname(listPath(options.home)), { recursive: true })
    await writeJson(listPath(options.home), { tools: list })
  }
  if (!list.length)
    options.log(
      `${listPath(options.home)} lists no tools: nothing to install. ${command} <name> adds one.`,
    )
  let ok = true
  for (const tool of tools.filter(({ name }) => list.includes(name))) {
    if (!tool.platforms.includes(options.platform)) {
      options.log(`${tool.name}: skipped, not for ${options.platform}`)
      continue
    }
    if (tool.kind === 'app') {
      options.log(
        `${tool.name}: an app the toolbench never installs; ${command} --check shows whether it is present. Install: ${hintFor(tool, options.platform)}`,
      )
      continue
    }
    const path = checkoutOf(options.home, tool.name)
    const { state, head } = await stateOf(path, tool.commit)
    if (state === 'at-pin') {
      options.log(`${tool.name}: at the pin ${short(tool.commit)}`)
    } else if (state === 'absent') {
      await mkdir(dirname(path), { recursive: true })
      await clone(path, tool)
      options.log(
        `${tool.name}: installed at ${short(tool.commit)} in ${path}; needs ${tool.needs.join(', ')}`,
      )
    } else if (state === 'other-commit' && options.repin) {
      await fetchPin(path, tool)
      options.log(`${tool.name}: moved from ${short(head ?? '')} to the pin ${short(tool.commit)}`)
    } else {
      ok = false
      options.log(
        `${tool.name}: ${wording[state]}${head ? ` (${short(head)})` : ''}, left untouched. Fix: ${fixFor(state, tool, path, true)}`,
      )
    }
  }
  return ok
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const flags = new Set(args.filter((arg) => arg.startsWith('--')))
  const names = args.filter((arg) => !arg.startsWith('--'))
  const unknown = [...flags].find((flag) => flag !== '--check' && flag !== '--repin')
  if (unknown || (flags.has('--check') && (names.length || flags.has('--repin')))) {
    console.error(`usage: ${command} [<name>…] [--repin] | ${command} --check`)
    process.exit(2)
  }
  const options: Options = {
    home: homedir(),
    manifest: join(import.meta.dirname, '../toolbench/tools.json'),
    platform: process.platform,
    log: (line) => console.log(line),
  }
  const ok = flags.has('--check')
    ? await check(options)
    : await install({ ...options, add: names, repin: flags.has('--repin') })
  process.exit(ok ? 0 : 1)
}
