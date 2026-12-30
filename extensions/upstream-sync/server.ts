import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import { contains } from '../../lib/git.ts'
import { readJson } from '../../lib/json-file.ts'
import { installOwedPackages, packagesChanged } from '../../lib/packages.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import { deadline, every } from '../../lib/timers.shared.ts'
import { PauseApi } from '../pause/api.ts'
import { SubagentsApi } from '../subagents/api.ts'
import { WorkspacesApi } from '../workspaces/api.ts'
import {
  ApproveAction,
  CheckAction,
  HostAction,
  SetAction,
  SkipAction,
  StateAction,
} from './refs.ts'
import type { Freshness, Message, State, Status, SyncState } from './refs.ts'
import {
  conflictResolved,
  FRESHNESS,
  readConfig,
  readHostFile,
  stateDirOf,
  Sync,
  validAt,
} from './sync.ts'

export const PASS_MS = 30_000

const GUIDANCE: Partial<Record<State | 'pushed', string>> = {
  pending:
    'The Inbox item and the Upstream sync panel carry Merge and Skip, so send no card: write up what the batch brings and why, what it means for the user, a conflict check with `git merge-tree`, and whether a restart follows. When the range adds a migration guide (migrations/*.md), read it with `git show <target>:<path>` and work through its steps before the merge with the user first. When the user answers you instead, call upstream-sync approve or skip.',
  merged:
    'Tell the user briefly what landed and whether a restart is owed (Restart now on the update item or the Inbox item; with autoRestart on, the host restarts by itself).',
  pushed: 'Tell the user that the merge reached origin; nothing to click.',
  conflict:
    'Start a coordinator branch that makes the same merge in its own worktree first, never in the clone: it resolves what it safely can, asks the user about the rest, and finishes the project checks, the covering tests and, when the resolution is more than trivial, a review there. It does not submit that branch. Only then does it commit the checked result as the merge in the named scratch worktree, because the button to land it appears with that commit, and calls upstream-sync approve, which runs the checks again and lands it. Skip drops it.',
  failed:
    'Show the user the failing check and its output as plain text, and whether it looks flaky or needs a fix. No card: Merge again and Skip are in the Inbox item and the panel.',
  refused:
    'Say why in one line (a dirty clone, another branch, behind origin, a fetch that failed every retry); fixing it is the user’s call.',
  current: 'Tell the user in one line; nothing to click.',
}
const CLOSING =
  'Say plainly whether the user should click the Inbox item or panel button now. Never push the fork, merge upstream or change the upstreamSync settings yourself; the extension and its panel do that (extensions/upstream-sync/README.md).'

export const inputOf = (message: Message) => {
  const kind = /^upstream-sync (\w+):/.exec(message.text)?.[1] as State | 'pushed' | undefined
  const guidance = kind && GUIDANCE[kind]
  return [message.text, ...(guidance ? [guidance] : []), CLOSING].join('\n')
}

const sharesHostCloneAsPreview = () => Boolean(process.env.ULTIMATE_INSTANCE_OWNER)

type Host = Pick<ExtensionHost, 'userHome' | 'ultimateRoot' | 'projectRoot' | 'need'>
const stateDir = (host: Host) => stateDirOf(host.userHome)
const syncOf = (host: Host, log?: (line: string) => void) =>
  new Sync({
    stateDir: stateDir(host),
    settingsPath: userSettingsPath(host.userHome),
    clone: host.ultimateRoot,
    projectRoot: host.projectRoot,
    whileHoldingLandingLock: host.need(WorkspacesApi).whileHoldingLandingLock,
    log,
  })

async function state(host: Host): Promise<SyncState> {
  const dir = stateDir(host)
  const config = await readConfig(userSettingsPath(host.userHome), dir)
  const file = await readHostFile(dir)
  const status = await readJson<Status | null>(join(dir, 'status.json'), null)
  const queued = ['check', 'approve', 'skip'].filter((name) => existsSync(join(dir, name)))
  const inactive = sharesHostCloneAsPreview()
    ? 'a preview never syncs'
    : await syncOf(host).inactive()
  return {
    autoMerge: config.autoMerge,
    autoRestart: config.autoRestart,
    freshness: config.freshness,
    timeZone: config.timeZone,
    fetchRetries: config.fetchRetries,
    fetchRetryDelay: config.fetchRetryDelay,
    at: config.at,
    enabled: file.enabled !== false,
    ...(file.project ? { project: file.project } : {}),
    ...(inactive ? { inactive } : {}),
    status,
    resolved:
      status?.state === 'conflict' &&
      (await conflictResolved(join(dir, 'merge'), status.target, status.conflicts)),
    queued,
  }
}

async function flag(host: Host, name: 'check' | 'approve' | 'skip') {
  await mkdir(stateDir(host), { recursive: true })
  await writeFile(join(stateDir(host), name), new Date().toISOString())
  return state(host)
}

const RANGES = { fetchRetries: [0, 24], fetchRetryDelay: [60, 86400] } as const

function validPatch(args: unknown) {
  const patch = (args ?? {}) as Record<string, unknown>
  const valid: Record<string, boolean | number | Freshness> = {}
  for (const key of ['autoMerge', 'autoRestart'] as const)
    if (key in patch) {
      if (typeof patch[key] !== 'boolean') throw new Error(`${key} must be a boolean`)
      valid[key] = patch[key]
    }
  if ('freshness' in patch) {
    if (!FRESHNESS.includes(patch.freshness as Freshness))
      throw new Error(`freshness must be one of ${FRESHNESS.join(', ')}`)
    valid.freshness = patch.freshness as Freshness
  }
  for (const [key, [min, max]] of Object.entries(RANGES)) {
    if (!(key in patch)) continue
    const value = patch[key]
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
      throw new Error(`${key} must be a whole number from ${min} to ${max}`)
    valid[key] = value
  }
  return valid
}

export const actions = {
  state: implementAction(StateAction, (_args, { host }) => state(host)),
  set: implementAction(SetAction, async (args, { host }) => {
    const patch = validPatch(args)
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      const current = settings.upstreamSync
      const section =
        current && typeof current === 'object' && !Array.isArray(current) ? current : {}
      settings.upstreamSync = { ...section, ...patch }
    })
    return state(host)
  }),
  host: implementAction(HostAction, async (args, { host }) => {
    const { enabled, at } = (args ?? {}) as { enabled?: unknown; at?: unknown }
    if (enabled !== undefined && typeof enabled !== 'boolean')
      throw new Error('enabled must be a boolean')
    if (at !== undefined && !validAt(at)) throw new Error('at must be a time HH:MM, such as 01:00')
    await mkdir(stateDir(host), { recursive: true })
    await updateSettings(join(stateDir(host), 'host.json'), (file) => {
      if (enabled !== undefined) file.enabled = enabled
      if (at !== undefined) file.at = at
    })
    return state(host)
  }),
  check: implementAction(CheckAction, (_args, { host }) => flag(host, 'check')),
  approve: implementAction(ApproveAction, (_args, { host }) => flag(host, 'approve')),
  skip: implementAction(SkipAction, (_args, { host }) => flag(host, 'skip')),
}

async function deliver(host: ExtensionHost, messages: Message[]) {
  if (!messages.length) return
  const id = await host.need(SubagentsApi).standing('ultimate', context)
  const conversation = await host.harness().conversation(id, context)
  if (!conversation) throw new Error(`@ultimate's conversation ${id} is missing; restart Ultimate`)
  for (const message of messages)
    await conversation.submit(
      { type: 'input', content: inputOf(message), requestId: message.id, whenBusy: 'followUp' },
      context,
    )
}

export async function restartAfterMerge(host: ExtensionHost) {
  const dir = stateDir(host)
  const status = await readJson<Status | undefined>(join(dir, 'status.json'), undefined)
  if (status?.state !== 'merged' || !status.restart || !status.merge) return
  if (status.migrations?.length) return
  const settings = await readSettings(userSettingsPath(host.userHome))
  const autoRestart = (settings.upstreamSync as { autoRestart?: unknown } | undefined)?.autoRestart
  if (autoRestart !== true) return
  const marker = join(dir, 'restarted')
  if ((await readFile(marker, 'utf8').catch(ignoring(isMissing))) === status.merge) return
  if (await syncOf(host).inactive()) return
  const root = host.ultimateRoot
  if (!(await contains(root, status.merge, 'HEAD'))) return
  const installError = await installOwedPackages(root).then(() => undefined, String)
  await writeFile(marker, status.merge)
  if (installError) {
    host.notice(
      `No restart after the upstream merge, its packages did not install. Run pnpm install in ${root}, then Restart now on the update item: ${installError}`,
    )
    return
  }
  if (!host.coreChanged() && !(await packagesChanged(host))) return
  const error = await host.restart(async () => {})
  if (error && !error.startsWith('A core swap is already in progress'))
    host.notice(`Restart after the upstream merge failed: ${error}`)
}

type Shared = {
  passing: Promise<void> | undefined
  recovered: boolean
  settle: ((messages: Message[]) => Promise<void>) | undefined
}

export default function upstreamSync(host: ExtensionHost) {
  host.need(SubagentsApi)
  host.need(WorkspacesApi)
  host.want(PauseApi)
  if (sharesHostCloneAsPreview()) return defineExtension({ name: 'upstream-sync' })
  const shared = host.resource<Shared>('upstream-sync.state', () => ({
    passing: undefined,
    recovered: false,
    settle: undefined,
  }))
  shared.settle = async (messages) => {
    await deliver(host, messages)
    await restartAfterMerge(host)
  }
  const pass = () => {
    if (host.want(PauseApi)?.paused()) return
    shared.passing ??= (async () => {
      const messages = await syncOf(host).pass(shared)
      await shared.settle?.(messages)
    })()
      .catch((error: unknown) => host.notice(`Upstream sync: ${String(error)}`))
      .finally(() => {
        shared.passing = undefined
      })
  }
  host.onOpen(async (opened) => {
    opened.defer(deadline(5_000, pass))
    opened.defer(every(PASS_MS, pass))
  })
  return defineExtension({ name: 'upstream-sync' })
}
