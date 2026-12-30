import { existsSync } from 'node:fs'
import { mkdir, readFile, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import { exec } from '../../lib/exec.ts'
import { fetchOrigin, otherTransport } from '../../lib/fast-forward.ts'
import { readJson, writeJson } from '../../lib/json-file.ts'
import { needsRestart } from '../../lib/layers.ts'
import type { WorkspaceService } from '../workspaces/api.ts'
import type { Check, Freshness, HostFile, Message, Prefs, Status } from './refs.ts'

export const FRESHNESS: readonly Freshness[] = ['latest', 'quiet', '24h', '48h']

export type Config = Prefs & { at: string; branch: string; checks: Check[] }

type Memory = {
  day?: string
  retryAt?: number
  reported?: string
  skipped?: string
  fetchFailures?: number
  retryApproved?: boolean
  landed?: string
  pushAt?: number
}

export const CHECKS: Check[] = [
  { command: 'pnpm install --frozen-lockfile --prefer-offline', timeout: 600 },
  { command: 'pnpm check', timeout: 600 },
  { command: 'pnpm test:affected', timeout: 1200, retry: 1 },
]
const UPSTREAM_BRANCH = 'durable'
const QUIET_MS = 3 * 3600_000
const RETRY_MS = 3600_000
export const PUSH_RETRY_MS = 60_000
const GIT_TIMEOUT_MS = 300_000
const MAX_BASE_MOVES = 3

const count = (value: unknown, fallback: number, min: number) =>
  typeof value === 'number' && Number.isInteger(value) && value >= min ? value : fallback
export const validAt = (value: unknown): value is string =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)

export function readPrefs(
  settings: Record<string, unknown>,
): Prefs & { branch: string; checks: Check[] } {
  const s = (settings.upstreamSync ?? {}) as Record<string, unknown>
  return {
    autoMerge: s.autoMerge === true,
    autoRestart: s.autoRestart === true,
    freshness: FRESHNESS.includes(s.freshness as Freshness) ? (s.freshness as Freshness) : '24h',
    timeZone: typeof s.timeZone === 'string' ? s.timeZone : 'America/New_York',
    fetchRetries: count(s.fetchRetries, 3, 0),
    fetchRetryDelay: count(s.fetchRetryDelay, 3600, 1),
    branch: typeof s.branch === 'string' ? s.branch : 'main',
    checks: Array.isArray(s.checks) ? (s.checks as Check[]) : CHECKS,
  }
}

export async function readHostFile(stateDir: string): Promise<HostFile> {
  const value = await readJson<unknown>(join(stateDir, 'host.json'), {})
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${join(stateDir, 'host.json')} must be a JSON object; fix or delete it`)
  const file = value as Record<string, unknown>
  return {
    ...(typeof file.enabled === 'boolean' ? { enabled: file.enabled } : {}),
    ...(validAt(file.at) ? { at: file.at } : {}),
    ...(typeof file.project === 'string' ? { project: file.project } : {}),
  }
}

export async function readConfig(settingsPath: string, stateDir: string): Promise<Config> {
  const settings = await readJson<Record<string, unknown>>(settingsPath, {})
  return { ...readPrefs(settings), at: (await readHostFile(stateDir)).at ?? '01:00' }
}

export function localTime(now: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  )
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: +parts.hour * 60 + +parts.minute,
    clock: `${parts.hour}:${parts.minute}`,
  }
}

export const stepOf = (command: string) =>
  /\binstall\b/.test(command) ? 'install' : /\btest/.test(command) ? 'test' : 'check'

export function due(config: Pick<Config, 'at' | 'timeZone'>, memory: Memory, now: Date) {
  const { day, minutes } = localTime(now, config.timeZone)
  const [h, m] = config.at.split(':').map(Number)
  return memory.day !== day && minutes >= h * 60 + m ? day : undefined
}

type Run = { ok: boolean; out: string; err: string }
const nonInteractive = () => ({ ...process.env, GIT_TERMINAL_PROMPT: '0' })

async function tryGit(cwd: string, ...args: string[]): Promise<Run> {
  try {
    const { stdout, stderr } = await exec('git', args, {
      cwd,
      env: nonInteractive(),
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    })
    return { ok: true, out: stdout.trim(), err: stderr.trim() }
  } catch (error) {
    const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string }
    return { ok: false, out: stdout.trim(), err: stderr.trim() || String(error) }
  }
}

async function git(cwd: string, ...args: string[]) {
  const result = await tryGit(cwd, ...args)
  if (!result.ok) throw new Error(`git ${args.join(' ')}: ${result.err || result.out}`)
  return result.out
}

const lines = (text: string) => text.split('\n').filter(Boolean)
const short = (sha?: string) => sha?.slice(0, 8) ?? ''

export async function conflictResolved(
  worktree: string,
  target: string | undefined,
  conflicts: string[] = [],
) {
  if (!target || !existsSync(worktree)) return false
  const unmerged = await tryGit(worktree, 'diff', '--name-only', '--diff-filter=U')
  if (!unmerged.ok || unmerged.out) return false
  if ((await tryGit(worktree, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')).ok) return false
  const second = await tryGit(worktree, 'rev-parse', '-q', '--verify', 'HEAD^2')
  if (!second.ok || second.out !== target) return false
  for (const file of conflicts) {
    const text = await readFile(join(worktree, file), 'utf8').catch(ignoring(isMissing))
    if (text !== undefined && /^(<{7}|>{7}) /m.test(text)) return false
  }
  return true
}

export async function pickTarget(clone: string, ref: string, freshness: Freshness, now: Date) {
  if (freshness === 'latest') return git(clone, 'rev-parse', ref)
  if (freshness === 'quiet') {
    const newest = Number(await git(clone, 'log', '-1', '--format=%ct', ref)) * 1000
    return now.getTime() - newest >= QUIET_MS ? git(clone, 'rev-parse', ref) : undefined
  }
  const hours = freshness === '24h' ? 24 : 48
  const before = new Date(now.getTime() - hours * 3600_000).toISOString()
  return (
    (await git(clone, 'rev-list', '-1', '--first-parent', `--before=${before}`, ref)) || undefined
  )
}

export function layersOf(files: string[]) {
  const layers = new Set<string>()
  for (const file of files) {
    if (/^(server|shared)\//.test(file)) layers.add('server')
    else if (file === 'pnpm-lock.yaml' || file.startsWith('patches/')) layers.add('lockfile')
    else if (file.startsWith('bin/')) layers.add('bin')
    else layers.add('extensions/web')
  }
  return [...layers].toSorted()
}

const restartNote = (config: Config, status: Pick<Status, 'restart' | 'migrations'>) =>
  status.restart
    ? config.autoRestart && !status.migrations?.length
      ? 'the host restarts by itself once the clone holds the merge'
      : 'restart owed (Restart now on the update item)'
    : 'reloads by itself'
const migrationGuides = (added: string[]) =>
  added.filter((file) => /^migrations\/[^/]+\.md$/.test(file) && file !== 'migrations/README.md')
const mergedMessage = (
  config: Config,
  status: { count?: number; merge: string; restart?: boolean; migrations?: string[] },
  push: string,
) =>
  `Merged ${status.count} HazAT commits (${short(status.merge)}), ${push}; ${restartNote(config, status)}.`
const pushedNote = (moved: boolean) =>
  moved
    ? 'pushed to origin'
    : 'pushed to origin; the clone had moved, so the update item fast-forwards it'
const NO_RETRY = { fetchFailures: undefined, retryAt: undefined, retryApproved: undefined }

export const messageId = (status: Pick<Status, 'state' | 'target' | 'checkedAt'>) =>
  `upstream-sync:${status.state}:${short(status.target) || 'none'}:${status.checkedAt}`

export type Env = {
  stateDir: string
  settingsPath: string
  clone: string
  projectRoot: string
  whileHoldingLandingLock: WorkspaceService['whileHoldingLandingLock']
  now?: () => Date
  log?: (line: string) => void
}

type Info = { base: string; target: string; count: number } & Partial<Status>

const mergeMessage = (info: Info) =>
  `Merge HazAT/ultimate ${short(info.target)} (${info.count} commits)`

export class Sync {
  readonly env: Env
  constructor(env: Env) {
    this.env = env
  }
  private path = (name: string) => join(this.env.stateDir, name)
  private now = () => (this.env.now ? this.env.now() : new Date())
  private log = (line: string) => this.env.log?.(line)
  private config = () => readConfig(this.env.settingsPath, this.env.stateDir)
  private read = <T>(name: string, fallback: T) => readJson<T>(this.path(name), fallback)
  private async write(name: string, value: unknown) {
    await mkdir(this.env.stateDir, { recursive: true })
    await writeJson(this.path(name), value)
  }
  status = () => this.read<Status | undefined>('status.json', undefined)
  private memory = () => this.read<Memory>('memory.json', {})
  private async remember(patch: Partial<Memory>) {
    await this.write('memory.json', { ...(await this.memory()), ...patch })
  }
  private async prior() {
    const status = await this.status()
    if (!status?.retryOf) return status
    return status.retryOf && { ...status, ...status.retryOf, retryOf: undefined }
  }
  private async take(flag: string) {
    if (!existsSync(this.path(flag))) return false
    await rm(this.path(flag), { force: true })
    return true
  }
  private worktree = () => this.path('merge')
  private async dropWorktree() {
    await tryGit(this.env.clone, 'worktree', 'remove', '--force', this.worktree())
    await rm(this.worktree(), { recursive: true, force: true })
    await tryGit(this.env.clone, 'worktree', 'prune')
  }

  async inactive(): Promise<string | undefined> {
    const file = await readHostFile(this.env.stateDir)
    if (file.enabled === false) return 'off on this machine'
    const [project, owner] = await Promise.all([
      realpath(this.env.projectRoot),
      realpath(file.project ?? this.env.clone).catch(ignoring(isMissing)),
    ])
    if (project !== owner) return `another project runs it (${file.project ?? this.env.clone})`
    if (!(await tryGit(this.env.clone, 'remote', 'get-url', 'upstream')).ok)
      return 'no upstream remote in the clone'
    return undefined
  }

  async pass(thisProcess: { recovered: boolean }): Promise<Message[]> {
    if (await this.inactive()) return []
    const recovered = thisProcess.recovered ? undefined : await this.recover()
    thisProcess.recovered = true
    return [...(recovered ? [recovered] : []), ...(await this.tick())]
  }

  async tick(): Promise<Message[]> {
    const config = await this.config()
    const pushed = await this.pushLanded(config)
    if (pushed) return [pushed]
    if ((await this.memory()).landed) return []
    const fired = await this.flagsAndSchedule(config)
    return fired ? [fired] : []
  }

  private async flagsAndSchedule(config: Config) {
    if (await this.take('skip')) return this.skip(config)
    const carried = (await this.memory()).retryApproved === true
    if (await this.take('approve')) return this.check(config, true)
    if (await this.take('check')) return this.check(config, carried)
    const memory = await this.memory()
    const day = due(config, memory, this.now())
    const retry = memory.retryAt !== undefined && this.now().getTime() >= memory.retryAt
    if (!day && !retry) return undefined
    await this.write('memory.json', { ...memory, ...(day ? { day } : {}), retryAt: undefined })
    return this.check(config, carried)
  }

  private async pushMerge(merge: string, branch: string) {
    const refspec = `${merge}:refs/heads/${branch}`
    const pushed = await tryGit(this.env.clone, 'push', '--quiet', 'origin', refspec)
    if (pushed.ok) return pushed
    const configured = await tryGit(this.env.clone, 'config', '--get', 'remote.origin.pushurl')
    const url = configured.ok
      ? configured.out
      : (await tryGit(this.env.clone, 'config', '--get', 'remote.origin.url')).out
    const alternative = otherTransport(url)
    if (!alternative) return pushed
    const retried = await tryGit(this.env.clone, 'push', '--quiet', alternative, refspec)
    return retried.ok
      ? retried
      : { ...retried, err: `${pushed.err}\nRetry over ${alternative}: ${retried.err}` }
  }

  private async fetchOriginOk() {
    try {
      await fetchOrigin((...args) => git(this.env.clone, ...args))
      return true
    } catch (error) {
      this.log(`fetch of origin failed: ${String(error)}`)
      return false
    }
  }

  private async contains(ancestor: string, ref: string) {
    return (await tryGit(this.env.clone, 'merge-base', '--is-ancestor', ancestor, ref)).ok
  }

  private fastForwardClone(config: Config, base: string, merge: string) {
    const clone = this.env.clone
    return this.env.whileHoldingLandingLock(clone, async () => {
      const head = await git(clone, 'rev-parse', 'HEAD')
      if (head === merge) return true
      if (
        head !== base ||
        (await git(clone, 'rev-parse', '--abbrev-ref', 'HEAD')) !== config.branch
      ) {
        this.log(
          `pushed ${short(merge)}, but ${clone} moved from ${short(base)}; the update item fast-forwards it`,
        )
        return false
      }
      await git(clone, 'merge', '--quiet', '--ff-only', merge)
      return true
    })
  }

  private async mergedStatus(config: Config, info: Partial<Status>, merge: string, note: string) {
    const files = lines(await git(this.env.clone, 'diff', '--name-only', info.base!, merge))
    const restart = needsRestart(files)
    return {
      ...info,
      state: 'merged' as const,
      step: undefined,
      merge,
      layers: layersOf(files),
      restart,
      conflicts: undefined,
      log: undefined,
      message: mergedMessage(config, { ...info, merge, restart }, note),
    }
  }

  private async pushOutcome(config: Config, merge: string, target: string) {
    const pushed = await this.pushMerge(merge, config.branch)
    if (pushed.ok) return { kind: 'pushed' as const }
    if (!(await this.fetchOriginOk())) return { kind: 'offline' as const, why: pushed.err }
    const remote = `refs/remotes/origin/${config.branch}`
    if (await this.contains(merge, remote)) return { kind: 'pushed' as const }
    if (await this.contains(target, remote)) return { kind: 'elsewhere' as const }
    return { kind: 'rejected' as const, why: pushed.err }
  }

  private async pushLanded(config: Config): Promise<Message | undefined> {
    const memory = await this.memory()
    const landed = memory.landed
    if (!landed || this.now().getTime() < (memory.pushAt ?? 0)) return undefined
    const status = await this.status()
    const [base, target] = lines(
      await git(this.env.clone, 'rev-parse', `${landed}^1`, `${landed}^2`),
    )
    const outcome = await this.pushOutcome(config, landed, target)
    if (outcome.kind === 'offline') {
      await this.remember({ pushAt: this.now().getTime() + PUSH_RETRY_MS })
      this.log(
        `push of merge ${short(landed)} to origin failed, retried in a minute: ${outcome.why}`,
      )
      return undefined
    }
    const info = { ...status, base, target, count: status?.count ?? 0 }
    if (outcome.kind !== 'pushed') {
      await this.remember({ landed: undefined, pushAt: undefined })
      await this.dropWorktree()
    }
    if (outcome.kind === 'elsewhere') return this.mergedElsewhere(config, info)
    if (outcome.kind === 'rejected')
      return this.failed(
        config,
        info,
        `Pushing merge ${short(landed)} to origin was refused: ${outcome.why}`,
      )
    const moved = await this.fastForwardClone(config, base, landed)
    await this.remember({ landed: undefined, pushAt: undefined })
    await this.dropWorktree()
    const next = await this.mergedStatus(config, info, landed, pushedNote(moved))
    await this.setStatus(config, next)
    return {
      id: `upstream-sync:pushed:${landed}`,
      text: `upstream-sync pushed: merge ${short(landed)} (${info.count} HazAT commits up to ${short(target)}) reached origin on a later try; ${moved ? 'the clone fast-forwarded' : 'the clone had moved, so the update item fast-forwards it'}; touches ${next.layers.join(', ')}; ${restartNote(config, next)}.`,
    }
  }

  async recover(): Promise<Message | undefined> {
    const status = await this.status()
    if (status?.state !== 'checking') return undefined
    const config = await this.config()
    const { landed } = await this.memory()
    const parent =
      landed && (await tryGit(this.env.clone, 'rev-parse', '-q', '--verify', `${landed}^1`)).out
    if (landed && status.base && parent === status.base) {
      await this.remember({ pushAt: undefined })
      await this.setStatus(config, {
        ...status,
        state: 'merged',
        step: undefined,
        merge: landed,
        message: `The checks of ${status.count} HazAT commits passed as ${short(landed)}; the host restarted before the push or the fast-forward, which the next pass finishes.`,
      })
      return undefined
    }
    if (
      status.conflicts?.length &&
      (await conflictResolved(this.worktree(), status.target, status.conflicts))
    ) {
      await this.setStatus(config, {
        ...status,
        state: 'conflict',
        step: undefined,
        message: `The checks of the resolved merge stopped during ${status.step ?? 'a step'} (the host restarted); approve to run them again.`,
      })
      return undefined
    }
    return this.failed(
      config,
      { ...status, step: undefined },
      `The checks stopped during ${status.step ?? 'a step'} (the host restarted).`,
    )
  }

  private async setStatus(
    config: Config,
    status: Omit<Status, 'checkedAt' | 'mode' | 'freshness'>,
  ) {
    const full: Status = {
      ...status,
      checkedAt: this.now().toISOString(),
      mode: config.autoMerge ? 'auto-merge' : 'ask',
      freshness: config.freshness,
    }
    await this.write('status.json', full)
    this.log(`${full.state}: ${full.message}`)
    return full
  }

  private async fire(
    config: Config,
    status: Omit<Status, 'checkedAt' | 'mode' | 'freshness'>,
    text: string,
  ) {
    const full = await this.setStatus(config, status)
    return { id: messageId(full), text }
  }

  private async skip(config: Config) {
    const status = await this.prior()
    if (!status?.target || !['pending', 'conflict', 'failed'].includes(status.state))
      return undefined
    if (existsSync(this.worktree())) await this.dropWorktree()
    await this.remember({ ...NO_RETRY, skipped: status.target })
    await this.setStatus(config, {
      ...status,
      conflicts: undefined,
      log: undefined,
      state: 'skipped',
      message: `Skipped ${status.count} HazAT commits up to ${short(status.target)}; the next check reports newer ones.`,
    })
    return undefined
  }

  async check(config: Config, approved: boolean): Promise<Message | undefined> {
    const { branch } = config
    const clone = this.env.clone
    const current = await this.status()
    const previous = await this.prior()
    const held = !!previous?.conflicts?.length && existsSync(this.worktree())
    const refuse = async (message: string) => {
      const repeated = current?.state === 'refused' && current.message === message
      const full = await this.setStatus(
        config,
        held
          ? {
              ...previous,
              state: 'refused',
              message,
              retryOf: { state: previous.state, message: previous.message },
            }
          : { state: 'refused', message },
      )
      return repeated
        ? undefined
        : { id: messageId(full), text: `upstream-sync refused: ${message}` }
    }
    let upstreamHead: string
    try {
      await git(clone, 'fetch', '--quiet', 'upstream')
      upstreamHead = await git(clone, 'ls-remote', 'upstream', `refs/heads/${UPSTREAM_BRANCH}`)
      await fetchOrigin((...args) => git(clone, ...args))
    } catch (error) {
      const memory = await this.memory()
      const failures = (memory.fetchFailures ?? 0) + 1
      const why = error instanceof Error ? error.message : String(error)
      if (failures > config.fetchRetries) {
        await this.write('memory.json', { ...memory, ...NO_RETRY })
        return refuse(
          `fetch failed${config.fetchRetries ? ` after ${config.fetchRetries} retries` : ''}: ${why}`,
        )
      }
      const at = this.now().getTime() + config.fetchRetryDelay * 1000
      await this.write('memory.json', {
        ...memory,
        fetchFailures: failures,
        retryAt: at,
        retryApproved: approved || undefined,
      })
      await this.setStatus(config, {
        ...previous,
        state: 'retrying',
        retryOf: previous && { state: previous.state, message: previous.message },
        message: `Fetch failed; retry ${failures} of ${config.fetchRetries} at ${localTime(new Date(at), config.timeZone).clock}${approved ? ' (then merges, as approved)' : ''}. ${why}`,
      })
      return undefined
    }
    if ((await this.memory()).fetchFailures) await this.remember(NO_RETRY)
    if ((await git(clone, 'rev-parse', '--abbrev-ref', 'HEAD')) !== branch)
      return refuse(`${clone} is not on ${branch}`)
    if (await git(clone, 'status', '--porcelain', '--untracked-files=no'))
      return refuse(`${clone} has uncommitted changes`)
    if (!(await this.contains(`origin/${branch}`, 'HEAD')))
      return refuse(`${clone} is behind origin/${branch}; update it first`)
    const base = await git(clone, 'rev-parse', 'HEAD')

    if (held && !approved) {
      await this.setStatus(config, { ...previous, retryOf: undefined })
      return undefined
    }
    if (
      held &&
      (previous.state === 'conflict' ||
        (previous.state === 'failed' &&
          (await conflictResolved(this.worktree(), previous.target, previous.conflicts))))
    )
      return this.finishConflict(config, previous, base)

    const upstream = `upstream/${UPSTREAM_BRANCH}`
    const problem = !upstreamHead
      ? 'no longer exists'
      : (await tryGit(clone, 'merge-base', 'HEAD', upstream)).ok
        ? undefined
        : 'shares no history with this fork'
    if (problem)
      return refuse(
        `${upstream} ${problem}, so nothing can be merged; set UPSTREAM_BRANCH in extensions/upstream-sync/sync.ts to the branch that carries this app, or turn the sync off in its panel`,
      )
    const target =
      approved && (previous?.state === 'pending' || previous?.state === 'failed') && previous.target
        ? previous.target
        : await pickTarget(clone, upstream, config.freshness, this.now())
    if (!target) {
      await this.remember({ retryAt: this.now().getTime() + RETRY_MS })
      await this.setStatus(config, {
        state: 'waiting',
        message: 'HazAT pushed in the last 3 h; checking again in an hour.',
      })
      return undefined
    }
    const commits = Number(await git(clone, 'rev-list', '--count', `HEAD..${target}`))
    if (!commits) {
      await this.setStatus(config, {
        state: 'current',
        message: 'Up to date with HazAT.',
        base,
        target,
      })
      return undefined
    }
    const info = {
      base,
      target,
      count: commits,
      targetDate: await git(clone, 'log', '-1', '--format=%cI', target),
      layers: layersOf(lines(await git(clone, 'diff', '--name-only', `HEAD...${target}`))),
      migrations: migrationGuides(
        lines(await git(clone, 'diff', '--name-only', '--diff-filter=A', `HEAD...${target}`)),
      ),
      subjects: lines(
        await git(clone, 'log', '--first-parent', '--format=%s', '-8', `HEAD..${target}`),
      ),
    }
    const guides = info.migrations.length
      ? `; it adds the migration guide ${info.migrations.join(', ')}, whose steps come before the merge, so it waits for an approve even with auto-merge on and never restarts by itself`
      : ''
    const summary = `${commits} HazAT commits up to ${short(target)} (${info.targetDate.slice(0, 16)}), touching ${info.layers.join(', ')}${guides}`
    const memory = await this.memory()
    if ((!config.autoMerge || info.migrations.length || memory.skipped === target) && !approved) {
      const seen = memory.reported === target || memory.skipped === target
      const full = await this.setStatus(config, {
        state: memory.skipped === target ? 'skipped' : 'pending',
        message: memory.skipped === target ? `Skipped ${summary}.` : `${summary}. Merge or skip?`,
        ...info,
      })
      if (seen) return undefined
      await this.write('memory.json', { ...memory, reported: target })
      return {
        id: messageId(full),
        text: `upstream-sync pending: ${summary}. Ask the user Merge or Skip (upstream-sync approve / skip).`,
      }
    }
    return this.merge(config, info)
  }

  private async merge(config: Config, info: Info) {
    const worktree = this.worktree()
    await this.dropWorktree()
    await git(this.env.clone, 'worktree', 'add', '--quiet', '--detach', worktree, info.base)
    const merged = await tryGit(
      worktree,
      'merge',
      '--no-ff',
      '--no-edit',
      '-m',
      mergeMessage(info),
      info.target,
    )
    if (!merged.ok) {
      const conflicts = lines(await git(worktree, 'diff', '--name-only', '--diff-filter=U'))
      if (!conflicts.length) throw new Error(`merge failed: ${merged.err || merged.out}`)
      return this.fire(
        config,
        {
          ...info,
          state: 'conflict',
          conflicts,
          message: `Merging ${info.count} HazAT commits conflicts in ${conflicts.length} files; resolve in ${worktree}, commit, then approve.`,
        },
        `upstream-sync conflict: merging ${info.count} HazAT commits (${short(info.target)}) conflicts in ${conflicts.join(', ')}. The merge waits in ${worktree}: resolve it there with the user, commit, then call upstream-sync approve.`,
      )
    }
    return this.checkAndLand(config, info)
  }

  private async finishConflict(config: Config, previous: Status, base: string) {
    const worktree = this.worktree()
    const remaining = lines(await git(worktree, 'diff', '--name-only', '--diff-filter=U'))
    if (remaining.length)
      return this.fire(
        config,
        {
          ...previous,
          state: 'conflict',
          conflicts: remaining,
          message: `Conflicts remain in ${remaining.length} files; resolve them in ${worktree}, commit, then approve.`,
        },
        `upstream-sync conflict: conflicts remain in ${remaining.join(', ')} (${worktree}); nothing landed.`,
      )
    if ((await tryGit(worktree, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')).ok)
      await git(worktree, 'commit', '--quiet', '--no-edit')
    if (await git(worktree, 'status', '--porcelain', '--untracked-files=no'))
      return this.failed(
        config,
        previous,
        `${worktree} has uncommitted changes; commit or discard them there, then approve.`,
      )
    const target = previous.target!
    if (!(await tryGit(worktree, 'merge-base', '--is-ancestor', target, 'HEAD')).ok)
      return this.failed(
        config,
        previous,
        `${worktree} does not hold the merge of ${short(target)}`,
      )
    const info = {
      ...previous,
      base: previous.base!,
      target,
      count: previous.count ?? 0,
    }
    if (previous.base !== base) return this.followBase(config, info, 0)
    if ((await tryGit(worktree, 'rev-parse', '-q', '--verify', 'HEAD^2')).out === base)
      await this.reparent(info)
    return this.checkAndLand(config, info)
  }

  private async reparent(info: Info) {
    const worktree = this.worktree()
    const commit = await git(
      worktree,
      'commit-tree',
      'HEAD^{tree}',
      '-p',
      info.base,
      '-p',
      info.target,
      '-m',
      mergeMessage(info),
    )
    await git(worktree, 'reset', '--quiet', '--hard', commit)
  }

  private async followBase(config: Config, info: Info, moves: number) {
    const clone = this.env.clone
    const worktree = this.worktree()
    if (moves >= MAX_BASE_MOVES)
      return this.failed(
        config,
        info,
        `${clone} moved ${moves} times during the checks (other landings); Merge again once landings are quiet.`,
      )
    if (!(await this.contains(info.base, 'HEAD')))
      return this.failed(
        config,
        info,
        `${clone} was reset away from ${short(info.base)} during the merge; Merge again for a fresh merge.`,
      )
    const next = { ...info, base: await git(clone, 'rev-parse', 'HEAD') }
    await this.setStatus(config, {
      ...next,
      state: 'checking',
      step: undefined,
      message: `${clone} moved to ${short(next.base)}; merging it and checking again.`,
    })
    const merged = await tryGit(worktree, 'merge', '--no-edit', next.base)
    if (!merged.ok) {
      const conflicts = lines(await git(worktree, 'diff', '--name-only', '--diff-filter=U'))
      if (!conflicts.length)
        throw new Error(`merge of ${next.base} failed: ${merged.err || merged.out}`)
      return this.fire(
        config,
        {
          ...next,
          state: 'conflict',
          conflicts,
          message: `${clone} moved to ${short(next.base)} and merging it conflicts in ${conflicts.length} files; resolve in ${worktree}, commit, then approve.`,
        },
        `upstream-sync conflict: ${clone} moved to ${short(next.base)} during the merge of ${info.count} HazAT commits (${short(info.target)}), and merging it conflicts in ${conflicts.join(', ')}. The merge waits in ${worktree}: resolve it there with the user, commit, then call upstream-sync approve.`,
      )
    }
    await this.reparent(next)
    return this.checkAndLand(config, next, moves + 1)
  }

  private failed(config: Config, info: Partial<Status>, message: string, log?: string) {
    return this.fire(
      config,
      { ...info, state: 'failed', step: undefined, message, ...(log ? { log } : {}) },
      `upstream-sync failed: ${message} Nothing landed.${log ? ` Last output:\n${log}` : ''}`,
    )
  }

  private async mergedElsewhere(config: Config, info: Info) {
    return this.fire(
      config,
      {
        ...info,
        state: 'current',
        step: undefined,
        conflicts: undefined,
        log: undefined,
        message: `Another machine merged HazAT ${short(info.target)} into origin first; the update item fast-forwards the clone.`,
      },
      `upstream-sync current: another machine merged ${info.count} HazAT commits up to ${short(info.target)} into origin first; this merge was dropped and the clone was left as it was.`,
    )
  }

  private async runCheck(check: Check, base: string) {
    try {
      await exec('sh', ['-c', check.command], {
        cwd: this.worktree(),
        timeout: check.timeout * 1000,
        env: { ...process.env, ULTIMATE_LANDER_BASE: base },
        maxBuffer: 64 * 1024 * 1024,
      })
      return undefined
    } catch (error) {
      const failure = error as {
        stdout?: string
        stderr?: string
        code?: unknown
        killed?: boolean
      }
      const tail = lines(`${failure.stdout ?? ''}${failure.stderr ?? ''}`.trim())
        .slice(-30)
        .join('\n')
      const why = failure.killed
        ? `timed out after ${check.timeout} s`
        : typeof failure.code === 'number'
          ? `exit ${failure.code}`
          : String(error)
      return { why, tail }
    }
  }

  private async checkAndLand(config: Config, info: Info, moves = 0): Promise<Message | undefined> {
    const clone = this.env.clone
    const { branch } = config
    for (const [index, check] of config.checks.entries()) {
      await this.setStatus(config, {
        ...info,
        state: 'checking',
        step: stepOf(check.command),
        log: undefined,
        message: `Checks running for ${info.count} HazAT commits: \`${check.command}\` (${index + 1} of ${config.checks.length}).`,
      })
      for (let attempt = 0; ; attempt++) {
        const failure = await this.runCheck(check, info.base)
        if (!failure) break
        if (attempt < (check.retry ?? 0)) continue
        return this.failed(
          config,
          info,
          `\`${check.command}\` failed (${failure.why}).`,
          failure.tail,
        )
      }
    }
    const merge = await git(this.worktree(), 'rev-parse', 'HEAD')
    if ((await git(clone, 'rev-parse', '--abbrev-ref', 'HEAD')) !== branch)
      return this.failed(
        config,
        info,
        `${clone} left ${branch} during the checks; switch it back, then Merge again.`,
      )
    if ((await git(clone, 'rev-parse', 'HEAD')) !== info.base)
      return this.followBase(config, info, moves)
    await this.remember({ landed: merge, pushAt: undefined })
    const outcome = await this.pushOutcome(config, merge, info.target)
    if (outcome.kind === 'offline') {
      await this.remember({ pushAt: this.now().getTime() + PUSH_RETRY_MS })
      const note = `not pushed yet (${outcome.why}); retried every minute, and the clone fast-forwards after the push`
      const merged = await this.mergedStatus(config, info, merge, note)
      return this.fire(
        config,
        merged,
        `upstream-sync merged: ${info.count} HazAT commits up to ${short(info.target)} as ${short(merge)}, ${note}; touches ${merged.layers.join(', ')}.`,
      )
    }
    if (outcome.kind !== 'pushed') await this.remember({ landed: undefined, pushAt: undefined })
    if (outcome.kind === 'elsewhere') {
      await this.dropWorktree()
      return this.mergedElsewhere(config, info)
    }
    if (outcome.kind === 'rejected')
      return this.failed(
        config,
        info,
        `Pushing merge ${short(merge)} to origin was refused: ${outcome.why}`,
      )
    const moved = await this.fastForwardClone(config, info.base, merge)
    await this.remember({ landed: undefined, pushAt: undefined })
    await this.dropWorktree()
    const note = pushedNote(moved)
    const merged = await this.mergedStatus(config, info, merge, note)
    return this.fire(
      config,
      merged,
      `upstream-sync merged: ${info.count} HazAT commits up to ${short(info.target)} as ${short(merge)}, ${note}; touches ${merged.layers.join(', ')}; ${restartNote(config, merged)}.`,
    )
  }
}

export const stateDirOf = (userHome: string) => join(userHome, '.ultimate/operations/upstream')
