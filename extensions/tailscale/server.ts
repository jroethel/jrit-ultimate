import { randomUUID } from 'node:crypto'
import { acquireLock, alive } from '../../lib/lock.ts'
import { projectHome } from '../../lib/project-paths.ts'
import { access, mkdir } from 'node:fs/promises'
import { constants, existsSync } from 'node:fs'
import { join } from 'node:path'
import { defineExtension } from '@earendil-works/pi-durable'
import { exec } from '../../lib/exec.ts'
import { inProcess, isMissing, meansNone } from '../../lib/errors.shared.ts'
import { readJson, writeJson, writeTarget } from '../../lib/json-file.ts'
import { userSettingsPath } from '../../lib/settings.ts'
import { every } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { ExtensionAction } from '../../server/actions.ts'
import { TailscaleApi } from './api.ts'
import type { Status } from './api.ts'
import { implementAction } from '../../lib/actions.ts'
import { RetryAction, StatusAction } from './refs.ts'
interface Serve {
  TCP?: Record<string, unknown>
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>
  AllowFunnel?: Record<string, boolean>
}
function target(serve: Serve, dns: string, port: number) {
  const authority = `${dns}:${port}`
  const handlers = serve.Web?.[authority]?.Handlers
  const proxy = handlers?.['/']?.Proxy
  if (
    serve.AllowFunnel?.[authority] ||
    Object.keys(handlers ?? {}).length !== 1 ||
    Object.keys(serve.Web ?? {}).some(
      (key) => key !== authority && Number(key.split(':').at(-1)) === port,
    )
  )
    return undefined
  return proxy && /^http:\/\/127\.0\.0\.1:\d+$/.test(proxy) ? proxy : undefined
}
type Verified = { url: string; target: string; login?: string; at: string }
type RetainedProjectOrTemporaryPortClaim = {
  port: number
  owner: string
  temporary?: true
  verified?: Verified
}
const operatorFix = 'Grant operator rights: sudo tailscale set --operator=$USER'
const macAppRefusesNonAdmin = (reason: string) => /admin\W+group/i.test(reason)
const deniedByCli = (reason: string) => /permission|denied|not permitted|operator/i.test(reason)
const cliFix = (reason: string) =>
  macAppRefusesNonAdmin(reason)
    ? 'The Tailscale app answers only accounts with admin rights: once this account has them, choose Check again under tailnet in the status line. The address then keeps working without them.'
    : deniedByCli(reason)
      ? operatorFix
      : 'Fix what it reports, then choose Check again under tailnet in the status line.'
const cliFailure = (error: unknown) => {
  const { stderr, stdout } = error as { stderr?: string; stdout?: string }
  return (stderr?.trim() || stdout?.trim() || String(error)).slice(0, 300)
}
const stored = (entry: RetainedProjectOrTemporaryPortClaim | undefined, proxy: string) =>
  entry?.verified?.target === proxy && new URL(entry.verified.url).port === String(entry.port)
    ? entry.verified
    : undefined
const statuses = new WeakMap<ExtensionHost, () => Promise<Status>>()
const retries = new WeakMap<ExtensionHost, () => Promise<void>>()
export const traceSealed = true

export const actions: Record<string, ExtensionAction> = {
  status: implementAction(
    StatusAction,
    async (_args, { host }): Promise<Status> =>
      (await statuses.get(host)?.()) ?? { state: 'disabled', allow: [] },
  ),
  retry: implementAction(RetryAction, async (_args, { host }): Promise<Status> => {
    await retries.get(host)?.()
    return (await statuses.get(host)?.()) ?? { state: 'disabled', allow: [] }
  }),
}

export default function tailscale(host: ExtensionHost) {
  let status: Status = { state: 'disabled', allow: [] }
  const cliOverrideWithoutFallback = process.env.TAILSCALE_COMMAND
  let cli = cliOverrideWithoutFallback ?? 'tailscale'
  let ownedPort: number | undefined
  let localTarget: string | undefined
  let dnsName: string | undefined
  const ownerToken = `${process.pid}:${randomUUID()}`
  const registryPath = join(host.userHome, '.ultimate/tailscale.json')
  const temporaryHomeNeedsSeparatePort = host.home !== projectHome(host.projectRoot, host.userHome)
  const key = temporaryHomeNeedsSeparatePort ? host.home : host.projectRoot
  let remove: (() => void) | undefined
  let opening: Promise<void> | undefined
  let running: Promise<void> | undefined
  let closed = false
  let ownerLogin: string | undefined
  const set = (next: Status) => {
    status = ownerLogin ? { ...next, owner: ownerLogin } : next
  }
  let ready: Status | undefined
  let kept: { verified: Verified; reason: string; recheck: Cancel } | undefined
  const stopKeeping = () => {
    kept?.recheck()
    kept = undefined
  }
  const dropKept = () => {
    if (!kept) return
    stopKeeping()
    remove?.()
    remove = undefined
    ownerLogin = undefined
  }
  let sharedOwnerLoginRead: ReturnType<typeof command> | undefined
  async function configuredAllow() {
    const settings = await readJson<{ tailscale?: { allow?: unknown } }>(
      userSettingsPath(host.userHome),
      {},
    )
    const allow = settings.tailscale?.allow
    if (
      allow !== undefined &&
      (!Array.isArray(allow) || allow.some((login) => typeof login !== 'string' || !login))
    )
      throw new Error('tailscale.allow must be an array of login names')
    return allow as string[] | undefined
  }
  async function currentAllow(readOwner: boolean) {
    const configured = await configuredAllow()
    if (readOwner && !ownerLogin) {
      sharedOwnerLoginRead ??= command(['status', '--json']).finally(
        () => (sharedOwnerLoginRead = undefined),
      )
      const read = await sharedOwnerLoginRead.catch((error: unknown) => {
        if (!configured) throw error
        return meansNone(error)
      })
      ownerLogin ??= read ? ownerOf(parsePreserving64BitUserIds(read.stdout))?.[0] : undefined
    }
    const allow = configured ?? (ownerLogin ? [ownerLogin] : undefined)
    if (ready?.url) ready = readyAt(ready.url, allow)
    if (ready && status.state === 'ready') set(ready)
    return allow
  }
  const readyAt = (url: string, allow: string[] | undefined): Status =>
    kept
      ? {
          state: 'ready',
          url,
          allow: allow ?? [],
          verifiedAt: kept.verified.at,
          hint: `${allow ? '' : 'No one can open it: the last check found no owner login. Set tailscale.allow to your login in ~/.ultimate/settings.json. '}${
            macAppRefusesNonAdmin(kept.reason)
              ? 'Ultimate checks again when this account has admin rights.'
              : `The Tailscale CLI fails (${kept.reason}); Ultimate checks again every 30 s.`
          }`,
        }
      : allow
        ? { state: 'ready', url, allow }
        : {
            state: 'ready',
            url,
            allow: [],
            hint: 'No one can open it yet: tailscale status --json does not list the owner login (Self.UserID in User). It is read again on the next tailnet request.',
          }
  statuses.set(host, async () => {
    if (status.state === 'ready') await currentAllow(false)
    return status
  })
  const command = (args: string[]) =>
    exec(cli, args, {
      timeout: 15000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, TAILSCALE_BE_CLI: '1' },
    })
  const parsePreserving64BitUserIds = (output: string) =>
    JSON.parse(output, (property: string, value: unknown, context?: { source?: string }) =>
      property === 'UserID' && typeof value === 'number' ? context?.source : value,
    ) as {
      BackendState?: string
      Self?: { DNSName?: string; UserID?: string }
      User?: Record<string, { LoginName?: string }>
      CertDomains?: string[]
    }
  const ownerOf = (node: ReturnType<typeof parsePreserving64BitUserIds>) => {
    const login = node.Self?.UserID ? node.User?.[node.Self.UserID]?.LoginName : undefined
    return login ? [login] : undefined
  }
  const fail = (state: Status['state'], hint: string) => {
    set({ state, allow: status.allow, hint })
    host.notice(`Tailscale: ${hint}`)
  }
  async function withRegistry<T>(
    use: (value: { ports: Record<string, RetainedProjectOrTemporaryPortClaim> }) => Promise<T>,
  ) {
    await mkdir(join(host.userHome, '.ultimate'), { recursive: true })
    const sharedRegistryTargetLock = (await writeTarget(registryPath)) + '.lock'
    const lock = await acquireLock(sharedRegistryTargetLock, { pid: process.pid }, 120000).catch(
      (error) => {
        if (
          error instanceof Error &&
          error.message.startsWith('Ultimate core already owns this storage')
        )
          throw new Error(
            `Tailscale port registry is busy (${registryPath}); wait for the current instance to finish and retry. Dead owners are recovered automatically.`,
            { cause: error },
          )
        throw error
      },
    )
    try {
      const value = await readJson<{ ports: Record<string, RetainedProjectOrTemporaryPortClaim> }>(
        registryPath,
        { ports: {} },
      )
      if (
        !value.ports ||
        Object.values(value.ports).some(
          (entry) =>
            !Number.isInteger(entry.port) ||
            entry.port < 1 ||
            entry.port > 65535 ||
            entry.port === 443 ||
            !/^\d+:.+/.test(entry.owner),
        )
      )
        throw new Error('Invalid ~/.ultimate/tailscale.json port registry')
      const result = await use(value)
      await writeJson(registryPath, value, { mode: 0o600 })
      return result
    } finally {
      await lock.close()
    }
  }
  function admit(url: string) {
    remove?.()
    remove = host.access.allow({
      origin: url,
      verify: async ({ headers }) => {
        const login = headers['tailscale-user-login']
        if (typeof login !== 'string') return undefined
        return (await currentAllow(true))?.includes(login) ? { login } : undefined
      },
    })
  }
  async function keepVerified(failure: unknown, proxy: string) {
    const reason = cliFailure(failure)
    if (kept?.reason === reason) return true
    if (kept) kept.reason = reason
    else {
      const verified = await withRegistry(async (registry) => {
        const found = stored(registry.ports[key], proxy)
        if (found) registry.ports[key].owner = ownerToken
        return found
      })
      if (!verified) return false
      kept = {
        verified,
        reason,
        recheck: every(
          30000,
          () =>
            inProcess(
              'a recheck of the Tailscale CLI; the next tick or start reads it again',
              startOrJoinCurrentRepair(),
            ),
          { unref: true },
        ),
      }
      ownerLogin = verified.login
      dnsName = new URL(verified.url).hostname
      admit(verified.url)
      ownedPort = undefined
    }
    const { url, at } = kept.verified
    const allow = (await configuredAllow()) ?? (ownerLogin ? [ownerLogin] : undefined)
    ready = readyAt(url, allow)
    set(ready)
    console.warn(
      `tailscale: still serving ${url}, verified at ${at}, because the CLI fails (${reason})`,
    )
    if (!allow) host.notice(`Tailscale: ${ready.hint}`)
    return true
  }
  const intact = () =>
    withRegistry(async (registry) => {
      const owner = registry.ports[key]?.owner
      if (owner !== ownerToken && owner && alive(Number(owner.split(':')[0]))) return 'successor'
      const serve = JSON.parse((await command(['serve', 'status', '--json'])).stdout) as Serve
      return owner === ownerToken && target(serve, dnsName!, ownedPort!) === localTarget
        ? 'own'
        : undefined
    })
  async function start() {
    if (closed) return
    try {
      const configured = await configuredAllow()
      const localPort = Number(new URL(host.system().process.url).port || '80')
      let output: string
      try {
        if (ownedPort !== undefined) {
          const mapping = await intact()
          if (mapping === 'own') set(ready!)
          if (mapping) return
          remove?.()
          ownedPort = undefined
        }
        if (!kept) set({ state: 'starting', allow: [] })
        try {
          output = (await command(['status', '--json'])).stdout
        } catch (error) {
          if (!isMissing(error)) throw error
          try {
            if (cliOverrideWithoutFallback) throw error
            cli = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
            await access(cli, constants.X_OK)
          } catch {
            dropKept()
            set({
              state: 'not-installed',
              allow: [],
              hint: 'Install Tailscale and put its CLI on PATH.',
            })
            return
          }
          output = (await command(['status', '--json'])).stdout
        }
      } catch (error) {
        const stderr = (error as { stderr?: string }).stderr ?? ''
        if (/not running|logged out|failed to connect|needslogin/i.test(stderr)) throw error
        if (await keepVerified(error, `http://127.0.0.1:${localPort}`)) return
        const reason = cliFailure(error)
        fail(
          macAppRefusesNonAdmin(reason) || deniedByCli(reason) ? 'not-operator' : 'error',
          `The Tailscale CLI fails (${reason}) and no registration of this server verified before is stored, so no one can open it. ${cliFix(reason)}`,
        )
        return
      }
      if (kept) {
        dropKept()
        set({ state: 'starting', allow: [] })
      }
      await withRegistry(async (registry) => {
        delete registry.ports[key]?.verified
      })
      const node = parsePreserving64BitUserIds(output)
      if (node.BackendState !== 'Running') {
        fail('not-running', 'Start Tailscale and log in (tailscale up).')
        return
      }
      const dns = node.Self?.DNSName?.replace(/\.$/, '')
      if (!dns) {
        fail(
          'error',
          'Tailscale is running but its DNS name is missing from status; check MagicDNS in the Tailscale admin console.',
        )
        return
      }
      ownerLogin = ownerOf(node)?.[0]
      const allow = configured ?? ownerOf(node)
      set({ state: 'starting', allow: allow ?? [] })
      if (!node.CertDomains?.includes(dns)) {
        fail('https-disabled', 'Enable HTTPS certificates in the Tailscale admin console.')
        return
      }
      await withRegistry(async (registry) => {
        const serve = JSON.parse((await command(['serve', 'status', '--json'])).stdout) as Serve
        const live = new Set(
          (await host.projects()).flatMap((project) =>
            project.running ? [project.running.url] : [],
          ),
        )
        live.add(host.system().process.url)
        for (const [name, entry] of Object.entries(registry.ports)) {
          const proxy = target(serve, dns, entry.port)
          const dead = !alive(Number(entry.owner.split(':')[0]))
          if (proxy && dead && !live.has(proxy)) {
            await command(['serve', `--https=${entry.port}`, 'off'])
            delete entry.verified
            delete serve.Web?.[`${dns}:${entry.port}`]
            delete serve.TCP?.[String(entry.port)]
          }
          const deadTemporaryOrRemovedProject =
            dead && name !== key && (entry.temporary || !existsSync(name))
          if (deadTemporaryOrRemovedProject) delete registry.ports[name]
        }
        const used = new Set([
          443,
          ...Object.values(registry.ports).map((entry) => entry.port),
          ...Object.keys(serve.TCP ?? {}).map(Number),
          ...Object.keys(serve.Web ?? {}).map((authority) => Number(authority.split(':').at(-1))),
        ])
        let port = registry.ports[key]?.port
        if (port !== undefined) {
          const mapping = serve.Web?.[`${dns}:${port}`]
          const ownTarget = target(serve, dns, port)
          if (
            Object.entries(registry.ports).some(
              ([root, assigned]) => root !== key && assigned.port === port,
            ) ||
            Object.keys(serve.Web ?? {}).some(
              (authority) =>
                authority !== `${dns}:${port}` && Number(authority.split(':').at(-1)) === port,
            ) ||
            serve.AllowFunnel?.[`${dns}:${port}`] ||
            (serve.TCP?.[String(port)] && !mapping) ||
            (mapping && !ownTarget)
          ) {
            fail(
              'port-conflict',
              `HTTPS port ${port} is used by a foreign mapping; resolve the conflict without changing other Serve mappings.`,
            )
            return
          }
        } else {
          port = used.has(localPort) ? 4747 : localPort
          while (used.has(port) && port <= 65535) port++
          if (port > 65535) {
            fail('port-conflict', 'No free HTTPS port; free an unused Serve port.')
            return
          }
        }
        await command([
          'serve',
          '--bg',
          '--yes',
          `--https=${port}`,
          `http://127.0.0.1:${localPort}`,
        ])
        ownedPort = port
        localTarget = `http://127.0.0.1:${localPort}`
        dnsName = dns
        const url = `https://${dns}:${port}`
        registry.ports[key] = {
          port,
          owner: ownerToken,
          ...(temporaryHomeNeedsSeparatePort && { temporary: true as const }),
          verified: { url, target: localTarget, login: ownerLogin, at: new Date().toISOString() },
        }
        admit(url)
        ready = readyAt(url, allow)
        set(ready)
      })
    } catch (error) {
      dropKept()
      const stderr = (error as { stderr?: string }).stderr ?? ''
      const message = String(stderr || error)
      if (/permission|access denied|not permitted|operator/i.test(stderr))
        fail('not-operator', operatorFix)
      else if (/not running|logged out|failed to connect|needslogin/i.test(stderr))
        fail('not-running', 'Start Tailscale and log in (tailscale up).')
      else fail('error', message.slice(0, 500))
    }
  }
  function startOrJoinCurrentRepair() {
    running ??= start().finally(() => (running = undefined))
    return (opening = running)
  }
  host.onOpen(startOrJoinCurrentRepair)
  retries.set(host, startOrJoinCurrentRepair)
  async function publish(publishedKey: string, localPort: number) {
    if (status.state !== 'ready' || !dnsName)
      throw new Error(
        `Tailscale is not ready (${status.state}); ${status.hint ?? "fix what the status line's tailnet indicator shows, then try again"}`,
      )
    const dns = dnsName
    const proxy = `http://127.0.0.1:${localPort}`
    const published = await withRegistry(async (registry) => {
      let serve: Serve
      try {
        serve = JSON.parse((await command(['serve', 'status', '--json'])).stdout) as Serve
      } catch (error) {
        const found = stored(registry.ports[publishedKey], proxy)
        if (found?.url.startsWith(`https://${dns}:`) !== true)
          throw new Error(
            `The Tailscale CLI fails (${cliFailure(error)}) and ${publishedKey} has no mapping to ${proxy} verified before; creating one needs the CLI. ${cliFix(cliFailure(error))}`,
            { cause: error },
          )
        registry.ports[publishedKey].owner = `${process.pid}:${randomUUID()}`
        return found.url
      }
      const others = Object.entries(registry.ports).filter(([name]) => name !== publishedKey)
      let port = registry.ports[publishedKey]?.port
      if (port === undefined) {
        const used = new Set([
          443,
          ...others.map(([, entry]) => entry.port),
          ...Object.keys(serve.TCP ?? {}).map(Number),
          ...Object.keys(serve.Web ?? {}).map((authority) => Number(authority.split(':').at(-1))),
        ])
        port = 4747
        while (used.has(port)) port++
      } else if (
        others.some(([, entry]) => entry.port === port) ||
        (serve.TCP?.[String(port)] && !target(serve, dns, port))
      )
        throw new Error(
          `HTTPS port ${port} of ${publishedKey} is used by another mapping; remove that mapping or the entry in ${registryPath}.`,
        )
      if (target(serve, dns, port) !== proxy)
        await command(['serve', '--bg', '--yes', `--https=${port}`, proxy])
      const url = `https://${dns}:${port}`
      registry.ports[publishedKey] = {
        port,
        owner: `${process.pid}:${randomUUID()}`,
        verified: { url, target: proxy, at: new Date().toISOString() },
      }
      return url
    })
    return {
      url: published,
      verify: async ({ headers }: { headers: Record<string, string | string[] | undefined> }) => {
        const login = headers['tailscale-user-login']
        return typeof login === 'string' && Boolean((await currentAllow(true))?.includes(login))
      },
    }
  }
  host.implement(TailscaleApi, { status: () => status, publish })
  host.onClose(async () => {
    closed = true
    await opening
    remove?.()
    stopKeeping()
    if (ownedPort !== undefined) {
      try {
        const refused = await withRegistry(async (value) => {
          if (value.ports[key]?.owner !== ownerToken) return undefined
          let serve: Serve
          try {
            serve = JSON.parse((await command(['serve', 'status', '--json'])).stdout) as Serve
          } catch (error) {
            return cliFailure(error)
          }
          if (target(serve, dnsName!, ownedPort!) === localTarget)
            await command(['serve', `--https=${ownedPort}`, 'off'])
          delete value.ports[key].verified
          if (temporaryHomeNeedsSeparatePort) delete value.ports[key]
          return undefined
        })
        if (refused)
          console.warn(
            `tailscale: left the Serve mapping in place, because the CLI fails (${refused}); the next start keeps serving it, or removes it once the CLI runs.`,
          )
      } catch (error) {
        fail('error', `Could not remove Serve mapping: ${String(error)}`)
        return
      }
      ownedPort = undefined
    }
    set({ state: 'disabled', allow: status.allow })
  })
  set(status)
  return defineExtension({ name: 'tailscale' })
}
