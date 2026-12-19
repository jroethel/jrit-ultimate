import { existsSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { str, obj, opt } from '@earendil-works/pi-schema'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import { getOrThrow } from '@earendil-works/pi-durable/env'
import type { ExtensionHost } from '../../server/extensions.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import { implementAction } from '../../lib/actions.ts'
import { machineHostname } from '../../lib/machine.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { strEnum } from '../../lib/schema.ts'
import { every } from '../../lib/timers.shared.ts'
import { TailscaleApi } from '../tailscale/api.ts'
import { copyInto, leaveRedirect, readMeta, slugOf, sourceState } from './files.ts'
import { allPages, pagesIn, prefixOf, register, rootsOf } from './scopes.ts'
import { artifactServer, readStored } from './serve.ts'
import { ListAction, MoveAction, Published, RefreshAction } from './refs.ts'
import type { ArtifactPage } from './refs.ts'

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

export const globalRoot = (userHome: string) => join(userHome, '.ultimate/artifacts-global')

type Current = { root: string; global: string; server: ReturnType<typeof artifactServer> }
let open: (Current & { userHome: string; projectRoot: string }) | undefined

function openRoots() {
  if (!open)
    throw new Error('Published pages are not open yet; try again once Ultimate has started.')
  return open
}

async function linksOf(root: string, path: string) {
  const stored = await readStored(root)
  if (!stored.port)
    throw new Error(
      `No server address is stored in ${root}/.server.json yet; the Ultimate serving published pages is starting. Try again in a moment.`,
    )
  return {
    desktop: `http://127.0.0.1:${stored.port}${path}`,
    ...(stored.tailnet && { tailnet: `${stored.tailnet}${path}` }),
    tailnetError: stored.tailnetError,
  }
}

export const actions = {
  list: implementAction(ListAction, async () => {
    const { root, global, userHome } = openRoots()
    const stored = await readStored(root)
    const here = machineHostname()
    const pages = await Promise.all(
      (await allPages(root, global, userHome)).map(
        async ({ movedTo: _moved, projectKey: _key, stamp, ...page }): Promise<ArtifactPage> => ({
          ...page,
          ...(stored.port && { desktop: `http://127.0.0.1:${stored.port}${page.path}` }),
          ...(stored.tailnet && { tailnet: `${stored.tailnet}${page.path}` }),
          ...(page.source &&
            stamp &&
            page.scope !== 'project' &&
            page.machine === here && {
              onDisk: await sourceState(page.source, stamp).catch(() => 'changed' as const),
            }),
        }),
      ),
    )
    return { pages }
  }),
  refresh: implementAction(RefreshAction, async (args) => {
    const { root, global, userHome } = openRoots()
    const path = (args as { path?: unknown } | null)?.path
    const page = (await allPages(root, global, userHome)).find((found) => found.path === path)
    if (page?.scope === 'project')
      throw new Error(
        `${page.title} is a project page; it is refreshed by publishing it again from a branch.`,
      )
    if (!page?.source)
      throw new Error(
        `No page at ${String(path)} records its source file; list the pages, or ask an agent to publish it again.`,
      )
    if (page.machine !== machineHostname())
      throw new Error(
        `${page.title} was published on ${page.machine}; refresh it there, where its source file is.`,
      )
    const { pages: _pages, movedTo: _moved, updated: _updated, stamp: _stamp, ...meta } = page
    const { slug, scope, path: _path, folder, projectKey: _key, ...fields } = meta
    await copyInto(dirname(folder), page.source, slug, { ...fields, scope })
    return { path: page.path }
  }),
  move: implementAction(MoveAction, async (args) => {
    const { root, global } = openRoots()
    const { slug, from, to } = (args ?? {}) as { slug?: unknown; from?: unknown; to?: unknown }
    const dirs = { local: root, global }
    if (typeof slug !== 'string' || !isMovable(from) || !isMovable(to) || from === to)
      throw new Error(
        'move takes {slug, from, to} with from and to "local" or "global" and different; a project page moves by publishing it again from a branch.',
      )
    const source = join(dirs[from], slugOf(slug, slug))
    const meta = await readMeta(source)
    if (!meta || meta.movedTo)
      throw new Error(`No ${from} page ${slug}; list the pages to see where it is.`)
    const { pages: _pages, movedTo: _moved, updated: _updated, ...fields } = meta
    await copyInto(dirs[to], source, slug, { ...fields, scope: to })
    const path = `${prefixOf(to)}/${slug}/`
    await leaveRedirect(dirs[from], slug, path)
    return { path }
  }),
}

const isMovable = (scope: unknown): scope is 'local' | 'global' =>
  scope === 'local' || scope === 'global'

export default function artifacts(host: ExtensionHost) {
  host.want(TailscaleApi)
  let current: Current | undefined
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
    const global = globalRoot(host.userHome)
    const server = artifactServer(root, rootsOf(root, global, host.userHome))
    current = { root, global, server }
    open = { ...current, userHome: host.userHome, projectRoot: host.projectRoot }
    if (existsSync(pagesIn(host.projectRoot))) await register(root, host.projectRoot)
    opened.defer(async () => {
      current = undefined
      open = undefined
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
          "Publish an HTML or Markdown page, or a folder holding pages and their assets, under a stable address that outlives this conversation and restarts, and opens on the user's phone over the tailnet. {path, title, slug?, scope?}: path is an .html or .md file or a folder (Markdown is rendered to a page, raw HTML in it dropped); title names it; slug (lowercase, digits, dashes) defaults from the title; scope is local (default: this machine only), global (synced to the user's other machines) or project (copied into your checkout's .ultimate/artifacts/ for you to commit, so it travels with the repo; never for private content in a public repo). Publishing the same slug again replaces the content and keeps the address. Copies the files (never links); skips JSON, dotfiles, symlinks and types it does not serve. Returns the desktop link and, when mapped, the tailnet link: hand the user those, never a file path or your own http.server. A document you write for the user (a guide, report, draft, plan) is published too: publish its .md file and give the link; the Artifacts tab shows when the file changed since and refreshes it.",
        ...safeToRerun(
          'a rerun copies the same files again into the same slug and returns the same links',
        ),
        parameters: obj({
          path: str(),
          title: str({ minLength: 1, maxLength: 200 }),
          slug: opt(str()),
          scope: opt(strEnum(['local', 'global', 'project'])),
        }),
        async execute(args, api, context) {
          if (!current)
            throw new Error(
              'Published pages are not open yet; try again once Ultimate has started.',
            )
          const { root, global } = current
          const scope = args.scope ?? 'local'
          const cwd = api.env?.cwd ?? host.projectRoot
          const source = api.env
            ? getOrThrow(await api.env.absolutePath(args.path, context))
            : resolve(args.path)
          const slug = slugOf(args.title, args.slug)
          const key = scope === 'project' ? await register(root, host.projectRoot, cwd) : undefined
          const into = scope === 'local' ? root : scope === 'global' ? global : pagesIn(cwd)
          const { pages, skipped } = await copyInto(into, source, slug, {
            title: args.title,
            scope,
            project: basename(host.projectRoot),
            conversation: api.conversationId,
            machine: machineHostname(),
            ...(scope !== 'project' && { source }),
          })
          await tick()
          const base = `${prefixOf(scope, key)}/${slug}/`
          const links = await linksOf(
            root,
            pages.length === 1 ? `${base}${encodeURIComponent(pages[0])}` : base,
          )
          const { desktop, tailnet } = links
          await api.commit(
            (tx) =>
              host.emit(tx, Published, {
                slug,
                title: args.title,
                desktop,
                ...(tailnet && { tailnet }),
                conversation: api.conversationId,
                scope,
              }),
            context,
          )
          const lines = [
            `Published "${args.title}" as ${slug} (${scope}, ${pages.length} page${pages.length === 1 ? '' : 's'}).`,
            ...(scope === 'project'
              ? [
                  `Files: ${join(into, slug)}; commit them in this checkout, or the page is lost when it is discarded (local keeps it on this machine).`,
                ]
              : []),
            `Desktop: ${desktop}`,
            tailnet
              ? `Tailnet: ${tailnet}`
              : `Tailnet: none${links.tailnetError ? ` (${links.tailnetError})` : ' (Tailscale is off or not ready)'}; the desktop link works.`,
            ...(skipped.length ? [`Skipped: ${skipped.join(', ')}`] : []),
          ]
          return { output: [{ type: 'text', text: lines.join('\n') }] }
        },
      }),
    ],
  })
}
