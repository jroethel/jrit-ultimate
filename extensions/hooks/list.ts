import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import { readJson } from '../../lib/json-file.ts'
import type { Described, Undescribed } from './refs.ts'

const ACTS_ON_AGENTS =
  /(?<!\w)hook\((Generation|Tool|Compaction)Task|host\.react\(|\.(submit|admit|submitAfter)\(|^\s*wraps:|\.(completeSimple|streamSimple)\(|(?<!function )\bonCommit\(|(?<![\w.])(every|deadline)\((?!.*=>\s*typeof)|\bensure\(tx[,)]|(?<![\w.])section\(/
const GROUPS: readonly unknown[] = ['notes', 'failures', 'reports', 'alone', 'prompt', 'safety']

export const placesIn = (source: string) =>
  source
    .split('\n')
    .filter((line) => ACTS_ON_AGENTS.test(line) && !/^\s*(import|\*|\/\/)/.test(line)).length

const isServerCode = (file: string) =>
  file.endsWith('.ts') &&
  !file.endsWith('.web.ts') &&
  !file.split('/').some((part) => part === 'test' || part === 'node_modules')

async function placesOf(folder: string) {
  const files = (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
    .filter(isServerCode)
  const counted = await Promise.all(
    files.map(
      async (file) => [file, placesIn(await readFile(join(folder, file), 'utf8'))] as const,
    ),
  )
  return counted.filter(([, places]) => places > 0)
}

function checked(value: unknown, path: string) {
  const text = (field: unknown) => typeof field === 'string' && !!field.trim()
  if (!Array.isArray(value)) throw new Error(`${path} must be a list of hooks`)
  for (const item of value as Partial<Described>[])
    if (
      ![item?.name, item?.does, item?.when, item?.who].every(text) ||
      !GROUPS.includes(item.group) ||
      !item.code ||
      typeof item.code !== 'object'
    )
      throw new Error(
        `${path}: ${JSON.stringify(item?.name)} needs name, does, when, who, code and a group of ${GROUPS.join(', ')}`,
      )
  return value as Described[]
}

export async function hookList(host: Pick<ExtensionHost, 'extensions' | 'ultimateRoot'>) {
  const unreadable: string[] = []
  const read = async <T>(path: string, check: (value: unknown) => T, none: T) => {
    try {
      const value = await readJson<unknown>(path, undefined)
      return value === undefined ? none : check(value)
    } catch (error) {
      unreadable.push(`${path}: ${String(error)}`)
      return none
    }
  }
  const upstreamPath = join(import.meta.dirname, 'upstream.json')
  const upstream = await read(
    upstreamPath,
    (value) =>
      new Map(
        Object.entries(value as Record<string, unknown>).map(([name, items]) => [
          name,
          checked(items, `${upstreamPath} ${name}`),
        ]),
      ),
    new Map<string, Described[]>(),
  )
  const folders = [
    ...host.extensions().map(({ name, path, enabled }) => ({ name, path, on: enabled })),
    ...['server', 'lib'].map((name) => ({ name, path: join(host.ultimateRoot, name), on: true })),
  ]
  const listed: (Described & { extension: string; on: boolean })[] = []
  const undescribed: Undescribed[] = []
  for (const { name, path, on } of folders) {
    const own = join(path, 'hooks.json')
    const items = await read(own, (value) => checked(value, own), upstream.get(name) ?? [])
    listed.push(...items.map((item) => ({ ...item, extension: name, on })))
    for (const [file, places] of (await placesOf(path).catch(ignoring(isMissing))) ?? []) {
      const known = items.reduce((sum, item) => sum + (item.code[file] ?? 0), 0)
      if (places > known) undescribed.push({ extension: name, file, places: places - known })
    }
  }
  return { listed, undescribed, unreadable }
}
