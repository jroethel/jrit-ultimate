import type { ArtifactPage } from '../artifacts/refs.ts'
import type { Reach } from './refs.ts'

const START = '> Published page: '
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

export type Reference = {
  title: string
  path: string
  machine: string
  updated?: number
  link?: string
  project?: string
  from?: string
  keepOut: boolean
}

const audience: Record<Reach, string> = {
  public: 'is public',
  internal: 'is open to a whole organisation',
  unknown: 'may be public (GitHub did not say)',
  private: 'is private',
  none: 'is not on GitHub',
}

export function referenceText(
  page: ArtifactPage,
  to: { machine: string; sameMachine: boolean; reach: Reach; warn: boolean; from?: string },
) {
  const link = page.tailnet ?? (to.sameMachine ? page.desktop : undefined)
  if (!link && !to.sameMachine)
    throw new Error(
      `${page.title} has no tailnet link, so an agent on another machine cannot open it. Turn on Tailscale in Settings, or send it to an agent on this machine.`,
    )
  const fields: [string, string | undefined][] = [
    ['Sent from', to.from],
    ['Address', `${page.path} on ${to.machine}`],
    ['Link', link],
    ['Files', to.sameMachine ? page.folder : undefined],
    ['Pages', page.pages.length > 1 ? page.pages.join(', ') : undefined],
    ['Project', page.project],
    ['Updated', page.updated === undefined ? undefined : new Date(page.updated).toISOString()],
    [
      'Read it first',
      `${to.sameMachine ? 'open its files' : 'fetch the link, for example with curl'}; it is always the current version, which can be newer than this message. If it is gone, say so instead of guessing.`,
    ],
    [
      'Keep it out of this repository',
      to.warn
        ? `the page comes from another project and this repository ${audience[to.reach]}. Do not copy its content into files, commits, issues or pull requests here.`
        : undefined,
    ],
  ]
  return [
    `${START}${oneLine(page.title)}`,
    ...fields.flatMap(([name, value]) => (value ? [`> ${name}: ${oneLine(value)}`] : [])),
  ].join('\n')
}

export function takeReference(text: string): { words: string; reference: Reference } | undefined {
  const at = text.startsWith(START) ? 0 : text.lastIndexOf(`\n\n${START}`)
  if (at < 0) return undefined
  const [head, ...rest] = text.slice(at).trim().split('\n')
  if (rest.some((line) => !line.startsWith('> '))) return undefined
  const fields = new Map(
    rest.map((line) => {
      const colon = line.indexOf(': ')
      return [line.slice(2, colon), line.slice(colon + 2)]
    }),
  )
  const address = /^(\/\S+) on (.+)$/.exec(fields.get('Address') ?? '')
  if (!address) return undefined
  const updated = Date.parse(fields.get('Updated') ?? '')
  const link = fields.get('Link')
  return {
    words: text.slice(0, at).trim(),
    reference: {
      title: head.slice(START.length),
      path: address[1],
      machine: address[2],
      keepOut: fields.has('Keep it out of this repository'),
      ...(Number.isNaN(updated) ? {} : { updated }),
      ...(link && /^https?:\/\//.test(link) ? { link } : {}),
      ...(fields.has('Sent from') ? { from: fields.get('Sent from') } : {}),
      ...(fields.has('Project') ? { project: fields.get('Project') } : {}),
    },
  }
}
