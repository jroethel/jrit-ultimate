import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { ExtensionHost } from '../server/extensions.ts'
import { ignoring, isMissing, meansNone } from './errors.shared.ts'
import { exec } from './exec.ts'
import { git } from './git.ts'
import { acquireLock } from './lock.ts'

const read = (path: string) => readFile(path, 'utf8').catch(ignoring(isMissing))
const installedLockfile = (root: string) => join(root, 'node_modules/.pnpm/lock.yaml')

export async function installOwed(root: string) {
  const wanted = await read(join(root, 'pnpm-lock.yaml'))
  return wanted !== undefined && wanted !== (await read(installedLockfile(root)))
}

async function readInstalled(root: string) {
  const path = installedLockfile(root)
  const content = await read(path)
  const writtenAtMs = (await stat(path).catch(ignoring(isMissing)))?.mtimeMs ?? 0
  return { content, writtenAtMs }
}

export const rememberBootPackages = (host: Pick<ExtensionHost, 'ultimateRoot' | 'resource'>) =>
  host.resource('packages.booted', () => readInstalled(host.ultimateRoot).catch(meansNone))

export async function packagesChanged(host: Pick<ExtensionHost, 'ultimateRoot' | 'resource'>) {
  const remembered = await rememberBootPackages(host)
  const bootPackagesUnknown = !remembered || remembered.writtenAtMs > performance.timeOrigin
  return (
    bootPackagesUnknown || remembered.content !== (await read(installedLockfile(host.ultimateRoot)))
  )
}

export const installPackages = (root: string) =>
  exec('pnpm', ['install', '--frozen-lockfile'], { cwd: root, timeout: 10 * 60_000 })

export async function cloneWideUpdateLock(root: string) {
  const path = await git(root, 'rev-parse', '--git-path', 'ultimate-update.lock')
  return isAbsolute(path) ? path : join(root, path)
}

export async function installOwedPackages(root: string) {
  const lock = await acquireLock(await cloneWideUpdateLock(root), { pid: process.pid }, 10 * 60_000)
  try {
    if (!(await installOwed(root))) return false
    await installPackages(root)
    return true
  } finally {
    await lock.close()
  }
}
