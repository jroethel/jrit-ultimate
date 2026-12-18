import { createReadStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { acquireLock } from '../../lib/lock.ts'
import { inProcess } from '../../lib/errors.shared.ts'
import { readJson, writeJson } from '../../lib/json-file.ts'
import { published, readMeta, resolveFile } from './files.ts'

export type Stored = { port?: number; tailnet?: string; tailnetError?: string }
export type Tailnet = {
  url: string
  verify(request: { headers: Record<string, string | string[] | undefined> }): Promise<boolean>
}

export const storedPath = (root: string) => join(root, '.server.json')
export const readStored = (root: string) => readJson<Stored>(storedPath(root), {})

const FORWARDING = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded']
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-cache',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
}
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

function list(title: string, links: [string, string][]) {
  const items = links
    .map(([href, label]) => `<li><a href="${escape(href)}">${escape(label)}</a></li>`)
    .join('')
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title><style>body{font:16px system-ui;margin:2rem;color-scheme:light dark}li{margin:.4rem 0}</style><h1>${escape(title)}</h1><ul>${items}</ul>`
}

const FIRST_PORT = 4790
const LAST_PORT = 4899
async function firstFree(listen: (port: number) => Promise<void>) {
  for (let port = FIRST_PORT; ; port++)
    try {
      return await listen(port)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || port === LAST_PORT) throw error
    }
}

export type Roots = (prefix: string) => Promise<string[]>

const PREFIXED = /^\/(_global|_project\/[a-z0-9-]+)(\/.*)?$/

export function artifactServer(root: string, roots: Roots = async () => []) {
  let lock: Awaited<ReturnType<typeof acquireLock>> | undefined
  let server: Server | undefined
  let port: number | undefined
  let tailnet: Tailnet | undefined

  async function admitted(request: IncomingMessage) {
    const forwarded = FORWARDING.some((key) => request.headers[key] !== undefined)
    const host = request.headers.host ?? ''
    const loopback = ['127.0.0.1', 'localhost'].some((name) => host === `${name}:${port}`)
    if (!forwarded && loopback) return true
    return Boolean(tailnet && host === new URL(tailnet.url).host && (await tailnet.verify(request)))
  }

  async function respond(request: IncomingMessage, response: ServerResponse) {
    const send = (status: number, body: string, headers: Record<string, string> = {}) => {
      response.writeHead(status, {
        ...HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        ...headers,
      })
      response.end(request.method === 'HEAD' ? undefined : body)
    }
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return send(405, 'Published pages are read-only.', { Allow: 'GET, HEAD' })
    if (!(await admitted(request)))
      return send(
        403,
        'Not allowed: open published pages on this machine, or from a tailnet login listed in tailscale.allow.',
      )
    const pathname = new URL(request.url ?? '/', 'http://local').pathname
    const html = { 'Content-Type': 'text/html; charset=utf-8' }
    if (pathname === '/')
      return send(
        200,
        list(
          'Published pages',
          (await published(root)).map((page) => [`/${page.slug}/`, page.title]),
        ),
        html,
      )
    const prefixed = PREFIXED.exec(pathname)
    const base = prefixed ? `/${prefixed[1]}` : ''
    const [, slug, rest] =
      /^\/([a-z0-9][a-z0-9-]*)(\/.*)?$/.exec(prefixed ? (prefixed[2] ?? '') : pathname) ?? []
    let scopeRoot: string | undefined
    let meta: Awaited<ReturnType<typeof readMeta>>
    for (const candidate of slug ? (prefixed ? await roots(prefixed[1]) : [root]) : []) {
      const found = await readMeta(join(candidate, slug))
      if (found && (!meta || (found.updated ?? 0) > (meta.updated ?? 0))) {
        meta = found
        scopeRoot = candidate
      }
    }
    if (!meta || !scopeRoot) return send(404, 'Not published.')
    if (meta.movedTo) return send(301, '', { Location: `${meta.movedTo}${rest?.slice(1) ?? ''}` })
    if (!rest) return send(301, '', { Location: `${base}/${slug}/` })
    const found = await resolveFile(join(scopeRoot, slug), rest)
    if ('file' in found) {
      response.writeHead(200, { ...HEADERS, 'Content-Type': found.type })
      if (request.method === 'HEAD') return response.end()
      createReadStream(found.file)
        .on('error', () => response.destroy())
        .pipe(response)
      return
    }
    if (found.status === 404 && rest === '/') {
      if (meta.pages.length === 1)
        return send(302, '', {
          Location: `${base}/${slug}/${encodeURIComponent(meta.pages[0])}`,
        })
      return send(
        200,
        list(
          meta.title,
          meta.pages.map((page) => [`${base}/${slug}/${encodeURIComponent(page)}`, page]),
        ),
        html,
      )
    }
    if (found.status === 301) return send(301, '', { Location: `${pathname}/` })
    send(found.status, found.status === 404 ? 'Not published.' : 'Not served.')
  }

  async function hold(): Promise<boolean> {
    if (server) return true
    await mkdir(root, { recursive: true })
    try {
      lock = await acquireLock(join(root, '.server.lock'), { pid: process.pid })
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Ultimate core already owns'))
        return false
      throw error
    }
    const stored = await readStored(root)
    const listening = createServer((request, response) =>
      inProcess(
        'a request belongs to this process; the client retries',
        respond(request, response).catch((error: unknown) => {
          console.error('Published pages: a request failed', error)
          if (!response.headersSent) response.writeHead(500, HEADERS)
          response.end('Failed; the error is in the Ultimate log.')
        }),
      ),
    )
    const listen = (on: number) =>
      new Promise<void>((resolve, reject) => {
        listening.once('error', reject)
        listening.listen(on, '127.0.0.1', () => {
          listening.off('error', reject)
          resolve()
        })
      })
    try {
      if (stored.port) await listen(stored.port)
      else await firstFree(listen)
    } catch (error) {
      await lock.close()
      lock = undefined
      throw new Error(
        stored.port
          ? `Published pages cannot listen on port ${stored.port} stored in ${storedPath(root)} (${String(error)}); stop the program using it, or delete that file to pick a new port (the page addresses change).`
          : `Published pages found no free port from ${FIRST_PORT} to ${LAST_PORT} (${String(error)}); free one of them.`,
        { cause: error },
      )
    }
    server = listening
    port = (listening.address() as AddressInfo).port
    await writeJson(storedPath(root), { port } satisfies Stored)
    return true
  }

  async function setTailnet(next: Tailnet | undefined, error?: string) {
    tailnet = next
    await writeJson(storedPath(root), {
      port,
      ...(next && { tailnet: next.url }),
      ...(error && { tailnetError: error }),
    } satisfies Stored)
  }

  async function close() {
    const closing = server
    server = undefined
    tailnet = undefined
    if (closing) {
      closing.closeAllConnections()
      await new Promise((resolve) => closing.close(resolve))
    }
    await lock?.close()
    lock = undefined
  }

  return { hold, close, setTailnet, holding: () => server !== undefined, port: () => port }
}
