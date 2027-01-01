import { spawnSync } from 'node:child_process'
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  LOCAL_RECORD,
  SHARED_FIELDS,
  SLUG,
  parseMeta,
  readMeta,
  swapIn,
} from '../extensions/artifacts/files.ts'
import { globalRoot } from '../extensions/artifacts/scopes.ts'
import { discard, trashIn } from '../extensions/artifacts/trash.ts'
import { ignoring, isMissing } from '../lib/errors.shared.ts'
import { acquireLock } from '../lib/lock.ts'
import { checkPaths, servicePath, xml } from './setup-machine.ts'

type Tree = string
type Pages = Map<string, Tree>
type GitPlace = { GIT_WORK_TREE: string; GIT_INDEX_FILE: string }
type Here = { tree?: Tree; damaged?: true; listedOnly?: true; left?: true }

const MAX_FILE = 100 * 1024 * 1024
const LAST_SEEN = 'refs/sync/remote'
const SYNCED = 'refs/sync/pages'
const REMOTE = 'refs/remotes/origin/main'
const LABEL = 'com.ultimate.artifacts-sync'
const UNIT = 'ultimate-artifacts-sync'
const PRIVATE_ADDRESS = /^[^\s<>@]+@users\.noreply\.github\.com$/
const GITHUB_HOST_KEY =
  'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n'
const command = `node ${import.meta.filename}`

export const syncFolder = (home: string) => join(home, '.ultimate/artifacts-sync')
const repoIn = (home: string) => join(syncFolder(home), 'repo.git')
const quoted = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`

class GitError extends Error {}

function gitFor(home: string) {
  const dir = syncFolder(home)
  const ssh = [
    'ssh -F /dev/null -o BatchMode=yes -o ConnectTimeout=10 -o IdentitiesOnly=yes -o IdentityAgent=none',
    `-o StrictHostKeyChecking=yes -o UserKnownHostsFile=${quoted(join(dir, 'known_hosts'))}`,
    `-i ${quoted(join(dir, 'key'))}`,
  ].join(' ')
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    TZ: 'UTC',
    LC_ALL: 'C',
    GIT_DIR: repoIn(home),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_SSH_COMMAND: ssh,
  }
  return (
    args: string[],
    { input, none, ...extra }: { input?: string; none?: number; [name: string]: unknown } = {},
  ) => {
    const ran = spawnSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      input,
      env: { ...env, ...(extra as Record<string, string>) },
      maxBuffer: 64 * 1024 * 1024,
      timeout: 600_000,
    })
    if (ran.status === 0) return ran.stdout.trim()
    if (none !== undefined && ran.status === none) return ''
    throw new GitError(
      `git ${args[0]} failed: ${(ran.stderr || ran.error?.message || `exit code ${ran.status}`).trim()}`,
    )
  }
}
type Git = ReturnType<typeof gitFor>

const revision = (git: Git, ref: string) =>
  git(['rev-parse', '--verify', '--quiet', ref], { none: 1 })

function topOf(git: Git, ref: string) {
  const pages: Pages = new Map()
  const others: string[] = []
  const id = revision(git, `${ref}^{tree}`)
  for (const line of id ? git(['ls-tree', id]).split('\n').filter(Boolean) : []) {
    const [, tree, name] = /^040000 tree (\S+)\t(.+)$/.exec(line) ?? []
    if (tree && SLUG.test(name)) pages.set(name, tree)
    else others.push(line)
  }
  return { pages, others }
}

const treeWith = (git: Git, pages: Pages, others: string[] = []) =>
  git(['mktree'], {
    input: [...others, ...[...pages].map(([slug, tree]) => `040000 tree ${tree}\t${slug}`)]
      .map((line) => `${line}\n`)
      .join(''),
  })

async function withFreshIndex<T>(home: string, folder: string, use: (at: GitPlace) => T) {
  const GIT_INDEX_FILE = join(syncFolder(home), 'index')
  for (const path of [GIT_INDEX_FILE, `${GIT_INDEX_FILE}.lock`]) await rm(path, { force: true })
  return use({ GIT_WORK_TREE: folder, GIT_INDEX_FILE })
}

const treeOf = (git: Git, home: string, folder: string) =>
  withFreshIndex(home, folder, (at): Tree => {
    git(['-C', folder, 'add', '--all', '--', '.'], at)
    return git(['write-tree'], at)
  })

function unfit(git: Git, tree: Tree) {
  for (const line of git(['ls-tree', '-r', '-l', '-z', tree]).split('\0').filter(Boolean)) {
    const [, mode, size, path] = /^(\d+) \S+ \S+ +(\S+)\t([^]*)$/.exec(line) ?? []
    if (mode !== '100644') return `${path} is not a plain file`
    if (path !== '.artifact.json' && path.split('/').some((part) => part.startsWith('.')))
      return `${path} is a hidden file`
    if (Number(size) > MAX_FILE) return `${path} is over 100 MiB, which GitHub refuses`
  }
  const raw = git(['cat-file', 'blob', `${tree}:.artifact.json`], { none: 128 })
  const meta = parseMeta(raw)
  if (!meta || !meta.pages.length) return 'its record is missing or damaged'
  const extra = Object.keys(meta).filter((key) => !SHARED_FIELDS.includes(key))
  return extra.length
    ? `its record holds ${extra.join(', ')}, which stays on a machine; publish it again`
    : undefined
}

async function machineNames(home: string) {
  const path = join(home, '.ultimate/machine-names')
  const names = ((await readFile(path, 'utf8').catch(ignoring(isMissing))) ?? '')
    .split('\n')
    .map((name) => name.trim())
    .filter(Boolean)
  if (!names.length)
    throw new Error(
      `${path} is missing or empty, so pages naming this machine cannot be held back. Write this machine's name into it, one name per line.`,
    )
  return names
}

function namesMachine(git: Git, tree: Tree, names: string[]) {
  const paths = git(['ls-tree', '-r', '-z', '--name-only', tree]).toLowerCase()
  const inPath = names.some((name) => paths.includes(name.toLowerCase()))
  const found = git(
    ['grep', '-a', '-i', '-l', '-F', ...names.flatMap((name) => ['-e', name]), tree],
    { none: 1 },
  )
  if (!inPath && !found) return undefined
  return `it names this machine${found ? ` in ${found.split('\n')[0].slice(tree.length + 1)}` : ' in a file name'}`
}

async function pagesHere(git: Git, home: string) {
  const root = globalRoot(home)
  const here = new Map<string, Here>()
  const entries = await readdir(root, { withFileTypes: true }).catch(ignoring(isMissing))
  for (const { name } of (entries ?? []).filter((e) => e.isDirectory() && SLUG.test(e.name))) {
    const meta = await readMeta(join(root, name))
    if (!meta || meta.broken) here.set(name, { damaged: true })
    else if (meta.ref) here.set(name, { left: true, listedOnly: true })
    else if (meta.movedTo) here.set(name, { left: true })
    else here.set(name, { tree: await treeOf(git, home, join(root, name)) })
  }
  return here
}

const seenTrash = (home: string) => join(syncFolder(home), 'trash-seen')

const trashIds = async (home: string) => (await trashIn(globalRoot(home))).map(({ id }) => id)

async function deletedSinceLastSync(home: string) {
  const seen = (await readFile(seenTrash(home), 'utf8').catch(ignoring(isMissing))) ?? ''
  const fresh = (await trashIn(globalRoot(home))).filter(({ id }) => !seen.split('\n').includes(id))
  return new Set(fresh.map(({ slug }) => slug))
}

async function bringIn(git: Git, home: string, slug: string, tree: Tree | undefined, was: Here) {
  const root = globalRoot(home)
  await mkdir(root, { recursive: true })
  const staging = tree && join(root, `.staging-${slug}-sync`)
  try {
    if (staging) {
      await rm(staging, { recursive: true, force: true })
      await mkdir(staging)
      await withFreshIndex(home, staging, (at) => {
        git(['read-tree', tree], at)
        git(['-C', staging, 'checkout-index', '--all', '--force'], at)
      })
      if ((await treeOf(git, home, staging)) !== tree)
        return 'its files cannot all be stored on this machine, such as two names that differ only in case'
    }
    await swapIn(root, slug, staging, async (retired) =>
      was.tree
        ? (await treeOf(git, home, retired)) === was.tree
        : (await readMeta(retired))?.movedTo !== undefined,
    )
    return undefined
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true })
  }
}

const conflictText = (slugs: string[], here: Map<string, Here>) =>
  [
    `Stopped: ${slugs.join(', ')} changed here and on another machine since the last sync. Nothing was sent or changed here, and nothing will be until this is repaired.`,
    '  Open the page on both machines, then for each page run one of these here:',
    ...slugs.flatMap((slug) => [
      ...(here.has(slug)
        ? [`    ${command} keep ${slug} here     what is here goes to the other machines`]
        : []),
      `    ${command} keep ${slug} there    ${here.has(slug) ? 'the other version comes here; the one here goes to the trash' : 'it was deleted here and comes back; delete it again if it should go'}`,
    ]),
  ].join('\n')

function reach(git: Git, home: string, args: string[]) {
  try {
    git(args)
  } catch (error) {
    if (!(error instanceof GitError)) throw error
    throw new Error(
      `Cannot ${args[0] === 'push' ? 'send pages to' : 'read'} the pages repository; the next run tries again. Without a network this passes by itself. For "Permission denied" or "read only", add ${join(syncFolder(home), 'key.pub')} to the repository on GitHub as a deploy key with write access. ${error.message}`,
      { cause: error },
    )
  }
}

async function syncOnce(git: Git, home: string): Promise<string[]> {
  const names = await machineNames(home)
  reach(git, home, ['fetch', '--quiet', '--prune', '--no-tags', 'origin'])
  const tip = revision(git, REMOTE)
  const lastSeen = revision(git, LAST_SEEN)
  if (lastSeen && (!tip || git(['merge-base', lastSeen, tip], { none: 1 }) !== lastSeen))
    throw new Error(
      `Stopped: the pages repository was emptied or its history replaced, and its pages are not taken as deleted. Nothing was changed here. If that was meant, run "${command} forget" here: the next run compares from scratch and deletes nothing.`,
    )

  const there = topOf(git, REMOTE)
  const synced = topOf(git, SYNCED).pages
  const trashBeforeReadingPages = await trashIds(home)
  const here = await pagesHere(git, home)
  const deleted = await deletedSinceLastSync(home)
  const incoming = new Map<string, Tree | undefined>()
  const outgoing = new Map<string, Tree | undefined>()
  const conflicts: string[] = []
  const held: string[] = []
  const unsettled = new Set<string>()
  const hold = (slug: string, why: string) => {
    unsettled.add(slug)
    held.push(`Held back ${slug}: ${why}.`)
  }
  for (const slug of new Set([...here.keys(), ...there.pages.keys(), ...synced.keys()])) {
    const at = here.get(slug) ?? {}
    const remote = there.pages.get(slug)
    const base = synced.get(slug)
    const lost = base && !at.tree && !at.damaged && !at.left && !deleted.has(slug)
    if (lost || (!at.damaged && at.tree === base && remote !== base)) {
      const why = remote && unfit(git, remote)
      if (why) hold(slug, `the version from another machine is refused, because ${why}`)
      else if (remote && at.listedOnly)
        hold(
          slug,
          'another machine stores a page at this address, and here it lists a different one; take Global out of "Available in" on the page here, or publish one of them under another slug',
        )
      else if (remote || at.tree) incoming.set(slug, remote)
    } else if (at.damaged || at.tree !== remote) {
      if (remote !== base) conflicts.push(slug)
      else if (at.damaged)
        hold(slug, `its record in ${join(globalRoot(home), slug)} is damaged; publish it again`)
      else {
        const why = at.tree && (unfit(git, at.tree) ?? namesMachine(git, at.tree, names))
        if (why) hold(slug, why)
        else outgoing.set(slug, at.tree)
      }
    }
  }
  if (conflicts.length) throw new Error(conflictText(conflicts, here))

  const done: string[] = []
  for (const [slug, tree] of incoming) {
    const why = await bringIn(git, home, slug, tree, here.get(slug) ?? {})
    if (why) hold(slug, why)
    else done.push(`${tree ? 'Received' : 'Removed here, deleted on another machine:'} ${slug}`)
  }
  const settle = (commit: string) => {
    const pages = topOf(git, commit).pages
    for (const slug of unsettled) {
      const before = synced.get(slug)
      if (before) pages.set(slug, before)
      else pages.delete(slug)
    }
    git(['update-ref', SYNCED, treeWith(git, pages)])
    git(['update-ref', LAST_SEEN, commit])
  }
  if (tip) settle(tip)
  if (outgoing.size) {
    const pages = new Map(there.pages)
    for (const [slug, tree] of outgoing)
      if (tree) pages.set(slug, tree)
      else pages.delete(slug)
    const email = git(['config', 'sync.email'])
    const who = Object.fromEntries(
      ['AUTHOR', 'COMMITTER'].flatMap((role) => [
        [`GIT_${role}_NAME`, 'global pages'],
        [`GIT_${role}_EMAIL`, email],
      ]),
    )
    const commit = git(
      [
        'commit-tree',
        treeWith(git, pages, there.others),
        ...(tip ? ['-p', tip] : []),
        '-m',
        'Sync global pages',
      ],
      who,
    )
    reach(git, home, ['push', '--quiet', 'origin', `${commit}:refs/heads/main`])
    settle(commit)
    for (const [slug, tree] of outgoing) done.push(`${tree ? 'Sent' : 'Deleted for all:'} ${slug}`)
  }
  await writeFile(seenTrash(home), trashBeforeReadingPages.join('\n'))
  return [...done, ...held]
}

async function locked<T>(home: string, work: (git: Git) => Promise<T>) {
  const lock = await acquireLock(join(syncFolder(home), 'lock'), { pid: process.pid }).catch(
    (error: unknown) => {
      if (!String(error).includes('already owns')) throw error
      throw new Error('Another sync is running on this machine; try again once it is done.', {
        cause: error,
      })
    },
  )
  try {
    return await work(gitFor(home))
  } finally {
    await lock.close()
  }
}

export const sync = (home: string) =>
  locked(home, async (git) => {
    try {
      return await syncOnce(git, home)
    } catch (error) {
      const lostRace = /\(fetch first\)|\(non-fast-forward\)|cannot lock ref/.test(String(error))
      if (!lostRace) throw error
      return syncOnce(git, home)
    }
  })

export const keep = (home: string, slug: string, which: string) =>
  locked(home, async (git) => {
    if (which !== 'here' && which !== 'there')
      throw new Error(`Use: ${command} keep <slug> here|there`)
    const { pages } = topOf(git, SYNCED)
    const remote = topOf(git, REMOTE).pages.get(slug)
    const at = (await pagesHere(git, home)).get(slug)
    if (!at && (!remote || which === 'here'))
      throw new Error(`No page ${slug} ${which}; the log names the pages to choose for.`)
    if (which === 'there' && (at?.tree || at?.damaged))
      await discard(globalRoot(home), slug, 'deleted')
    if (which === 'here' && remote) pages.set(slug, remote)
    else pages.delete(slug)
    git(['update-ref', SYNCED, treeWith(git, pages)])
  })

export const forget = (home: string) =>
  locked(home, async (git) => {
    for (const ref of [SYNCED, LAST_SEEN]) git(['update-ref', '-d', ref])
  })

export async function setup(home: string, remote: string | undefined, email: string | undefined) {
  if (!remote || !PRIVATE_ADDRESS.test(email ?? ''))
    throw new Error(
      `Use: ${command} setup <repository address> <your GitHub private address, ending in @users.noreply.github.com>`,
    )
  await machineNames(home)
  const dir = syncFolder(home)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const git = gitFor(home)
  git(['init', '--quiet', '--bare', '--initial-branch=main', repoIn(home)])
  for (const [name, value] of Object.entries({
    'remote.origin.url': remote,
    'remote.origin.fetch': '+refs/heads/*:refs/remotes/origin/*',
    'sync.email': email!,
    'fetch.fsckObjects': 'true',
    'core.fileMode': 'false',
    'core.autocrlf': 'false',
    'core.excludesFile': '/dev/null',
    'core.attributesFile': '/dev/null',
    'gc.autoDetach': 'false',
  }))
    git(['config', name, value])
  await writeFile(join(repoIn(home), 'info/exclude'), `.*\n!/.artifact.json\n/${LOCAL_RECORD}\n`)
  await writeFile(join(dir, 'known_hosts'), GITHUB_HOST_KEY)
  const key = join(dir, 'key')
  if (await lstat(key).catch(ignoring(isMissing))) return
  const made = spawnSync('ssh-keygen', [
    '-q',
    '-t',
    'ed25519',
    '-N',
    '',
    '-C',
    'global-pages',
    '-f',
    key,
  ])
  if (made.status !== 0)
    throw new Error(`ssh-keygen could not write ${key}: ${String(made.stderr)}`)
}

async function stableNode() {
  const running = await realpath(process.execPath)
  for (const folder of (process.env.PATH ?? '').split(':').filter((each) => each.startsWith('/'))) {
    const node = join(folder, 'node')
    if ((await realpath(node).catch(ignoring(isMissing))) === running) return node
  }
  return process.execPath
}

export function timerFiles(platform: string, home: string, node: string, path: string) {
  const log = join(syncFolder(home), 'log')
  const args = [node, import.meta.filename]
  if (platform === 'darwin') {
    const strings = args.map((arg) => `<string>${xml(arg)}</string>`).join('')
    return {
      [join(home, `Library/LaunchAgents/${LABEL}.plist`)]: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${strings}</array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(servicePath(node, path))}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>300</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`,
    }
  }
  checkPaths({ home, node, script: import.meta.filename })
  const units = join(home, '.config/systemd/user')
  return {
    [join(units, `${UNIT}.service`)]: `[Unit]
Description=Sync Ultimate's global pages

[Service]
Type=oneshot
Environment=PATH=${servicePath(node, path, /[\s"'\\%$]/)}
ExecStart=${args.join(' ')}
StandardOutput=append:${log}
StandardError=append:${log}
`,
    [join(units, `${UNIT}.timer`)]: `[Unit]
Description=Sync Ultimate's global pages every five minutes

[Timer]
OnActiveSec=10s
OnUnitInactiveSec=5min

[Install]
WantedBy=timers.target
`,
  }
}

async function timer(home: string, state: string | undefined) {
  if (state !== 'on' && state !== 'off') throw new Error(`Use: ${command} timer on|off`)
  const mac = process.platform === 'darwin'
  const files = timerFiles(process.platform, home, await stableNode(), process.env.PATH ?? '')
  const run = (name: string, args: string[], mayFail = false) => {
    const ran = spawnSync(name, args, { encoding: 'utf8' })
    if (ran.status !== 0 && !mayFail)
      throw new Error(`${name} ${args.join(' ')} failed: ${ran.stderr || ran.error?.message}`)
  }
  const domain = `gui/${process.getuid!()}`
  if (mac) run('launchctl', ['bootout', `${domain}/${LABEL}`], true)
  else if (state === 'off') run('systemctl', ['--user', 'disable', '--now', `${UNIT}.timer`], true)
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(path, '..'), { recursive: true })
    if (state === 'on') await writeFile(path, content)
    else await rm(path, { force: true })
  }
  if (!mac) run('systemctl', ['--user', 'daemon-reload'])
  if (state === 'off') return
  if (mac) run('launchctl', ['bootstrap', domain, Object.keys(files)[0]])
  else run('systemctl', ['--user', 'enable', '--now', `${UNIT}.timer`])
}

async function report(home: string, text: string) {
  const path = join(syncFolder(home), 'last')
  const before = await readFile(path, 'utf8').catch(ignoring(isMissing))
  await writeFile(path, text)
  if (text !== before || process.stdout.isTTY) console.log(`${new Date().toISOString()} ${text}`)
}

export async function main(home: string, [verb, ...args]: string[]) {
  if (verb === 'setup') {
    await setup(home, args[0], args[1])
    return console.log(
      `Set up. Add this key to the repository on GitHub (Settings, Deploy keys, allow write access), then run "${command}" once and "${command} timer on":\n${await readFile(join(syncFolder(home), 'key.pub'), 'utf8')}`,
    )
  }
  if (verb === 'timer' && args[0] === 'off') return timer(home, 'off')
  if (!(await lstat(repoIn(home)).catch(ignoring(isMissing)))) {
    if (verb || process.stdout.isTTY)
      console.log(`Global pages do not sync on this machine; ${command} setup turns it on.`)
    return
  }
  if (verb === 'timer') return timer(home, args[0])
  if (verb === 'keep') {
    await keep(home, args[0], args[1])
    return console.log('Chosen. The next run carries it out.')
  }
  if (verb === 'forget') return forget(home)
  if (verb)
    throw new Error(`Use: ${command} [setup | timer on|off | keep <slug> here|there | forget]`)
  try {
    await report(home, (await sync(home)).join('\n') || 'In sync.')
  } catch (error) {
    await report(home, error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}

if (import.meta.main) await main(homedir(), process.argv.slice(2))
