import { randomUUID } from 'node:crypto'
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { basename, extname, join, sep } from 'node:path'
import { ignoring, isMissing, settled } from '../../lib/errors.shared.ts'
import type { Scope } from './refs.ts'

export const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
}
const MAX_FILES = 500
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/
const isPage = (name: string) => /\.html?$/i.test(name)

export type Meta = {
  title: string
  pages: string[]
  scope?: Scope
  published?: number
  updated?: number
  project?: string
  conversation?: number
  machine?: string
  movedTo?: string
}
export type Fields = Omit<Meta, 'pages' | 'updated' | 'movedTo'>

export const readMeta = async (folder: string) => {
  const raw = await readFile(join(folder, '.artifact.json'), 'utf8').catch(ignoring(isMissing))
  return raw === undefined ? undefined : (JSON.parse(raw) as Meta)
}

export async function resolveFile(
  root: string,
  pathname: string,
): Promise<{ file: string; type: string } | { status: 301 | 400 | 403 | 404 }> {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return { status: 400 }
  }
  const parts = decoded.split('/').filter(Boolean)
  if (
    decoded.includes('\0') ||
    decoded.includes('\\') ||
    parts.some((part) => part.startsWith('.'))
  )
    return { status: 403 }
  const realRoot = await realpath(root)
  let file: string
  try {
    file = await realpath(join(realRoot, ...parts))
  } catch (error) {
    ignoring(isMissing)(error)
    return { status: 404 }
  }
  if (file !== realRoot && !file.startsWith(realRoot + sep)) return { status: 403 }
  if ((await lstat(file)).isDirectory()) {
    if (!decoded.endsWith('/')) return { status: 301 }
    file = join(file, 'index.html')
    if (!(await lstat(file).catch(ignoring(isMissing)))?.isFile()) return { status: 404 }
  }
  const type = TYPES[extname(file).toLowerCase()]
  return type ? { file, type } : { status: 403 }
}

export function slugOf(title: string, slug?: string) {
  const chosen =
    slug ??
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64)
  if (!SLUG.test(chosen))
    throw new Error(
      `Invalid slug "${chosen}": use lowercase letters, digits and dashes, starting with a letter or digit, at most 64 characters; pass slug to choose one.`,
    )
  return chosen
}

async function collect(source: string, into: string, files: [string, string][], skipped: string[]) {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    if (entry.name.startsWith('.')) skipped.push(`${from} (dotfile)`)
    else if (entry.isSymbolicLink()) skipped.push(`${from} (symlink)`)
    else if (entry.isDirectory()) await collect(from, join(into, entry.name), files, skipped)
    else if (!entry.isFile() || !TYPES[extname(entry.name).toLowerCase()])
      skipped.push(`${from} (type not served)`)
    else files.push([from, join(into, entry.name)])
    if (files.length > MAX_FILES)
      throw new Error(
        `${source} holds more than ${MAX_FILES} files to publish; publish the folder that holds only the page and its assets.`,
      )
  }
}

const publishing = new Map<string, Promise<unknown>>()

export function copyInto(root: string, source: string, slug: string, fields: Fields) {
  const target = join(root, slug)
  const turn = settled(publishing.get(target) ?? Promise.resolve()).then(() =>
    copyOnce(root, source, slug, fields),
  )
  publishing.set(target, turn)
  return turn.finally(() => {
    if (publishing.get(target) === turn) publishing.delete(target)
  })
}

async function copyOnce(root: string, source: string, slug: string, fields: Fields) {
  const stat = await lstat(source).catch((error: unknown) => {
    ignoring(isMissing)(error)
    throw new Error(`Nothing to publish at ${source}; pass the path of an HTML page or its folder.`)
  })
  const files: [string, string][] = []
  const skipped: string[] = []
  if (stat.isSymbolicLink())
    throw new Error(`${source} is a symlink; publish the file or folder it points to.`)
  if (stat.isDirectory()) await collect(source, '', files, skipped)
  else if (isPage(source) && !basename(source).startsWith('.'))
    files.push([source, basename(source)])
  else
    throw new Error(
      `${source} is not an HTML page; publish an .html file or the folder holding one.`,
    )
  const pages = files.map(([, to]) => to).filter((to) => isPage(to) && !to.includes(sep))
  if (!pages.length)
    throw new Error(
      `${source} has no HTML page at its top level; publish the folder that holds the page.`,
    )
  await mkdir(root, { recursive: true })
  const staging = join(root, `.staging-${slug}-${randomUUID()}`)
  const retired = join(root, `.retired-${slug}-${randomUUID()}`)
  try {
    for (const [from, to] of files) {
      await mkdir(join(staging, to, '..'), { recursive: true })
      await copyFile(from, join(staging, to))
    }
    const target = join(root, slug)
    const before = await readMeta(target)
    const now = Date.now()
    const meta: Meta = {
      ...fields,
      pages: pages.toSorted(),
      published: fields.published ?? (before?.movedTo ? now : (before?.published ?? now)),
      updated: now,
    }
    await writeFile(join(staging, '.artifact.json'), JSON.stringify(meta))
    if (!before && (await lstat(target).catch(ignoring(isMissing))))
      throw new Error(
        `${target} exists and was not published; choose another slug, or move that folder out of the pages root.`,
      )
    const replaced = await rename(target, retired).then(() => true, ignoring(isMissing))
    await rename(staging, target).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error
      throw new Error(
        `Another publish of ${slug} finished at the same moment (another Ultimate); call publish again.`,
        { cause: error },
      )
    })
    if (replaced) await rm(retired, { recursive: true, force: true })
    return { pages: meta.pages, skipped }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

export async function published(root: string) {
  const entries = await readdir(root, { withFileTypes: true }).catch(ignoring(isMissing))
  const list: (Meta & { slug: string })[] = []
  for (const entry of entries ?? []) {
    if (!entry.isDirectory() || !SLUG.test(entry.name)) continue
    const meta = await readMeta(join(root, entry.name))
    if (meta && !meta.movedTo) list.push({ slug: entry.name, ...meta })
  }
  return list.toSorted((a, b) => a.title.localeCompare(b.title))
}

export async function leaveRedirect(root: string, slug: string, to: string) {
  const target = join(root, slug)
  const meta = await readMeta(target)
  if (!meta || meta.movedTo)
    throw new Error(`${slug} is not published in ${root}; list the pages to see where it is.`)
  const stub = join(root, `.staging-${slug}-${randomUUID()}`)
  const retired = join(root, `.retired-${slug}-${randomUUID()}`)
  await mkdir(stub)
  await writeFile(
    join(stub, '.artifact.json'),
    JSON.stringify({ title: meta.title, pages: [], movedTo: to } satisfies Meta),
  )
  await rename(target, retired)
  await rename(stub, target)
  await rm(retired, { recursive: true, force: true })
}
