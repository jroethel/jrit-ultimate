import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createModels } from '@earendil-works/pi-ai/models'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { rememberBootPackages } from '../../../lib/packages.ts'
import { eventLog, eventStatusReader } from '../../../server/events.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { context } from '../../../server/harness.ts'
import { apis, createTestExtensionHost, removeTemp, temp, until } from '../../../test/helpers.ts'
import { AutomationsApi } from '../../automations/api.ts'
import update from '../../update/server.ts'
import { SubmissionLanded } from '../api.ts'
import workspaceExtension, { restartAfterLanding } from '../server.ts'

const dirs: string[] = []
afterEach(async () => {
  delete process.env.ULTIMATE_INSTANCE_OWNER
  for (const dir of dirs.splice(0)) await removeTemp(dir)
})

async function cloneDir() {
  const dir = await temp('ultimate-restart-landed-')
  dirs.push(dir)
  return dir
}

function fakeHost(
  root: string,
  overrides: {
    projectRoot?: string
    coreChanged?: boolean
    restartResult?: string
  } = {},
) {
  const restart = vi.fn<ExtensionHost['restart']>(
    async () => overrides.restartResult ?? 'Restart refused in test',
  )
  const notice = vi.fn<ExtensionHost['notice']>()
  const resources = new Map<string, unknown>()
  const host = createTestExtensionHost({
    resource<T>(key: string, create: () => T): T {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key) as T
    },
    projectRoot: overrides.projectRoot ?? root,
    ultimateRoot: root,
    coreChanged: () => overrides.coreChanged ?? false,
    restart,
    notice,
  })
  return { host, restart, notice }
}

it('restarts on coreChanged when update is disabled and surfaces non-swap errors', async () => {
  const root = await cloneDir()
  const { host, restart, notice } = fakeHost(root, { coreChanged: true })
  await restartAfterLanding(host)
  expect(restart).toHaveBeenCalledOnce()
  expect(restart).toHaveBeenCalledWith(expect.any(Function), {
    drain: { timeoutMs: 90_000, reason: 'Restarting for landed core changes' },
  })
  expect(notice).toHaveBeenCalledWith('Restart after landing failed: Restart refused in test')
})

it('ignores an already-running core swap without leaving a notice', async () => {
  const root = await cloneDir()
  const { host, restart, notice } = fakeHost(root, {
    coreChanged: true,
    restartResult: 'A core swap is already in progress',
  })
  await restartAfterLanding(host)
  expect(restart).toHaveBeenCalledOnce()
  expect(notice).not.toHaveBeenCalled()
})

async function bootedClone() {
  const root = await cloneDir()
  const lockfile = 'lockfileVersion: 9\n'
  const installed = join(root, 'node_modules/.pnpm/lock.yaml')
  await mkdir(join(root, 'node_modules/.pnpm'), { recursive: true })
  const install = async (content: string, at: number) => {
    await writeFile(join(root, 'pnpm-lock.yaml'), content)
    await writeFile(installed, content)
    await utimes(installed, new Date(at), new Date(at))
  }
  await install(lockfile, performance.timeOrigin - 60_000)
  const { host, restart } = fakeHost(root)
  await rememberBootPackages(host)
  return { host, restart, install, lockfile }
}

// 2026-12-22: `pnpm check` rewrote the installed lockfile unchanged, and the next landing restarted the host.
it('does not restart when an install rewrote the same packages', async () => {
  const { host, restart, install, lockfile } = await bootedClone()
  await install(lockfile, Date.now())
  await restartAfterLanding(host)
  expect(restart).not.toHaveBeenCalled()
})

it('restarts when the installed packages changed since boot', async () => {
  const { host, restart, install, lockfile } = await bootedClone()
  await install(`${lockfile}patchedDependencies:\n  dep: newhash\n`, Date.now())
  await restartAfterLanding(host)
  expect(restart).toHaveBeenCalledOnce()
})

it('restarts when packages were written after boot but before anything remembered them', async () => {
  const { host, install, lockfile } = await bootedClone()
  await install(lockfile, Date.now())
  const late = fakeHost(host.ultimateRoot)
  await restartAfterLanding(late.host)
  expect(late.restart).toHaveBeenCalledOnce()
})

it('skips auto-restart when installOwed is true, ULTIMATE_INSTANCE_OWNER is set, or roots differ', async () => {
  const root = await cloneDir()
  const other = await cloneDir()
  await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\nnew: true\n')

  const owed = fakeHost(root, { coreChanged: true })
  await restartAfterLanding(owed.host)
  expect(owed.restart).not.toHaveBeenCalled()

  await mkdir(join(root, 'node_modules/.pnpm'), { recursive: true })
  await writeFile(join(root, 'node_modules/.pnpm/lock.yaml'), 'lockfileVersion: 9\nnew: true\n')

  const differentRoot = fakeHost(root, { projectRoot: other, coreChanged: true })
  await restartAfterLanding(differentRoot.host)
  expect(differentRoot.restart).not.toHaveBeenCalled()

  process.env.ULTIMATE_INSTANCE_OWNER = 'preview-owner'
  const preview = fakeHost(root, { coreChanged: true })
  await restartAfterLanding(preview.host)
  expect(preview.restart).not.toHaveBeenCalled()
})

async function bootWith(root: string, preview: boolean, coreChanged = true) {
  if (preview) process.env.ULTIMATE_INSTANCE_OWNER = 'preview-owner'
  else delete process.env.ULTIMATE_INSTANCE_OWNER
  const storage = new MemoryStorage()
  const registry = createRegistry()
  const harness = await Harness.open(storage, { models: createModels(), registry }, context)
  await harness.root(context, { agent: { model: { provider: 'faux', modelId: 'faux-1' } } })
  const events = eventLog(
    () => harness,
    () => eventStatusReader(storage),
    (_call, work) => work(),
  )
  const resources = new Map<string, unknown>()
  const closers: (() => Promise<void>)[] = []
  const reactors: ReturnType<typeof events.reactor>[] = []
  const registered: string[] = []
  const restart = vi.fn<ExtensionHost['restart']>(async () => 'A core swap is already in progress')
  const notice = vi.fn<ExtensionHost['notice']>()
  const services = apis()
  services.implement(AutomationsApi, {
    trigger: () => () => {},
    matched: async () => {},
  } as never)
  const bootedAt = new Date().toISOString()
  const host = createTestExtensionHost({
    home: root,
    projectRoot: root,
    ultimateRoot: root,
    harness: () => harness,
    emit: events.emit,
    eventLog: events.eventLog,
    react: (...args: Parameters<typeof events.reactor>) => {
      registered.push(args[0])
      reactors.push(events.reactor(...args))
    },
    ...services,
    resource<T>(key: string, create: () => T): T {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key) as T
    },
    coreChanged: () => coreChanged,
    system: () => ({ process: { startedAt: bootedAt } }),
    restart,
    notice,
    onOpen: () => {},
    onClose: (close: () => Promise<void>) => closers.push(close),
    onLoadError: () => {},
    onBeforeLoad: () => {},
  })
  workspaceExtension(host)
  update(host)
  for (const reactor of reactors) await reactor.start()
  return {
    host,
    registered,
    restart,
    notice,
    emitLanded: () =>
      harness.commit(
        (tx) =>
          events.emit(tx, SubmissionLanded, {
            submission: 's1',
            conversationId: 2 as never,
            at: 1 as never,
            sha: 'aaaaaaa',
            base: 'bbbbbbb',
            target: 'main',
            lander: 3 as never,
            divergence: 'None',
            title: 'core change',
            commits: [{ sha: 'aaaaaaa', subject: 'core change' }],
            commitCount: 1,
            paths: ['server/main.ts'],
          }),
        context,
      ),
    close: async () => {
      for (const reactor of reactors) await reactor.stop()
      for (const close of closers) await close()
      await harness.close(context)
    },
  }
}

it('still restarts when an extension reload follows a real install', async () => {
  const root = await cloneDir()
  const booted = await bootWith(root, false, false)
  try {
    await rememberBootPackages(booted.host)
    await mkdir(join(root, 'node_modules/.pnpm'), { recursive: true })
    const installed = join(root, 'node_modules/.pnpm/lock.yaml')
    await writeFile(installed, 'lockfileVersion: 9\n')
    await utimes(installed, new Date(0), new Date(0))
    workspaceExtension(booted.host)
    await restartAfterLanding(booted.host)
    expect(booted.restart).toHaveBeenCalledOnce()
  } finally {
    await booted.close()
  }
})

it('restarts once on SubmissionLanded when both workspaces and update are enabled, and skips registration on previews', async () => {
  const root = await cloneDir()
  const normal = await bootWith(root, false)
  try {
    expect(normal.registered).toContain('restart-landed')
    expect(normal.registered).not.toContain('install-landed')
    await normal.emitLanded()
    await until(() => normal.restart.mock.calls.length > 0)
    expect(normal.restart).toHaveBeenCalledOnce()
    expect(normal.notice).not.toHaveBeenCalled()
  } finally {
    await normal.close()
  }

  const preview = await bootWith(root, true)
  try {
    expect(preview.registered).not.toContain('restart-landed')
    await preview.emitLanded()
    expect(preview.restart).not.toHaveBeenCalled()
  } finally {
    await preview.close()
  }
})
