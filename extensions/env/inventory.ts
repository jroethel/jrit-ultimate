import type { EnvGroup, EnvRow } from './refs.ts'

export type Check = (value: string) => boolean

type Known = {
  name: string
  expects?: string
  does: string
  who: string
  default: string
  group: EnvGroup
}

const positiveNumber: Check = (value) => /^\d+(\.\d+)?$/.test(value) && Number(value) > 0
const workers: Check = (value) => /^[1-9]\d*%?$/.test(value)
const zeroOrOne: Check = (value) => value === '0' || value === '1'
const absolutePath: Check = (value) => value.startsWith('/')
const urlWith =
  (...protocols: string[]): Check =>
  (value) =>
    URL.canParse(value) && protocols.includes(new URL(value).protocol)

export const checks: Record<string, Check> = {
  ULTIMATE_BASH_TIMEOUT: positiveNumber,
  ULTIMATE_CHROMIUM: absolutePath,
  ULTIMATE_CHROMIUM_SANDBOX: zeroOrOne,
  ULTIMATE_CLOUD_URL: urlWith('https:', 'http:', 'wss:', 'ws:'),
  ULTIMATE_OPENAI_TEST_URL: urlWith('https:', 'http:'),
  ULTIMATE_PARALLEL_TEST_URL: urlWith('https:', 'http:'),
  VITEST_MAX_WORKERS: workers,
}

export const SECRET_NAMES = ['ULTIMATE_CLOUD_TOKEN', 'ULTIMATE_CLOUD_SNAPSHOT_KEY']

export const GROUP_ORDER: EnvGroup[] = ['yours', 'starts', 'secret', 'harness']

const CUSTOM: Omit<Known, 'name'> = {
  does: 'Set in your env settings. The bash tool, test runs, lander checks and previews inherit it.',
  who: 'everything Ultimate runs',
  default: 'not set',
  group: 'yours',
}

export const known: Known[] = [
  {
    name: 'ULTIMATE_BASH_TIMEOUT',
    expects: 'a positive number of seconds, such as 600',
    does: 'The bash tool’s default timeout, in seconds, when a call passes none.',
    who: 'the bash tool, each call',
    default: '600',
    group: 'yours',
  },
  {
    name: 'ULTIMATE_CHROMIUM',
    expects: 'an absolute path starting with /, such as /usr/bin/chromium',
    does: 'The browser tool’s Chromium executable, tried before the built-in lookup.',
    who: 'the browser tool, each launch',
    default: 'the first Chromium found: system Chrome, then Playwright’s',
    group: 'yours',
  },
  {
    name: 'ULTIMATE_CHROMIUM_SANDBOX',
    expects: '0 (sandbox off) or 1 (sandbox on)',
    does: 'Set to 0 to run Chromium without its sandbox, for kernels that block it.',
    who: 'the browser tool, each launch',
    default: 'sandbox on',
    group: 'yours',
  },
  {
    name: 'ULTIMATE_CLOUD_URL',
    expects: 'a URL starting with https://, http://, wss:// or ws://',
    does: 'Your cloud backup server. Overrides the Cloud section’s URL.',
    who: 'the cloud backup, each run',
    default: 'the Cloud section’s URL, else no backups',
    group: 'yours',
  },
  {
    name: 'ULTIMATE_CLOUD_MACHINE',
    does: 'The machine name your cloud backups are stored under. Overrides the Cloud section’s.',
    who: 'the cloud backup, each run',
    default: 'this machine’s hostname',
    group: 'yours',
  },
  {
    name: 'ULTIMATE_OPENAI_TEST_URL',
    expects: 'a URL starting with https:// or http://',
    does: 'Points watch_video at another OpenAI-compatible endpoint. A test override.',
    who: 'watch_video, each call',
    default: 'the OpenAI API',
    group: 'yours',
  },
  {
    name: 'ULTIMATE_PARALLEL_TEST_URL',
    expects: 'a URL starting with https:// or http://',
    does: 'Points the web search and page tools at another server. A test override.',
    who: 'the web tools, each search',
    default: 'the Parallel API',
    group: 'yours',
  },
  {
    name: 'VITEST_MAX_WORKERS',
    expects: 'a whole number of workers such as 4, or a percentage such as 50%',
    does: 'Caps the workers Vitest runs tests with; the two test configs name 8. A lower number keeps a machine with few performance cores responsive.',
    who: 'test runs, each suite',
    default: '8, from the test configs',
    group: 'yours',
  },
  {
    name: 'ULTIMATE_CLONE',
    does: 'Where the ultimate installer puts the Ultimate clone, on a first install.',
    who: 'the ultimate installer',
    default: '~/.ultimate/clone',
    group: 'starts',
  },
  {
    name: 'ULTIMATE_HOME',
    does: 'Where this project’s state lives: its database, screenshots, recordings and trace.',
    who: 'the supervisor and the server, at start',
    default: 'under ~/.ultimate/projects/',
    group: 'starts',
  },
  {
    name: 'ULTIMATE_NO_OPEN',
    does: 'Set to 1 to start Ultimate without opening a browser window.',
    who: 'the supervisor, at start',
    default: 'a window opens',
    group: 'starts',
  },
  {
    name: 'ULTIMATE_PORT',
    does: 'The port the web UI is served on. A --port flag and the project’s port setting win over it.',
    who: 'the supervisor, at start',
    default: 'the first free port from 4747',
    group: 'starts',
  },
  {
    name: 'ULTIMATE_REPO',
    does: 'Which repository the ultimate installer clones, on a first install.',
    who: 'the ultimate installer',
    default: 'the Ultimate repository',
    group: 'starts',
  },
  {
    name: 'ULTIMATE_USER_HOME',
    does: 'Whose ~/.ultimate and ~/.pi this host runs with: settings, secrets and logins.',
    who: 'the server, at start',
    default: 'your home directory',
    group: 'starts',
  },
  {
    name: 'ULTIMATE_CLOUD_TOKEN',
    does: 'The bearer token for your cloud backup server.',
    who: 'the cloud backup, each run',
    default: 'not set; add it in the Secrets panel',
    group: 'secret',
  },
  {
    name: 'ULTIMATE_CLOUD_SNAPSHOT_KEY',
    does: 'The key your cloud snapshots are encrypted with.',
    who: 'the cloud backup, each run',
    default: 'not set; add it in the Secrets panel',
    group: 'secret',
  },
  {
    name: 'ULTIMATE_COMMIT_LOG',
    does: 'Where the bash tool’s git hooks log commits, one call at a time.',
    who: 'the bash tool, each call',
    default: 'not set',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_COMMIT_WORKTREE',
    does: 'The worktree the bash tool’s git hooks fire in, one call at a time.',
    who: 'the bash tool, each call',
    default: 'not set',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_GENERATION',
    does: 'Which core generation this process is, for restart bookkeeping.',
    who: 'the server and restarts, at start',
    default: '1',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_INSTANCE_OWNER',
    does: 'The process id that owns this preview; it stops with it, and it means nothing may touch the shared clone.',
    who: 'the server, updates and landings',
    default: 'not a preview',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_LANDER_BASE',
    does: 'The commit landing checks test against; the lander sets it per run.',
    who: 'landing checks and test:affected',
    default: 'the merge-base with the target branch',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_MODEL',
    does: 'The one model every agent in a preview runs on, from the preview settings.',
    who: 'agent start, in previews',
    default: 'the preview family’s model',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_PREVIEW_BRANCH',
    does: 'The branch this preview runs.',
    who: 'git operations and landings, in previews',
    default: 'not a preview',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_PREVIEW_PARENT_ORIGINS',
    does: 'The origins allowed to open this preview’s pages.',
    who: 'the web server, in previews',
    default: 'not a preview',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_PROJECT',
    does: 'The project this server runs for.',
    who: 'the server, at start',
    default: 'the folder it was started in',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_PUBLIC_URL',
    does: 'The URL the supervisor serves this core under.',
    who: 'the server, at start',
    default: 'not supervised',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_PREVIOUS_BUILD',
    does: 'The build a core swap came from.',
    who: 'the server, at start',
    default: 'not a core swap',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_RUN_GROUP',
    does: 'Marks a background process group so escaped children can be found and killed on Linux.',
    who: 'background commands',
    default: 'not set',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_SOURCE',
    does: 'The checkout a worktree was set up from, given to its setup commands.',
    who: 'worktree setup commands',
    default: 'not set',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_SUPERVISED',
    does: 'Marks a core started by its supervisor, so it hands its lifecycle over.',
    who: 'the server, at start',
    default: 'not supervised',
    group: 'harness',
  },
  {
    name: 'ULTIMATE_WHOLE_SUITE',
    does: 'Marks a whole-suite test run, for the suite lock that keeps runs from overlapping.',
    who: 'test runs',
    default: 'not set',
    group: 'harness',
  },
]

export const customRow = (name: string): EnvRow => ({
  name,
  ...CUSTOM,
  value: null,
  saved: null,
  from: null,
  set: false,
})
