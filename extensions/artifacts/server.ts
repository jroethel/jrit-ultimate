import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { str, obj, opt } from '@earendil-works/pi-schema'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import { getOrThrow } from '@earendil-works/pi-durable/env'
import type { ExtensionHost } from '../../server/extensions.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { every } from '../../lib/timers.shared.ts'
import { TailscaleApi } from '../tailscale/api.ts'
import { copyInto, slugOf } from './files.ts'
import { artifactServer, readStored } from './serve.ts'
import { Published } from './refs.ts'

export const STANDBY_MS = 10_000

export async function artifactsRoot(userHome: string) {
  const configured = (await readSettings(userSettingsPath(userHome))).artifacts
  const root =
    configured && typeof configured === 'object' && !Array.isArray(configured)
      ? configured.root
      : undefined
  if (root === undefined) return join(userHome, '.ultimate/artifacts')
  if (typeof root !== 'string' || !isAbsolute(root))
    throw new Error(
      `artifacts.root in ~/.ultimate/settings.json must be an absolute path, such as "/Users/me/pages"; it is ${JSON.stringify(root)}.`,
    )
  return root
}

export default function artifacts(host: ExtensionHost) {
  host.want(TailscaleApi)
  let current: { root: string; server: ReturnType<typeof artifactServer> } | undefined
  let tailnetTried = false

  async function mapTailnet() {
    const tailscale = host.want(TailscaleApi)
    if (!current?.server.holding() || tailnetTried || tailscale?.status().state !== 'ready') return
    tailnetTried = true
    try {
      await current.server.setTailnet(await tailscale.publish(current.root, current.server.port()!))
    } catch (error) {
      tailnetTried = false
      const message = error instanceof Error ? error.message : String(error)
      await current.server.setTailnet(undefined, message)
      host.notice(
        `Published pages have no tailnet link yet (desktop links work; retried every ${STANDBY_MS / 1000} s): ${message}`,
      )
    }
  }
  async function tick() {
    if (!current || !existsSync(current.root)) return
    if (!current.server.holding() && (await current.server.hold())) tailnetTried = false
    await mapTailnet()
  }

  host.onOpen(async (opened) => {
    const root = await artifactsRoot(host.userHome)
    const server = artifactServer(root)
    current = { root, server }
    opened.defer(async () => {
      current = undefined
      await server.close()
    })
    tailnetTried = false
    const checked = () =>
      tick().catch((error: unknown) => host.notice(`Published pages: ${String(error)}`))
    await checked()
    opened.defer(every(STANDBY_MS, checked))
  })

  return defineExtension({
    name: 'artifacts',
    tools: [
      defineTool({
        name: 'publish',
        description:
          "Publish an HTML page, or a folder holding pages and their assets, under a stable address that outlives this conversation and restarts, and opens on the user's phone over the tailnet. {path, title, slug?}: path is an .html file or a folder; title names it; slug (lowercase, digits, dashes) defaults from the title. Publishing the same slug again replaces the content and keeps the address. Copies the files (never links); skips JSON, dotfiles, symlinks and types it does not serve. Returns the desktop link and, when mapped, the tailnet link: hand the user those, never a file path or your own http.server.",
        ...safeToRerun(
          'a rerun copies the same files again into the same slug and returns the same links',
        ),
        parameters: obj({
          path: str(),
          title: str({ minLength: 1, maxLength: 200 }),
          slug: opt(str()),
        }),
        async execute(args, api, context) {
          if (!current)
            throw new Error(
              'Published pages are not open yet; try again once Ultimate has started.',
            )
          const { root } = current
          const source = api.env
            ? getOrThrow(await api.env.absolutePath(args.path, context))
            : resolve(args.path)
          const slug = slugOf(args.title, args.slug)
          const { pages, skipped } = await copyInto(root, source, slug, args.title)
          await tick()
          const stored = await readStored(root)
          if (!stored.port)
            throw new Error(
              `Published ${slug}, but no server address is stored in ${root}/.server.json yet; the Ultimate serving it is starting. Call publish again in a moment.`,
            )
          const path = pages.length === 1 ? `/${slug}/${encodeURIComponent(pages[0])}` : `/${slug}/`
          const desktop = `http://127.0.0.1:${stored.port}${path}`
          const tailnet = stored.tailnet && `${stored.tailnet}${path}`
          await api.commit(
            (tx) =>
              host.emit(tx, Published, {
                slug,
                title: args.title,
                desktop,
                ...(tailnet && { tailnet }),
                conversation: api.conversationId,
              }),
            context,
          )
          const lines = [
            `Published "${args.title}" as ${slug} (${pages.length} page${pages.length === 1 ? '' : 's'}).`,
            `Desktop: ${desktop}`,
            tailnet
              ? `Tailnet: ${tailnet}`
              : `Tailnet: none${stored.tailnetError ? ` (${stored.tailnetError})` : ' (Tailscale is off or not ready)'}; the desktop link works.`,
            ...(skipped.length ? [`Skipped: ${skipped.join(', ')}`] : []),
          ]
          return { output: [{ type: 'text', text: lines.join('\n') }] }
        },
      }),
    ],
  })
}
