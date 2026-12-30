import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { exec } from '../../../lib/exec.ts'
import { git as runGit } from '../../../lib/git.ts'
import { rememberBootPackages } from '../../../lib/packages.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { createTestExtensionHost, temp } from '../../../test/helpers.ts'
import { whileHoldingLandingLock } from '../../workspaces/landing-lock.ts'
import { conflictResolved, pickTarget, readConfig, stateDirOf, Sync } from '../sync.ts'
import { inputOf, restartAfterMerge } from '../server.ts'

const git = (cwd: string, ...args: string[]) =>
  runGit(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args)

async function commit(repo: string, file: string, text: string, date = '2026-11-01T12:00:00Z') {
  await writeFile(join(repo, file), text)
  await git(repo, 'add', file)
  await exec(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', `${file}: ${text}`],
    {
      cwd: repo,
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    },
  )
}

async function setup(
  prefs: Record<string, unknown> = {},
  checks: unknown[] = [{ command: 'true', timeout: 30 }],
) {
  const dir = await temp('upstream-sync-')
  const up = join(dir, 'up')
  await mkdir(up)
  await git(up, 'init', '-q', '-b', 'main')
  await commit(up, 'README.md', 'one')
  await runGit(dir, 'clone', '-q', '--bare', up, join(dir, 'fork.git'))
  await git(up, 'checkout', '-q', '-b', 'durable')
  const clone = join(dir, 'clone')
  await runGit(dir, 'clone', '-q', join(dir, 'fork.git'), clone)
  await git(clone, 'remote', 'add', 'upstream', up)
  await commit(clone, 'fork.txt', 'ours')
  await git(clone, 'push', '-q', 'origin', 'main')
  const settingsPath = join(dir, 'settings.json')
  const stateDir = join(dir, 'state')
  const writePrefs = (patch: Record<string, unknown>) =>
    writeFile(
      settingsPath,
      JSON.stringify({ upstreamSync: { checks, freshness: 'latest', ...prefs, ...patch } }),
    )
  await writePrefs({})
  let now = new Date('2026-11-30T07:00:00Z')
  const sync = new Sync({
    settingsPath,
    stateDir,
    clone,
    projectRoot: clone,
    whileHoldingLandingLock,
    now: () => now,
  })
  const config = () => readConfig(settingsPath, stateDir)
  const flag = (name: string) => writeFile(join(stateDir, name), '')
  const texts = async (pass: Promise<{ text: string }[]>) => (await pass).map((m) => m.text)
  const one = async (pass: Promise<{ text: string }[]>) => (await texts(pass)).join('\n')
  const memory = async () => JSON.parse(await readFile(join(stateDir, 'memory.json'), 'utf8'))
  const status = async () => (await sync.status())!
  const setStatus = async (patch: Record<string, unknown>) =>
    writeFile(join(stateDir, 'status.json'), JSON.stringify({ ...(await status()), ...patch }))
  const blockPush = () =>
    writeFile(join(dir, 'fork.git/hooks/pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const unblockPush = () => rm(join(dir, 'fork.git/hooks/pre-receive'))
  return {
    dir,
    up,
    clone,
    stateDir,
    sync,
    config,
    flag,
    one,
    memory,
    status,
    setStatus,
    writePrefs,
    blockPush,
    unblockPush,
    worktree: join(stateDir, 'merge'),
    setNow: (at: string) => (now = new Date(at)),
  }
}

const head = (repo: string, ref = 'HEAD') => git(repo, 'rev-parse', ref)
const originHead = async (clone: string) => {
  await git(clone, 'fetch', '-q', 'origin')
  return head(clone, 'origin/main')
}

it('host.json: a missing file runs passes, enabled false or another project runs none', async () => {
  const { sync, up, stateDir, one, dir } = await setup()
  await commit(up, 'up.txt', 'theirs')
  expect(await sync.inactive()).toBeUndefined()
  await mkdir(stateDir, { recursive: true })
  await writeFile(join(stateDir, 'host.json'), JSON.stringify({ enabled: false }))
  expect(await one(sync.pass({ recovered: true }))).toBe('')
  expect(await sync.status()).toBeUndefined()
  expect(await sync.inactive()).toBe('off on this machine')
  await writeFile(join(stateDir, 'host.json'), JSON.stringify({ project: dir }))
  expect(await sync.inactive()).toMatch(/^another project runs it/)
  await rm(join(stateDir, 'host.json'))
  expect(await one(sync.pass({ recovered: true }))).toMatch(
    /^upstream-sync pending: 1 HazAT commits/,
  )
  await writeFile(join(stateDir, 'host.json'), JSON.stringify({ at: '05:00' }))
  expect((await readConfig(join(dir, 'settings.json'), stateDir)).at).toBe('05:00')
})

it('stays inert in a clone without an upstream remote', async () => {
  const { sync, clone } = await setup()
  await git(clone, 'remote', 'remove', 'upstream')
  expect(await sync.inactive()).toBe('no upstream remote in the clone')
  expect(await sync.pass({ recovered: false })).toEqual([])
})

it('freshness picks the newest commit old enough, and quiet waits for a 3 h pause', async () => {
  const { up, clone } = await setup()
  await commit(up, 'a.txt', 'old', '2026-11-27T12:00:00Z')
  await commit(up, 'b.txt', 'day', '2026-11-29T00:00:00Z')
  await commit(up, 'c.txt', 'new', '2026-11-30T10:00:00Z')
  await git(clone, 'fetch', '-q', 'upstream')
  const now = new Date('2026-11-30T11:00:00Z')
  const subject = async (sha?: string) => sha && git(clone, 'log', '-1', '--format=%s', sha)
  expect(await subject(await pickTarget(clone, 'upstream/durable', 'latest', now))).toBe(
    'c.txt: new',
  )
  expect(await subject(await pickTarget(clone, 'upstream/durable', '24h', now))).toBe('b.txt: day')
  expect(await subject(await pickTarget(clone, 'upstream/durable', '48h', now))).toBe('a.txt: old')
  expect(await pickTarget(clone, 'upstream/durable', 'quiet', now)).toBeUndefined()
  const later = new Date('2026-11-30T13:00:00Z')
  expect(await subject(await pickTarget(clone, 'upstream/durable', 'quiet', later))).toBe(
    'c.txt: new',
  )
})

it('follows upstream durable when upstream main is an unrelated project, and refuses when durable is unrelated or gone', async () => {
  const { up, clone, sync, config } = await setup({ autoMerge: true })
  await commit(up, 'up.txt', 'theirs')
  await git(up, 'checkout', '-q', '--orphan', 'new-app')
  await commit(up, 'new-app.txt', 'unrelated')
  await git(up, 'branch', '-f', 'main', 'new-app')
  expect((await sync.check(await config(), false))!.text).toMatch(/^upstream-sync merged: 1 /)
  expect(existsSync(join(clone, 'up.txt'))).toBe(true)
  expect(existsSync(join(clone, 'new-app.txt'))).toBe(false)
  expect(await originHead(clone)).toBe(await head(clone))

  await git(up, 'branch', '-f', 'durable', 'new-app')
  expect((await sync.check(await config(), false))!.text).toMatch(
    /^upstream-sync refused: upstream\/durable shares no history .*UPSTREAM_BRANCH/,
  )
  await git(up, 'branch', '-D', 'durable')
  expect((await sync.check(await config(), false))!.text).toMatch(
    /^upstream-sync refused: upstream\/durable no longer exists/,
  )
})

it('ask mode reports once and changes nothing; skip silences that range', async () => {
  const { up, clone, sync, flag, one, status } = await setup()
  const before = await head(clone)
  await commit(up, 'server.ts', 'x')
  const message = (await sync.tick())[0]
  expect(message.text).toMatch(/^upstream-sync pending: 1 HazAT commits/)
  expect(message.id).toMatch(/^upstream-sync:pending:/)
  expect(inputOf(message)).toMatch(/send no card/)
  expect((await status()).state).toBe('pending')
  expect(await head(clone)).toBe(before)
  await flag('check')
  expect(await one(sync.tick())).toBe('')
  await flag('skip')
  await sync.tick()
  expect((await status()).state).toBe('skipped')
  await flag('check')
  expect(await one(sync.tick())).toBe('')
})

it('approve merges, runs the checks with the step, pushes to the fork and fast-forwards the clone', async () => {
  const seen = (step: string) => `cp "$STATE/status.json" "$STATE/seen-${step}.json"`
  const { up, clone, sync, flag, one, status, stateDir, worktree } = await setup({}, [
    { command: `${seen('install')} # pnpm install --frozen-lockfile`, timeout: 30 },
    { command: `${seen('check')} # pnpm check`, timeout: 30 },
    {
      command: `${seen('test')} && test "$ULTIMATE_LANDER_BASE" # pnpm test:affected`,
      timeout: 30,
    },
  ])
  process.env.STATE = stateDir
  try {
    await commit(up, 'up.txt', 'theirs')
    await sync.tick()
    await flag('approve')
    const text = await one(sync.tick())
    expect(text).toMatch(/^upstream-sync merged: 1 HazAT commits .*pushed to origin/)
    expect(await head(clone)).toBe(await originHead(clone))
    expect(existsSync(join(clone, 'up.txt')) && existsSync(join(clone, 'fork.txt'))).toBe(true)
    expect((await status()).state).toBe('merged')
    expect(existsSync(worktree)).toBe(false)
    for (const step of ['install', 'check', 'test']) {
      const seenStatus = JSON.parse(await readFile(join(stateDir, `seen-${step}.json`), 'utf8'))
      expect(seenStatus).toMatchObject({ state: 'checking', step })
    }
  } finally {
    delete process.env.STATE
  }
})

it('auto-merge lands at the daily time once a day and says when the core needs a restart', async () => {
  const { up, clone, sync, writePrefs, setNow, one, status } = await setup()
  await writePrefs({ autoMerge: true })
  await commit(up, 'pnpm-lock.yaml', 'v2')
  setNow('2026-11-30T05:30:00Z')
  expect(await one(sync.tick())).toBe('')
  setNow('2026-11-30T06:01:00Z')
  expect(await one(sync.tick())).toMatch(/merged.*restart owed/)
  expect((await status()).restart).toBe(true)
  expect(await originHead(clone)).toBe(await head(clone))
  expect(await one(sync.tick())).toBe('')
})

it('a range that adds a migration guide waits for an approve even with auto-merge on, and names the guide', async () => {
  const { up, clone, sync, config, status } = await setup({ autoMerge: true })
  const before = await head(clone)
  await mkdir(join(up, 'migrations'))
  await commit(up, 'migrations/2026.12.0-v2.md', 'Before switching: back up')
  const message = await sync.check(await config(), false)
  expect(message!.text).toMatch(/^upstream-sync pending: .*migrations\/2026\.12\.0-v2\.md/)
  expect(await head(clone)).toBe(before)
  expect(await sync.check(await config(), true)).toMatchObject({
    text: expect.stringMatching(/^upstream-sync merged:/),
  })
  expect((await status()).migrations).toEqual(['migrations/2026.12.0-v2.md'])
})

it('a failing check lands nothing and reports the tail', async () => {
  const { up, clone, sync, config } = await setup({ autoMerge: true }, [
    { command: 'echo broken; exit 3', timeout: 30, retry: 1 },
  ])
  const before = await head(clone)
  await commit(up, 'up.txt', 'theirs')
  const message = await sync.check(await config(), false)
  expect(message!.text).toMatch(/^upstream-sync failed: `echo broken; exit 3` failed \(exit 3\)/)
  expect(message!.text).toMatch(/broken/)
  expect(await head(clone)).toBe(before)
  expect(await originHead(clone)).toBe(before)
})

it('a conflict waits in the scratch worktree; approving early keeps it waiting; resolved, approve lands it', async () => {
  const { up, clone, sync, config, flag, one, status, worktree } = await setup({ autoMerge: true })
  await commit(up, 'fork.txt', 'theirs')
  await commit(up, 'other.txt', 'theirs')
  expect((await sync.check(await config(), false))!.text).toMatch(/conflicts in fork.txt/)
  expect(await sync.check(await config(), false)).toBeUndefined()
  await flag('approve')
  expect(await one(sync.tick())).toMatch(/conflicts remain in fork.txt/)
  expect((await status()).state).toBe('conflict')
  await writeFile(join(worktree, 'fork.txt'), 'both')
  await git(worktree, 'add', 'fork.txt')
  await flag('approve')
  expect(await one(sync.tick())).toMatch(/merged/)
  expect(await readFile(join(clone, 'fork.txt'), 'utf8')).toBe('both')
})

it('a dirty clone is refused once, not every check', async () => {
  const { up, clone, sync, config } = await setup()
  await commit(up, 'up.txt', 'theirs')
  await writeFile(join(clone, 'fork.txt'), 'edited')
  expect((await sync.check(await config(), false))!.text).toMatch(/uncommitted changes/)
  expect(await sync.check(await config(), false)).toBeUndefined()
})

it('Merge again after a failed check of a resolved conflict checks that resolution, not a fresh merge', async () => {
  const { up, sync, writePrefs, config, flag, one, status, worktree } = await setup({
    autoMerge: true,
  })
  await commit(up, 'fork.txt', 'theirs')
  await sync.check(await config(), false)
  await writeFile(join(worktree, 'fork.txt'), 'both')
  await git(worktree, 'commit', '-qam', 'resolved')
  await writePrefs({ autoMerge: true, checks: [{ command: 'exit 1', timeout: 30 }] })
  await flag('approve')
  expect(await one(sync.tick())).toMatch(/^upstream-sync failed/)
  expect((await status()).state).toBe('failed')
  await writePrefs({ autoMerge: true })
  await flag('approve')
  expect(await one(sync.tick())).toMatch(/^upstream-sync merged/)
})

it('pushes before the fast-forward: when another machine merged the target first, the clone stays put', async () => {
  const { up, clone, sync, writePrefs, config, dir, status } = await setup({ autoMerge: true })
  await commit(up, 'up.txt', 'theirs')
  const before = await head(clone)
  const other = join(dir, 'other')
  await runGit(dir, 'clone', '-q', join(dir, 'fork.git'), other)
  await git(other, 'pull', '-q', '--no-rebase', '--no-edit', up, 'durable')
  await writePrefs({ checks: [{ command: `git -C ${other} push -q origin main`, timeout: 30 }] })
  const message = await sync.check(await config(), false)
  expect(message!.text).toMatch(/^upstream-sync current: another machine merged/)
  expect((await status()).state).toBe('current')
  expect(await head(clone)).toBe(before)
  expect(await originHead(clone)).toBe(await head(other))
})

it('an unreachable origin keeps the merge, retries the push a minute later, then fast-forwards and tells @ultimate', async () => {
  const { up, clone, sync, writePrefs, config, dir, setNow, one, status } = await setup({
    autoMerge: true,
  })
  await commit(up, 'up.txt', 'theirs')
  const before = await head(clone)
  const fork = join(dir, 'fork.git')
  await writePrefs({ checks: [{ command: `mv ${fork} ${fork}.away`, timeout: 30 }] })
  setNow('2026-11-30T05:00:00Z')
  expect((await sync.check(await config(), false))!.text).toMatch(/merged: .*not pushed yet/)
  expect(await head(clone)).toBe(before)
  await rename(`${fork}.away`, fork)
  setNow('2026-11-30T05:00:30Z')
  expect(await one(sync.tick())).toBe('')
  setNow('2026-11-30T05:01:00Z')
  expect(await one(sync.tick())).toMatch(
    /^upstream-sync pushed: merge \w+ \(1 HazAT commits .*the clone fast-forwarded/,
  )
  expect(await head(clone)).not.toBe(before)
  expect(await head(clone)).toBe(await originHead(clone))
  expect((await status()).message).toMatch(/pushed to origin; /)
})

it('a failed push over one transport is retried over the other', async () => {
  const { up, clone, sync, config, dir } = await setup({ autoMerge: true })
  await commit(up, 'up.txt', 'theirs')
  await git(clone, 'remote', 'set-url', 'origin', 'git@github.com:someone/fork.git')
  await git(clone, 'config', `url.${dir}/.insteadOf`, 'git@github.com:someone/')
  await git(clone, 'config', '--add', `url.${dir}/.insteadOf`, 'https://github.com/someone/')
  await git(clone, 'config', `url.${dir}/missing/.pushInsteadOf`, 'git@github.com:someone/')
  expect((await sync.check(await config(), false))!.text).toMatch(/merged: .*pushed to origin/)
  expect(await head(clone)).toBe(await originHead(clone))
})

it('a host restarted between the checks and the push: recover says merged, the next pass pushes', async () => {
  const { up, clone, sync, writePrefs, config, dir, setStatus, status, one } = await setup({
    autoMerge: true,
  })
  await commit(up, 'up.txt', 'theirs')
  const before = await head(clone)
  const fork = join(dir, 'fork.git')
  await writePrefs({ checks: [{ command: `mv ${fork} ${fork}.away`, timeout: 30 }] })
  await sync.check(await config(), false)
  await rename(`${fork}.away`, fork)
  await setStatus({ state: 'checking', step: 'test' })
  const messages = await sync.pass({ recovered: false })
  expect(messages.map((m) => m.text).join('\n')).toMatch(/^upstream-sync pushed/)
  expect((await status()).state).toBe('merged')
  expect(await head(clone)).not.toBe(before)
  expect(await head(clone)).toBe(await originHead(clone))
  expect(await one(sync.tick())).toBe('')
})

it('a host restarted during the checks turns checking into failed, so Merge again works', async () => {
  const { up, clone, sync, flag, one, setStatus, status } = await setup()
  await commit(up, 'up.txt', 'theirs')
  await sync.tick()
  await setStatus({ base: await head(clone), state: 'checking', step: 'check' })
  expect((await sync.recover())!.text).toMatch(
    /^upstream-sync failed: The checks stopped during check/,
  )
  expect((await status()).state).toBe('failed')
  await flag('approve')
  expect(await one(sync.tick())).toMatch(/merged/)
})

it('a restart during the checks of a resolved conflict keeps the resolution', async () => {
  const { up, sync, config, worktree, setStatus, status, flag, one } = await setup({
    autoMerge: true,
  })
  await commit(up, 'fork.txt', 'theirs')
  await sync.check(await config(), false)
  await writeFile(join(worktree, 'fork.txt'), 'both')
  await git(worktree, 'commit', '-qam', 'resolved')
  await setStatus({ state: 'checking', step: 'check' })
  expect(await sync.recover()).toBeUndefined()
  expect((await status()).state).toBe('conflict')
  await flag('approve')
  expect(await one(sync.tick())).toMatch(/merged/)
})

it('a failed fetch retries T apart and recovers, and an approve survives the retry', async () => {
  const { up, clone, sync, dir, flag, one, status, memory, setNow } = await setup({
    fetchRetries: 3,
    fetchRetryDelay: 600,
  })
  await commit(up, 'up.txt', 'theirs')
  await sync.tick()
  await git(clone, 'remote', 'set-url', 'upstream', join(dir, 'missing'))
  await flag('approve')
  expect(await one(sync.tick())).toBe('')
  const retrying = await status()
  expect(retrying.state).toBe('retrying')
  expect(retrying.message).toMatch(
    /^Fetch failed; retry 1 of 3 at 02:10 \(then merges, as approved\)/,
  )
  expect(retrying.target).toBeTruthy()
  setNow('2026-11-30T07:05:00Z')
  expect(await one(sync.tick())).toBe('')
  await git(clone, 'remote', 'set-url', 'upstream', up)
  setNow('2026-11-30T07:10:00Z')
  expect(await one(sync.tick())).toMatch(/^upstream-sync merged/)
  const { fetchFailures, retryAt } = await memory()
  expect([fetchFailures, retryAt]).toEqual([undefined, undefined])
})

it('a fetch that fails N + 1 times is refused once', async () => {
  const { clone, sync, dir, flag, one, status, setNow } = await setup({
    fetchRetries: 2,
    fetchRetryDelay: 3600,
  })
  await git(clone, 'remote', 'set-url', 'upstream', join(dir, 'missing'))
  setNow('2026-11-30T06:00:00Z')
  await sync.tick()
  expect((await status()).message).toMatch(/retry 1 of 2 at 02:00/)
  setNow('2026-11-30T07:00:00Z')
  await sync.tick()
  setNow('2026-11-30T08:00:00Z')
  expect(await one(sync.tick())).toMatch(/^upstream-sync refused: fetch failed after 2 retries/)
  setNow('2026-11-30T09:00:00Z')
  expect(await one(sync.tick())).toBe('')
  await flag('check')
  await sync.tick()
  expect((await status()).state).toBe('retrying')
})

it('conflictResolved: only a committed merge of the target without markers counts', async () => {
  const { up, sync, config, worktree, status, dir } = await setup({ autoMerge: true })
  await commit(up, 'fork.txt', 'theirs')
  await sync.check(await config(), false)
  const { target, conflicts } = await status()
  expect(await conflictResolved(worktree, target, conflicts)).toBe(false)
  await git(worktree, 'add', 'fork.txt')
  await git(worktree, 'commit', '-q', '--no-edit')
  expect(await conflictResolved(worktree, target, conflicts)).toBe(false)
  await writeFile(join(worktree, 'fork.txt'), 'both')
  await git(worktree, 'commit', '-q', '--amend', '--no-edit', '-a')
  expect(await conflictResolved(worktree, target, conflicts)).toBe(true)
  expect(await conflictResolved(worktree, await head(worktree, 'HEAD^1'), conflicts)).toBe(false)
  expect(await conflictResolved(join(dir, 'missing'), target, conflicts)).toBe(false)
})

it('a failed check of a resolved conflict survives a plain check and a refusal; approve then lands that resolution', async () => {
  const { up, clone, sync, writePrefs, config, flag, one, status, worktree } = await setup({
    autoMerge: true,
  })
  await commit(up, 'fork.txt', 'theirs')
  await sync.check(await config(), false)
  await writeFile(join(worktree, 'fork.txt'), 'both')
  await git(worktree, 'commit', '-qam', 'resolved')
  const resolution = await head(worktree)
  await writePrefs({ checks: [{ command: 'exit 1', timeout: 30 }] })
  await flag('approve')
  expect(await one(sync.tick())).toMatch(/^upstream-sync failed/)
  await writePrefs({})
  await flag('check')
  expect(await one(sync.tick())).toBe('')
  expect((await status()).state).toBe('failed')
  expect(await head(worktree)).toBe(resolution)
  await writeFile(join(clone, 'fork.txt'), 'dirty')
  await flag('check')
  expect(await one(sync.tick())).toMatch(/^upstream-sync refused: .*uncommitted changes/)
  await git(clone, 'checkout', '--', 'fork.txt')
  await flag('approve')
  expect(await one(sync.tick())).toMatch(/^upstream-sync merged/)
  expect(await readFile(join(clone, 'fork.txt'), 'utf8')).toBe('both')
})

it('a host stopped between the push and the fast-forward finishes the fast-forward on the next pass', async () => {
  const { up, clone, sync, writePrefs, config, setStatus, status } = await setup({
    autoMerge: true,
  })
  await commit(up, 'up.txt', 'theirs')
  const before = await head(clone)
  await writePrefs({ checks: [{ command: `echo mine > ${join(clone, 'up.txt')}`, timeout: 30 }] })
  await sync.check(await config(), false).catch((error: unknown) => error)
  const pushed = await originHead(clone)
  expect(pushed).not.toBe(before)
  expect(await head(clone)).toBe(before)
  await rm(join(clone, 'up.txt'))
  await setStatus({ state: 'checking', step: 'test' })
  const messages = await sync.pass({ recovered: false })
  expect(messages.map((m) => m.text).join('\n')).toMatch(
    /^upstream-sync pushed: .*the clone fast-forwarded/,
  )
  expect((await status()).state).toBe('merged')
  expect(await head(clone)).toBe(pushed)
})

it('landing a resolved conflict with uncommitted edits in the worktree fails before the checks', async () => {
  const { up, clone, sync, config, flag, one, worktree } = await setup({ autoMerge: true })
  await commit(up, 'fork.txt', 'theirs')
  await sync.check(await config(), false)
  await writeFile(join(worktree, 'fork.txt'), 'both')
  await git(worktree, 'commit', '-qam', 'resolved')
  await writeFile(join(worktree, 'README.md'), 'edited after the commit')
  const before = await head(clone)
  await flag('approve')
  expect(await one(sync.tick())).toMatch(/^upstream-sync failed: .*has uncommitted changes/)
  expect(await head(clone)).toBe(before)
})

it('a landing that moves the clone during the checks of a resolved merge is merged in, checked again and lands', async () => {
  const { dir, up, clone, sync, writePrefs, config, flag, one, worktree } = await setup({
    autoMerge: true,
  })
  await commit(up, 'fork.txt', 'theirs')
  await sync.check(await config(), false)
  await writeFile(join(worktree, 'fork.txt'), 'both')
  await git(worktree, 'commit', '-qam', 'resolved')
  const target = await head(up)
  const runs = join(dir, 'runs')
  const landing = `git -C ${clone} -c user.name=t -c user.email=t@t commit -q --allow-empty -m landed`
  await writePrefs({
    checks: [
      {
        command: `echo >> ${runs}; test -e ${runs}.moved || { touch ${runs}.moved; ${landing}; }`,
        timeout: 30,
      },
    ],
  })
  await flag('approve')
  expect(await one(sync.tick())).toMatch(/^upstream-sync merged/)
  expect((await readFile(runs, 'utf8')).length).toBe(2)
  expect(await git(clone, 'log', '-1', '--format=%s', 'HEAD^1')).toBe('landed')
  expect(await head(clone, 'HEAD^2')).toBe(target)
  expect(await readFile(join(clone, 'fork.txt'), 'utf8')).toBe('both')
  expect(await originHead(clone)).toBe(await head(clone))
})

it('waits for a landing that holds the landing lock, then leaves the clone it moved alone', async () => {
  const { up, clone, sync, config } = await setup({ autoMerge: true })
  await commit(up, 'up.txt', 'theirs')
  const before = await head(clone)
  const asked = Promise.withResolvers<void>()
  sync.env.whileHoldingLandingLock = (source, move) => {
    asked.resolve()
    return whileHoldingLandingLock(source, move)
  }
  const { syncing, seen } = await whileHoldingLandingLock(clone, async () => {
    const pass = sync.check(await config(), false)
    await Promise.race([asked.promise, pass])
    const headWhileHeld = await head(clone)
    await commit(clone, 'landed.txt', 'landing')
    return { syncing: pass, seen: headWhileHeld }
  })
  const landed = await head(clone)
  expect((await syncing)!.text).toMatch(/^upstream-sync merged: .*the clone had moved/)
  expect(seen).toBe(before)
  expect(await head(clone)).toBe(landed)
  expect(await git(clone, 'status', '--porcelain')).toBe('')
  expect(await git(clone, 'log', '-1', '--format=%P', await originHead(clone))).toBe(
    `${before} ${await head(up)}`,
  )
})

// 2026-12-27: a merge of package updates announced a restart, but the host kept running on the old packages.
it('a merge that changes only the lockfile restarts the host that syncs, once', async () => {
  const { up, clone, sync, config, dir } = await setup({ autoMerge: true, autoRestart: true })
  const installed = join(clone, 'node_modules/.pnpm/lock.yaml')
  await mkdir(join(clone, 'node_modules/.pnpm'), { recursive: true })
  await writeFile(installed, 'v1')
  const beforeBoot = new Date(performance.timeOrigin - 60_000)
  await utimes(installed, beforeBoot, beforeBoot)
  const hostOf = (projectRoot: string) => {
    const restart = vi.fn<ExtensionHost['restart']>(
      async () => 'A core swap is already in progress',
    )
    const resources = new Map<string, unknown>()
    const host = createTestExtensionHost({
      userHome: dir,
      ultimateRoot: clone,
      projectRoot,
      coreChanged: () => false,
      need: () => ({ whileHoldingLandingLock }),
      resource<T>(key: string, create: () => T): T {
        if (!resources.has(key)) resources.set(key, create())
        return resources.get(key) as T
      },
      restart,
      notice: vi.fn<ExtensionHost['notice']>(),
    })
    return { host, restart }
  }
  const syncing = hostOf(clone)
  const otherProject = hostOf(up)
  await rememberBootPackages(syncing.host)
  await rememberBootPackages(otherProject.host)

  await commit(up, 'pnpm-lock.yaml', 'v2')
  expect((await sync.check(await config(), false))!.text).toMatch(/the host restarts by itself/)
  await writeFile(installed, 'v2')
  const stateDir = stateDirOf(dir)
  await mkdir(stateDir, { recursive: true })
  await writeFile(join(stateDir, 'status.json'), JSON.stringify(await sync.status()))
  await writeFile(
    join(dir, '.ultimate/settings.json'),
    JSON.stringify({ upstreamSync: { autoRestart: true } }),
  )

  await restartAfterMerge(otherProject.host)
  expect(otherProject.restart).not.toHaveBeenCalled()
  await restartAfterMerge(syncing.host)
  await restartAfterMerge(syncing.host)
  expect(syncing.restart).toHaveBeenCalledOnce()
})
