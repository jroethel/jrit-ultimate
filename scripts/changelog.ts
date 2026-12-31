import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { typesafeProvider } from '@earendil-works/pi-ai/providers/typesafe'
import {
  ENTRIES,
  idOf,
  namesLanding,
  parseEntries,
  problemsOf,
  readEntries,
} from '../extensions/changelog/entries.ts'
import type { Entry } from '../extensions/changelog/entries.ts'
import { ignoring, isMissing } from '../lib/errors.shared.ts'
import { readJson } from '../lib/json-file.ts'
import { readSecret } from '../lib/secrets.ts'

const root = resolve(import.meta.dirname, '..')
const usage = `Usage: node scripts/changelog.ts <command>
  add [--approved] < entry.json   check one entry and append it to ${ENTRIES}
  check                           check every entry, without a model
  missing                         list landings on main without an entry
A commit that needs no entry carries the trailer "Changelog: none".`

const PRIVATE: [RegExp, string][] = [
  [/\/(?:Users|home)\/|~\//, 'a home path'],
  [/#\d+|\b(?:card|conversation|message) \d+/i, 'a conversation or card number'],
  [/[\w.+-]+@[\w-]+\.\w+/, 'an email address'],
  [/\b\d{1,3}(?:\.\d{1,3}){3}\b|\.ts\.net\b/, 'a machine address'],
]

const escaped = (word: string) => word.replace(/[^\w\s]/g, '\\$&')

async function privateNames() {
  const listed = await readFile(join(homedir(), '.ultimate/machine-names'), 'utf8').catch(
    ignoring(isMissing),
  )
  const machines = (listed ?? '').split('\n').map((line) => line.trim())
  const folder = join(homedir(), '.ultimate/projects')
  const known = await Promise.all(
    (await readdir(folder)).map((name) =>
      readJson<{ name?: string; root?: string }>(join(folder, name, 'project.json'), {}),
    ),
  )
  const names = known.flatMap(({ name, root: at }) => [name ?? '', at ? basename(at) : ''])
  return [...new Set([...machines, ...names])].filter(
    (name) => name && !name.startsWith('#') && !/^(?:jrit-)?ultimate$/i.test(name),
  )
}

function foundIn(entry: Entry, names: string[]) {
  const words = [entry.name, entry.text, entry.alt].filter(Boolean).join(' ')
  const found = PRIVATE.filter(([pattern]) => pattern.test(words)).map(([, what]) => what)
  const named = names.filter((name) =>
    new RegExp(`(?<![\\w-])${escaped(name)}(?![\\w-])`, 'i').test(words),
  )
  return [...found, ...named.map((name) => `the private name "${name}"`)]
}

async function soundsPrivate(entry: Entry) {
  const provider = typesafeProvider()
  const model = provider.getAllModels?.().find((each) => each.type === 'classifier')
  const apiKey = await readSecret(homedir(), 'TYPESAFE_API_KEY')
  if (!model || !provider.classify || !apiKey)
    return 'the model that looks for private names needs TYPESAFE_API_KEY (⌘K → Secrets)'
  const result = await provider.classify(
    model,
    {
      state: {
        entry: [entry.name, entry.text].filter(Boolean).join(': '),
        about:
          'One entry for the public changelog of Ultimate, a coding agent app. Its features, public tools, model names and companies are fine to name.',
      },
      questions: {
        private: {
          type: 'bool',
          instructions:
            'Does the entry name or point to something private to the user: a project of theirs other than Ultimate, a machine or host name, a person, or a conversation or card number?',
          criteria: {
            true: 'It names or points to at least one such private thing',
            false: 'It names only Ultimate, its features, public tools or general things',
          },
        },
      },
    },
    { apiKey },
  )
  const answer = result.answers.private
  if (result.stopReason !== 'stop' || answer?.type !== 'bool')
    return `the model that looks for private names failed: ${result.errorMessage ?? result.stopReason}`
  return answer.probability >= 0.5
    ? `it seems to name something private (${Math.round(answer.probability * 100)}%)`
    : undefined
}

async function add(approved: boolean) {
  const [given, ...more] = parseEntries(readFileSync(0, 'utf8'), 'The entry on stdin,')
  if (!given || more.length)
    throw new Error('Pass exactly one entry, as one line of JSON, on stdin')
  const entry: Entry = { ...given }
  entry.date ??= new Date().toLocaleDateString('en-CA')
  const problems = problemsOf(entry)
  if (!entry.impact) problems.push('impact is missing: small, medium or major')
  if ((await readEntries(root)).some((each) => idOf(each) === idOf(entry)))
    problems.push('an entry with this date and name exists; edit its line instead')
  if (problems.length) throw new Error(`Not added:\n- ${problems.join('\n- ')}`)
  const found = foundIn(entry, await privateNames())
  const doubt = found.length ? `it contains ${found.join(' and ')}` : await soundsPrivate(entry)
  if (doubt && !approved)
    throw new Error(
      `Not added, because the page is public and ${doubt}. Reword the entry. If it names nothing private, send @ultimate the text; once @ultimate agrees, run this again with --approved.`,
    )
  appendFileSync(join(root, ENTRIES), `${JSON.stringify(entry)}\n`)
  console.log(`Added to ${ENTRIES}; commit it with the change.`)
}

async function check() {
  const problems = (await readEntries(root)).flatMap((entry) =>
    problemsOf(entry).map((problem) => `${entry.date} ${entry.name ?? entry.text}: ${problem}`),
  )
  if (problems.length) throw new Error(`${ENTRIES}:\n- ${problems.join('\n- ')}`)
  console.log('changelog: every entry is valid')
}

async function missing() {
  const entries = await readEntries(root)
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
  const first = git(
    'log',
    '--first-parent',
    '--diff-filter=A',
    '--format=%H',
    'main',
    '--',
    ENTRIES,
  )
  if (!first) throw new Error(`${ENTRIES} is not on main yet`)
  const landings = git('log', '--first-parent', '--format=%H', `${first.split('\n').at(-1)}..main`)
  const without = landings.split('\n').filter((sha) => {
    if (!sha || namesLanding(entries, sha)) return false
    if (git('diff', '--name-only', `${sha}^`, sha, '--', ENTRIES)) return false
    return !/^Changelog: none$/m.test(git('log', '--format=%B', `${sha}^..${sha}`))
  })
  console.log(
    without.map((sha) => git('log', '-1', '--format=%h %as %s', sha)).join('\n') ||
      'Every landing has an entry.',
  )
}

const [command, flag] = process.argv.slice(2)
try {
  if (command === 'add') await add(flag === '--approved')
  else if (command === 'check') await check()
  else if (command === 'missing') await missing()
  else throw new Error(usage)
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
