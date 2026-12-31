import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const FOLDER = '.ultimate/artifacts/upstream-changelog'
export const ENTRIES = `${FOLDER}/entries.txt`
export const PLACES =
  'agent inbox open done artifacts canvas system settings changelog commands projects sidebar prompt panel status'.split(
    ' ',
  )
const VALUES = {
  by: ['upstream', 'fork'],
  about: ['screen', 'agents', 'settings', 'skills', 'fixes', 'kept'],
  impact: ['small', 'medium', 'major'],
}
const FIELDS = 'date by about at name text image alt try checked commit impact'.split(' ')
const TEXT_CHARS = 400

export type Entry = {
  date: string
  by: string
  about: string
  at?: string[]
  name?: string
  text: string
  image?: string
  alt?: string
  try?: boolean
  checked?: boolean
  commit?: string
  impact?: string
}

export function problemsOf(entry: Entry) {
  const problems = Object.keys(entry)
    .filter((field) => !FIELDS.includes(field))
    .map((field) => `unknown field "${field}"; the fields are ${FIELDS.join(', ')}`)
  for (const [field, allowed] of Object.entries(VALUES)) {
    const value = entry[field as keyof typeof VALUES]
    if (value === undefined && field === 'impact') continue
    if (!allowed.includes(String(value))) problems.push(`${field} must be ${allowed.join(', ')}`)
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) problems.push('date must be YYYY-MM-DD')
  if (typeof entry.text !== 'string' || !entry.text.trim()) problems.push('text is missing')
  else if (entry.text.length > TEXT_CHARS)
    problems.push(`text has ${entry.text.length} characters; keep it to ${TEXT_CHARS}`)
  if (entry.at && !(Array.isArray(entry.at) && entry.at.every((place) => PLACES.includes(place))))
    problems.push(`at must list places: ${PLACES.join(', ')}`)
  if (entry.about === 'screen' && !entry.at?.length)
    problems.push(`a change on screen needs at, its places: ${PLACES.join(', ')}`)
  if (entry.about === 'screen' && typeof entry.checked !== 'boolean')
    problems.push('a change on screen needs checked: true when it was seen working, else false')
  return problems
}

export function parseEntries(text: string, source = ENTRIES) {
  return text.split('\n').flatMap((line, index): Entry[] => {
    if (!line.trim()) return []
    try {
      return [JSON.parse(line) as Entry]
    } catch (error) {
      throw new Error(
        `${source} line ${index + 1} is not one JSON object: ${(error as Error).message}. Fix that line.`,
        { cause: error },
      )
    }
  })
}

export const readEntries = async (root: string) =>
  parseEntries(await readFile(join(root, ENTRIES), 'utf8'))

export const namesLanding = (entries: Entry[], sha: string) =>
  entries.some(({ commit }) => commit && sha.startsWith(commit))

export const idOf = (entry: Entry) =>
  createHash('sha256')
    .update(`${entry.date} ${entry.by} ${entry.name ?? entry.text}`)
    .digest('hex')
    .slice(0, 12)
