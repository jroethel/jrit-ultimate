import { readFileSync, realpathSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  DefaultPackageManager,
  getAgentDir,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import type { HarnessOptions } from '@earendil-works/pi-durable'

export interface PiOpenTelemetry {
  readonly context: NonNullable<HarnessOptions['telemetry']>
  close(): Promise<void>
}

type StartHostTelemetry = (service: { name: string }) => Promise<PiOpenTelemetry | undefined>

const NAME = 'pi-opentelemetry'

const nameAt = (root: string) => {
  try {
    return (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name?: unknown }).name
  } catch {
    return undefined
  }
}

// Pi upstream: @earendil-works/pi-coding-agent@1.10.0 dist/core/extensions/loader.js — mirrors getAliases(): Pi gives the packages it loads its own @earendil-works/* copies, so the package's declared peers resolve to the host's instances instead of failing in Pi's npm dir.
const peersFromHost = (root: string) => {
  const { peerDependencies = {} } = JSON.parse(
    readFileSync(join(root, 'package.json'), 'utf8'),
  ) as {
    peerDependencies?: Record<string, string>
  }
  const peers = Object.keys(peerDependencies)
  const rootUrl = pathToFileURL(join(realpathSync(root), '/')).href
  registerHooks({
    resolve: (specifier, context, nextResolve) =>
      context.parentURL?.startsWith(rootUrl) &&
      peers.some((peer) => specifier === peer || specifier.startsWith(`${peer}/`))
        ? nextResolve(specifier, { ...context, parentURL: import.meta.url })
        : nextResolve(specifier, context),
  })
}

const resolveOwnExport = (root: string, subpath: string) =>
  createRequire(join(root, 'package.json')).resolve(`${NAME}/${subpath}`)

export async function startPiOpenTelemetry(cwd: string): Promise<PiOpenTelemetry | undefined> {
  const agentDir = getAgentDir()
  const piConfiguredPackages = new DefaultPackageManager({
    cwd,
    agentDir,
    settingsManager: SettingsManager.create(cwd, agentDir, { projectTrusted: false }),
  }).listConfiguredPackages()
  const root = piConfiguredPackages.find(
    (pkg) => pkg.installedPath && nameAt(pkg.installedPath) === NAME,
  )?.installedPath
  if (!root) {
    const notInstalled = piConfiguredPackages.find(
      (pkg) =>
        !pkg.installedPath &&
        (pkg.source === `npm:${NAME}` || pkg.source.startsWith(`npm:${NAME}@`)),
    )
    if (notInstalled)
      throw new Error(
        `${notInstalled.source} is not installed; run pi install ${notInstalled.source}`,
      )
    return undefined
  }
  const entry = resolveOwnExport(root, 'host')
  peersFromHost(root)
  const host: { startHostTelemetry: StartHostTelemetry } = await import(pathToFileURL(entry).href)
  return host.startHostTelemetry({ name: 'ultimate' })
}
