import { existsSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { BACKGROUND_CONTEXT as background } from '@earendil-works/chord/context'
import { bool, str, obj, opt } from '@earendil-works/pi-schema'
import { ROOT_CONVERSATION_ID, defineExtension, defineTool } from '@earendil-works/pi-durable'
import { getOrThrow } from '@earendil-works/pi-durable/env'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { ActionContext } from '../../server/actions.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import { implementAction } from '../../lib/actions.ts'
import { defineEffect } from '../../lib/effect.ts'
import { machineHostname } from '../../lib/machine.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { strEnum } from '../../lib/schema.ts'
import { every } from '../../lib/timers.shared.ts'
import { TailscaleApi } from '../tailscale/api.ts'
import { packsFor } from './brands.ts'
import { copyInto, leaveRedirect, published, readMeta, slugOf, sourceState } from './files.ts'
import { linkPages, linksIn } from './links.ts'
import { allPages, pagesIn, prefixOf, register, rootsOf } from './scopes.ts'
import { artifactServer, readStored } from './serve.ts'
import { cleanUp, discard, dueIn, expiresAt, keptIn, restore, setKept, trashIn } from './trash.ts'
import {
  DeleteAction,
  KeepAction,
  ListAction,
  MoveAction,
  Published,
  RefreshAction,
  RestoreAction,
} from './refs.ts'
import type { ArtifactPage, TrashedPage } from './refs.ts'

export const STANDBY_MS = 10_000
const CLEAN_UP_EVERY_MS = 3_600_000
const EXPIRE_DAYS = 30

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

export async function expireDays(userHome: string) {
  const settings = await readSettings(userSettingsPath(userHome))
  const days =
    (settings.artifacts as { expireDays?: unknown } | undefined)?.expireDays ?? EXPIRE_DAYS
  if (days === 'never') return null
  if (!isDays(days))
    throw new Error(
      `artifacts.expireDays in ~/.ultimate/settings.json must be a whole number of days from 1, or "never"; it is ${JSON.stringify(days)}.`,
    )
  return days
}

const isDays = (days: unknown): days is number => Number.isSafeInteger(days) && Number(days) >= 1

export const globalRoot = (userHome: string) => join(userHome, '.ultimate/artifacts-global')

type Current = { root: string; global: string; server: ReturnType<typeof artifactServer> }
let open:
  | (Current & { userHome: string; projectRoot: string; link: () => Promise<void> })
  | undefined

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
    const days = await expireDays(userHome)
    const kept = await keptIn(root)
    const pages = await Promise.all(
      (await allPages(root, global, userHome)).map(
        async ({
          movedTo: _moved,
          projectKey: _key,
          renewed,
          cwd: _cwd,
          root: _root,
          stamp,
          ...page
        }): Promise<ArtifactPage> => ({
          ...page,
          ...(page.scope === 'local' && {
            kept: kept.has(page.slug),
            expires: expiresAt({ ...page, renewed }, kept.has(page.slug), days),
          }),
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
    const trashed = async (scope: TrashedPage['scope'], dir: string) =>
      (await trashIn(dir)).map(({ id, slug, title, gone }): TrashedPage => ({
        id,
        slug,
        title,
        scope,
        path: `${prefixOf(scope)}/${slug}/`,
        gone,
      }))
    return {
      pages,
      trash: [...(await trashed('local', root)), ...(await trashed('global', global))],
      expireDays: days,
    }
  }),
  keep: implementAction(KeepAction, async (args, ctx) => {
    const { root } = openRoots()
    const { slug, keep } = (args ?? {}) as { slug?: unknown; keep?: unknown }
    if (typeof slug !== 'string' || typeof keep !== 'boolean')
      throw new Error('keep takes {slug, keep}: a local page and true or false.')
    if (!(await published(root)).some((page) => page.slug === slug))
      throw new Error(`No local page ${slug}; only local pages expire, so only they can be kept.`)
    await setKept(root, slug, keep)
    return recorded(ctx, `artifacts.kept.${slug}`, keep)
  }),
  delete: implementAction(DeleteAction, async (args, ctx) => {
    const { slug, scope } = (args ?? {}) as { slug?: unknown; scope?: unknown }
    if (typeof slug !== 'string' || !isMovable(scope))
      throw new Error(
        'delete takes {slug, scope} with scope "local" or "global"; a project page is deleted in its repository.',
      )
    const id = await discard(dirOf(scope), slug, 'deleted')
    await openRoots().link()
    await recorded(ctx, `artifacts.deleted.${scope}.${slug}`, true)
    return { id }
  }),
  restore: implementAction(RestoreAction, async (args, ctx) => {
    const { id, scope } = (args ?? {}) as { id?: unknown; scope?: unknown }
    if (typeof id !== 'string' || !isMovable(scope))
      throw new Error('restore takes {id, scope} of a page in the trash; list shows them.')
    const slug = await restore(dirOf(scope), id)
    await openRoots().link()
    return recorded(ctx, `artifacts.deleted.${scope}.${slug}`, false)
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
    const packs = await packsFor(page.cwd ?? dirname(page.source), userHome)
    await copyInto(dirname(folder), page.source, slug, { ...fields, scope }, packs)
    return { path: page.path }
  }),
  move: implementAction(MoveAction, async (args) => {
    const { root, global, link } = openRoots()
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
    await link()
    return { path }
  }),
}

async function recorded(ctx: ActionContext, key: string, value: boolean) {
  await ctx.host.harness().commit((tx) => ctx.uiChanged(tx, { key, value }), background)
  return null
}

const dirOf = (scope: 'local' | 'global') =>
  scope === 'local' ? openRoots().root : openRoots().global

const isMovable = (scope: unknown): scope is 'local' | 'global' =>
  scope === 'local' || scope === 'global'

export default function artifacts(host: ExtensionHost) {
  host.want(TailscaleApi)
  let current: Current | undefined
  let tailnetTried = false

  const previewMayRunOnTheRealProject = Boolean(process.env.ULTIMATE_INSTANCE_OWNER)
  let linking = Promise.resolve()
  let reportedLinks = ''
  function link() {
    linking = linking.then(async () => {
      if (!current || previewMayRunOnTheRealProject) return
      const problem = await linkPages(host.projectRoot, [current.root, current.global]).then(
        (inTheWay) =>
          inTheWay.length
            ? `${inTheWay.join(', ')} already exists and is not a link to a published page; move it away, and the link appears within ${STANDBY_MS / 1000} s.`
            : '',
        (error: unknown) =>
          `${String(error)} Make ${linksIn(host.projectRoot)} a folder Ultimate can write to; it tries again every ${STANDBY_MS / 1000} s.`,
      )
      if (problem && problem !== reportedLinks)
        host.notice(`Published pages are live, but not all are linked in this project: ${problem}`)
      reportedLinks = problem
    })
    return linking
  }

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
  const CleanUp = defineEffect<null, number>('artifacts.clean-up', async () => {
    try {
      const root = await artifactsRoot(host.userHome)
      const moved = await cleanUp(root, await expireDays(host.userHome))
      return moved + (await cleanUp(globalRoot(host.userHome), null))
    } catch (error) {
      host.notice(
        `Artifacts: moving expired pages to the trash failed (tried again within the hour): ${String(error)}`,
      )
      throw error
    }
  })
  let cleanedAt = 0
  async function scheduleCleanUp() {
    if (!current?.server.holding() || Date.now() - cleanedAt < CLEAN_UP_EVERY_MS) return
    cleanedAt = Date.now()
    const due = [
      await dueIn(current.root, await expireDays(host.userHome)),
      await dueIn(current.global, null),
    ]
    if (!due.some(({ expired, purged }) => expired.length + purged.length)) return
    await host.harness().commit(
      (tx) =>
        tx.createTask(CleanUp, null, {
          conversationId: ROOT_CONVERSATION_ID,
          ownership: { kind: 'conversation' },
          background: true,
        }),
      background,
    )
    host.harness().resume()
  }
  async function tick() {
    if (!current || !existsSync(current.root)) return
    if (!current.server.holding() && (await current.server.hold())) tailnetTried = false
    await mapTailnet()
    await scheduleCleanUp()
  }

  host.onOpen(async (opened) => {
    const root = await artifactsRoot(host.userHome)
    const global = globalRoot(host.userHome)
    const server = artifactServer(root, rootsOf(root, global, host.userHome))
    current = { root, global, server }
    open = { ...current, userHome: host.userHome, projectRoot: host.projectRoot, link }
    if (existsSync(pagesIn(host.projectRoot))) await register(root, host.projectRoot)
    opened.defer(async () => {
      current = undefined
      open = undefined
      await server.close()
    })
    tailnetTried = false
    const checked = async () => {
      await tick().catch((error: unknown) => host.notice(`Published pages: ${String(error)}`))
      await link()
    }
    await checked()
    opened.defer(every(STANDBY_MS, checked))
  })

  return defineExtension({
    name: 'artifacts',
    tasks: [CleanUp],
    tools: [
      defineTool({
        name: 'publish',
        description:
          "Publish an HTML or Markdown page, or a folder holding pages and their assets, under a stable address that outlives this conversation and restarts, and opens on the user's phone over the tailnet. {path, title, slug?, scope?, keep?}: path is an .html or .md file or a folder (Markdown is rendered to a page, raw HTML in it dropped; a `brand: elucid-flow` line at its top gives it that brand pack's look); title names it; slug (lowercase, digits, dashes) defaults from the title; scope is local (default: this machine only), global (synced to the user's other machines) or project (copied into your checkout's .ultimate/artifacts/ for you to commit, so it travels with the repo; never for private content in a public repo). Publishing the same slug again replaces the content and keeps the address. A local page expires 30 days (the user's setting) after it was last published and goes to the trash; publishing it again restarts the days. keep: true exempts it: pass it only when the user asked to keep the page or a lasting record links to it. Copies the files (never links); skips JSON, dotfiles, symlinks and types it does not serve. Returns the tailnet link, which opens on the user's phone too, then the desktop link, which works only on this machine: hand the user both in that order (the desktop link alone when there is no tailnet link), never a file path or your own http.server. A document you write for the user (a guide, report, draft, plan) is published too: publish its .md file and give the link; the Artifacts tab shows when the file changed since and refreshes it.",
        ...safeToRerun(
          'a rerun copies the same files again into the same slug and returns the same links',
        ),
        parameters: obj({
          path: str(),
          title: str({ minLength: 1, maxLength: 200 }),
          slug: opt(str()),
          scope: opt(strEnum(['local', 'global', 'project'])),
          keep: opt(bool()),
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
          const { pages, skipped, brands } = await copyInto(
            into,
            source,
            slug,
            {
              title: args.title,
              scope,
              project: basename(host.projectRoot),
              conversation: api.conversationId,
              machine: machineHostname(),
              ...(scope !== 'project' && { source, cwd, root: host.projectRoot }),
            },
            await packsFor(cwd, host.userHome),
          )
          if (args.keep && scope === 'local') await setKept(root, slug, true)
          await link()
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
            ...brands.map((brand) => `Brand: ${brand}`),
            ...(tailnet ? [`Tailnet: ${tailnet}`] : []),
            `Desktop (works only on this machine): ${desktop}`,
            ...(tailnet
              ? []
              : [
                  `Tailnet: none${links.tailnetError ? ` (${links.tailnetError})` : ' (Tailscale is off or not ready)'}; the desktop link works.`,
                ]),
            ...(skipped.length ? [`Skipped: ${skipped.join(', ')}`] : []),
          ]
          return { output: [{ type: 'text', text: lines.join('\n') }] }
        },
      }),
    ],
  })
}
