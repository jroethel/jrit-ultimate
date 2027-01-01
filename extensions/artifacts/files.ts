import { createHash, randomUUID } from 'node:crypto'
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { basename, extname, join, sep } from 'node:path'
import { ignoring, isMissing, settled } from '../../lib/errors.shared.ts'
import { loadBrand } from './brands.ts'
import type { Packs } from './brands.ts'
import { asPage, brandIn, isMarkdown, renderMarkdown } from './markdown.ts'
import type { Ref, Scope } from './refs.ts'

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
export const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/
const isPage = (name: string) => /\.html?$/i.test(name)

export type Meta = {
  title: string
  pages: string[]
  scope?: Scope
  published?: number
  updated?: number
  project?: string
  root?: string
  conversation?: number
  machine?: string
  source?: string
  cwd?: string
  stamp?: string
  renewed?: number
  movedTo?: string
  repo?: string
  ref?: Ref
  broken?: boolean
  walled?: boolean
  here?: boolean
}
export type Fields = Omit<Meta, 'pages' | 'updated' | 'movedTo' | 'ref' | 'broken' | 'here'>

export const LOCAL_RECORD = '.local.json'
export const SHARED_FIELDS = [
  'title',
  'pages',
  'scope',
  'published',
  'updated',
  'renewed',
  'project',
  'repo',
  'walled',
]

export const sharedRecord = (meta: Meta) =>
  Object.fromEntries(Object.entries(meta).filter(([key]) => SHARED_FIELDS.includes(key)))

const maybe = (type: 'number' | 'string', ...values: unknown[]) =>
  values.every((value) => value === undefined || typeof value === type)

function parsed(raw: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw)
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
}

export function parseMeta(raw: string): Meta | undefined {
  const value = parsed(raw)
  const sound =
    value &&
    typeof value.title === 'string' &&
    Array.isArray(value.pages) &&
    value.pages.every((page) => typeof page === 'string') &&
    maybe('number', value.published, value.updated, value.renewed) &&
    maybe('string', value.project, value.repo)
  return sound ? (value as Meta) : undefined
}

export async function readMeta(folder: string): Promise<Meta | undefined> {
  const read = (name: string) => readFile(join(folder, name), 'utf8').catch(ignoring(isMissing))
  const raw = await read('.artifact.json')
  if (raw === undefined) return undefined
  const meta = parseMeta(raw)
  const own = await read(LOCAL_RECORD)
  const local = own === undefined ? {} : parsed(own)
  if (!meta || !local) return { title: basename(folder), pages: [], broken: true }
  return { ...meta, ...local, here: own !== undefined }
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

type Copy = [from: string, to: string]

async function collect(source: string, into: string, files: Copy[], skipped: string[]) {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    if (entry.name.startsWith('.')) skipped.push(`${from} (dotfile)`)
    else if (entry.isSymbolicLink()) skipped.push(`${from} (symlink)`)
    else if (entry.isDirectory()) await collect(from, join(into, entry.name), files, skipped)
    else if (entry.isFile() && isMarkdown(entry.name))
      files.push([from, join(into, asPage(entry.name))])
    else if (!entry.isFile() || !TYPES[extname(entry.name).toLowerCase()])
      skipped.push(`${from} (type not served)`)
    else files.push([from, join(into, entry.name)])
    if (files.length > MAX_FILES)
      throw new Error(
        `${source} holds more than ${MAX_FILES} files to publish; publish the folder that holds only the page and its assets.`,
      )
  }
}

export type MayReplace = (old: Meta) => boolean
export const holdsCopy: MayReplace = (old) => old.pages.length > 0

const ifRecord = (mayReplace: MayReplace) => async (retired: string) => {
  const old = await readMeta(retired)
  return old !== undefined && (old.broken === true || mayReplace(old))
}

export async function swapIn(
  root: string,
  slug: string,
  staging: string | undefined,
  mayReplace: (retired: string) => Promise<boolean>,
) {
  const target = join(root, slug)
  const retired = join(root, `.retired-${slug}-${randomUUID()}`)
  const replaced = await rename(target, retired).then(() => true, ignoring(isMissing))
  let allowed = !replaced
  try {
    allowed ||= await mayReplace(retired)
  } finally {
    if (!allowed)
      await rename(retired, target).catch((error: unknown) => {
        throw new Error(
          `${target} changed twice at the same moment; one version is in ${retired}. Compare them, and move that folder back or delete it.`,
          { cause: error },
        )
      })
  }
  if (!allowed)
    throw new Error(
      `${target} changed at the same moment, and it was left as it is; list the pages, then try again or use another slug.`,
    )
  if (staging)
    await rename(staging, target).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error
      throw new Error(
        `Another publish of ${slug} finished at the same moment (another Ultimate); call publish again.`,
        { cause: error },
      )
    })
  if (replaced) await rm(retired, { recursive: true, force: true })
}

const publishing = new Map<string, Promise<unknown>>()

export function copyInto(
  root: string,
  source: string,
  slug: string,
  fields: Fields,
  packs: Packs = { roots: [], fontStore: '' },
  mayReplace: MayReplace = () => true,
) {
  const target = join(root, slug)
  const turn = settled(publishing.get(target) ?? Promise.resolve()).then(() =>
    copyOnce(root, source, slug, fields, packs, mayReplace),
  )
  publishing.set(target, turn)
  return turn.finally(() => {
    if (publishing.get(target) === turn) publishing.delete(target)
  })
}

async function sourceFiles(source: string) {
  const found = await lstat(source).catch((error: unknown) => {
    ignoring(isMissing)(error)
    throw new Error(
      `Nothing to publish at ${source}; pass the path of an HTML or Markdown page or its folder.`,
    )
  })
  const files: Copy[] = []
  const skipped: string[] = []
  if (found.isSymbolicLink())
    throw new Error(`${source} is a symlink; publish the file or folder it points to.`)
  if (found.isDirectory()) await collect(source, '', files, skipped)
  else if (basename(source).startsWith('.') || !(isPage(source) || isMarkdown(source)))
    throw new Error(
      `${source} is not an HTML or Markdown page; publish an .html or .md file or the folder holding one.`,
    )
  else files.push([source, isMarkdown(source) ? asPage(basename(source)) : basename(source)])
  const targets = new Map<string, string>()
  for (const [from, to] of files) {
    const other = targets.get(to)
    if (other)
      throw new Error(
        `${from} and ${other} would both publish as ${to}; rename one of them or publish them apart.`,
      )
    targets.set(to, from)
  }
  return { files, skipped }
}

async function stampOf(files: Copy[]) {
  const hash = createHash('sha256')
  for (const [from, to] of files.toSorted(([, a], [, b]) => a.localeCompare(b))) {
    const { size, mtimeMs } = await stat(from)
    hash.update(`${to}\0${size}\0${mtimeMs}\n`)
  }
  return hash.digest('hex').slice(0, 16)
}

export async function sourceState(source: string, stamp: string) {
  if (!(await lstat(source).catch(ignoring(isMissing)))) return 'missing'
  const { files } = await sourceFiles(source)
  return (await stampOf(files)) === stamp ? 'same' : 'changed'
}

async function copyOnce(
  root: string,
  source: string,
  slug: string,
  fields: Fields,
  packs: Packs,
  mayReplace: MayReplace,
) {
  const { files, skipped } = await sourceFiles(source)
  const pages = files.map(([, to]) => to).filter((to) => isPage(to) && !to.includes(sep))
  if (!pages.length)
    throw new Error(
      `${source} has no HTML or Markdown page at its top level; publish the folder that holds the page.`,
    )
  const stamp = await stampOf(files)
  const brands = new Set<string>()
  await mkdir(root, { recursive: true })
  const staging = join(root, `.staging-${slug}-${randomUUID()}`)
  try {
    for (const [from, to] of files) {
      await mkdir(join(staging, to, '..'), { recursive: true })
      if (isMarkdown(from)) {
        const markdown = await readFile(from, 'utf8')
        const wanted = brandIn(markdown)
        const brand =
          wanted === undefined
            ? undefined
            : await loadBrand(wanted, packs).catch((error: Error) => {
                throw new Error(
                  `Not published, because of the brand: line in ${from}. ${error.message}`,
                  { cause: error },
                )
              })
        if (brand) brands.add(`${brand.slug}, from ${brand.folder}`)
        const name = pages.length === 1 ? fields.title : `${basename(from)} · ${fields.title}`
        await writeFile(join(staging, to), renderMarkdown(markdown, name, brand))
      } else await copyFile(from, join(staging, to))
    }
    const target = join(root, slug)
    const before = await readMeta(target)
    const now = Date.now()
    const {
      conversation,
      machine,
      source: from,
      cwd,
      root: home,
      stamp: copied,
      ...shared
    } = fields
    const own = {
      conversation,
      machine,
      source: from,
      cwd,
      root: home,
      stamp: from === source ? stamp : copied,
    }
    const meta: Meta = {
      ...shared,
      ...(fields.scope !== 'project' && fields.scope !== 'global' && own),
      pages: pages.toSorted(),
      published: fields.published ?? (before?.movedTo ? now : (before?.published ?? now)),
      updated: now,
    }
    await writeFile(join(staging, '.artifact.json'), JSON.stringify(meta))
    if (fields.scope === 'global') await writeFile(join(staging, LOCAL_RECORD), JSON.stringify(own))
    if (!before && (await lstat(target).catch(ignoring(isMissing))))
      throw new Error(
        `${target} exists and was not published; choose another slug, or move that folder out of the pages root.`,
      )
    await swapIn(root, slug, staging, ifRecord(mayReplace))
    return { pages: meta.pages, skipped, brands: [...brands] }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

export const newestFirst = (a: Meta, b: Meta) =>
  (b.updated ?? 0) - (a.updated ?? 0) || a.title.localeCompare(b.title)

export async function folders(root: string) {
  const entries = await readdir(root, { withFileTypes: true }).catch(ignoring(isMissing))
  const list: (Meta & { slug: string })[] = []
  for (const entry of entries ?? []) {
    if (!entry.isDirectory() || !SLUG.test(entry.name)) continue
    const meta = await readMeta(join(root, entry.name))
    if (meta && !meta.movedTo)
      list.push({
        ...meta,
        slug: entry.name,
        ...(meta.ref !== undefined && !validRef(meta.ref) && { ref: undefined, broken: true }),
      })
  }
  return list.toSorted(newestFirst)
}

const validRef = (ref: unknown): ref is Ref => {
  const value = ref as Partial<Record<string, unknown>> | null
  if (
    !value ||
    typeof value !== 'object' ||
    typeof value.slug !== 'string' ||
    !SLUG.test(value.slug)
  )
    return false
  if (value.scope === 'global') return true
  if (value.scope === 'project') return typeof value.repo === 'string' && value.repo.length > 0
  return (
    value.scope === 'local' && typeof value.machineId === 'string' && value.machineId.length > 0
  )
}

export const published = async (root: string) =>
  (await folders(root)).filter((meta) => !meta.ref && !meta.broken)

export async function occupied(root: string, slug: string) {
  const meta = await readMeta(join(root, slug))
  if (meta) return meta.pages.length > 0
  return (await lstat(join(root, slug)).catch(ignoring(isMissing))) !== undefined
}

export function writeRef(
  root: string,
  into: Scope,
  slug: string,
  title: string,
  ref: Ref,
  mayReplace: MayReplace,
) {
  const committed: Ref =
    ref.scope === 'local' ? { scope: 'local', machineId: ref.machineId, slug: ref.slug } : ref
  const meta = { title, pages: [], updated: Date.now(), ref: into === 'project' ? committed : ref }
  return writeStub(root, slug, meta, mayReplace)
}

export async function writeStub(root: string, slug: string, meta: Meta, mayReplace: MayReplace) {
  const stub = join(root, `.staging-${slug}-${randomUUID()}`)
  try {
    await mkdir(stub, { recursive: true })
    await writeFile(join(stub, '.artifact.json'), JSON.stringify(meta))
    await swapIn(root, slug, stub, ifRecord(mayReplace))
  } finally {
    await rm(stub, { recursive: true, force: true })
  }
}
