import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { ROOT_CONVERSATION_ID, defineExtension } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { readJson, updateJson } from '../../lib/json-file.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { Item } from '../done/api.ts'
import { FOLDER, idOf, readEntries } from './entries.ts'
import type { Entry } from './entries.ts'
import { PageAction, SeenAction, UnreadAction } from './refs.ts'

export default defineExtension({ name: 'changelog' })

type Seen = { seen: string[] | null }
type Host = Pick<ExtensionHost, 'ultimateRoot' | 'userHome' | 'doc' | 'harness'>

const seenPath = (host: Host) => join(host.userHome, '.ultimate/changelog-seen.json')
const readSeen = (path: string) => readJson<Seen>(path, { seen: null })

async function unseen(host: Host, entries: Entry[]) {
  const ids = entries.map(idOf)
  const path = seenPath(host)
  const { seen } = await readSeen(path)
  if (seen) return ids.filter((id) => !seen.includes(id))
  await updateJson(path, readSeen, (value) => {
    value.seen ??= ids
  })
  return []
}

async function setupChanges(host: Host) {
  const token = host.doc('done')
  if (!token) return undefined
  const doc = (await host.harness().snapshot(token, ROOT_CONVERSATION_ID, context)) as
    | { items: Item[] }
    | undefined
  return (doc?.items ?? [])
    .filter((item) => item.kind === 'settings')
    .map((item) => ({
      date: new Date(item.at).toLocaleDateString('en-CA'),
      by: 'setup',
      name: item.title,
      text: item.gist ?? '',
    }))
}

const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"

export async function selfContained(folder: string, data: object, images: string[]) {
  const file = (name: string) => readFile(join(folder, basename(name)), 'utf8')
  const pictures = await Promise.all(
    images.map(async (name) => [
      name,
      `data:image/png;base64,${await readFile(join(folder, basename(name)), 'base64')}`,
    ]),
  )
  const json = JSON.stringify({ ...data, images: Object.fromEntries(pictures) })
  const [html, fonts, styles, script] = await Promise.all(
    ['index.html', 'archivo.css', 'changelog.css', 'changelog.js'].map(file),
  )
  return html
    .replace(/<link rel="stylesheet"[^>]*>|<script src=[^>]*><\/script>/g, '')
    .replace(
      '</head>',
      () =>
        `<meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>${fonts}${styles}</style></head>`,
    )
    .replace(
      '</body>',
      () =>
        `<script>globalThis.CHANGELOG = ${json.replaceAll('<', '\\u003c')}</script><script>${script}</script></body>`,
    )
}

export const pollActions = ['unread']

export const actions = {
  unread: implementAction(UnreadAction, async (_args, { host }: { host: Host }) => ({
    count: (await unseen(host, await readEntries(host.ultimateRoot))).length,
  })),
  page: implementAction(PageAction, async (_args, { host }: { host: Host }) => {
    const entries = await readEntries(host.ultimateRoot)
    const fresh = await unseen(host, entries)
    const data = {
      entries: entries.map((entry) => ({ ...entry, new: fresh.includes(idOf(entry)) })),
      setup: await setupChanges(host),
    }
    const images = entries.flatMap(({ image }) => image ?? [])
    return { html: await selfContained(join(host.ultimateRoot, FOLDER), data, images), fresh }
  }),
  seen: implementAction(
    SeenAction,
    async (args, { host, by }: { host: Host; by: { source: string } }) => {
      const ids = (args as { ids?: unknown } | null)?.ids
      if (!Array.isArray(ids) || !ids.every((id) => /^[0-9a-f]{12}$/.test(String(id))))
        throw new Error('Pass { ids }, the ids page returned as fresh')
      if (by.source !== 'person' || !ids.length) return { seen: 0 }
      await updateJson(seenPath(host), readSeen, (value) => {
        value.seen = [...new Set([...(value.seen ?? []), ...ids])]
      })
      return { seen: ids.length }
    },
  ),
}
