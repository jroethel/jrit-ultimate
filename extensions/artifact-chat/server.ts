import { basename } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { defineDoc, defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { readGithubRepo } from '../../lib/project-identity.ts'
import type { GithubRepo } from '../../lib/project-identity.ts'
import { locate, postAction, selfAddress, submitAsPerson } from '../../lib/remote.ts'
import type { Target } from '../../lib/remote.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { UserInputEvent } from '../../shared/events.ts'
import type { ArtifactPage } from '../artifacts/api.ts'
import { RecipientsAction, ReferenceAction, SendAction, SentDoc, StartedAction } from './refs.ts'
import type { Place, Reach, Recipient, Sent } from './refs.ts'
import { referenceText } from './reference.shared.ts'

const MESSAGE_CHARS = 20_000
const EXCERPT_CHARS = 200
const SENT_LIMIT = 500

const SentPages = defineDoc<{ sent: Sent[] }>({
  kind: SentDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ sent: [] }),
})
export const docs = [SentPages]

type Row = {
  id: ConversationId
  title?: string
  label?: string
  busy?: boolean
  owner?: unknown
  parent?: unknown
  concluded?: boolean
}

const optional = (value: unknown, name: string) => {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must be a name`)
  return value
}

const placeOf = ({ project, machine }: Record<string, unknown>): Place => ({
  project: optional(project, 'project'),
  machine: optional(machine, 'machine'),
})

const located = (host: ExtensionHost, { project, machine }: Place): Promise<Target> =>
  project === undefined ? Promise.resolve({ current: true }) : locate(host, project, machine)

const ask = (
  host: ExtensionHost,
  target: Target,
  extension: string,
  action: string,
  args: JsonValue,
  signal: AbortSignal,
) =>
  'current' in target
    ? host.invoke(extension, action, args, signal)
    : postAction(target, extension, action, args, signal, { source: 'agent' })

const conversationsIn = (
  host: ExtensionHost,
  target: Target,
  options: { id?: number },
  signal: AbortSignal,
) =>
  ask(
    host,
    target,
    'codemode',
    'read',
    { op: 'conversations', args: [options] },
    signal,
  ) as Promise<Row[]>

async function pageAt(host: ExtensionHost, path: unknown, signal: AbortSignal) {
  const { pages } = (await host.invoke('artifacts', 'list', null, signal)) as {
    pages: ArtifactPage[]
  }
  const page = pages.find(
    (found) => found.path === path || Object.values(found.addresses).includes(String(path)),
  )
  if (!page)
    throw new Error(
      `No published page at ${String(path)}: it was deleted, expired or moved. Reload the Artifacts tab.`,
    )
  if (page.unavailable) throw new Error(`${page.title} is not on this machine. ${page.unavailable}`)
  return page
}

async function reachOf(host: ExtensionHost, target: Target, signal: AbortSignal) {
  const told = (await ask(host, target, 'workspaces', 'repo', null, signal).catch(
    (error: unknown) => {
      host.notice(`Artifact chat could not ask which repository a project has: ${String(error)}`)
      return { failed: true as const }
    },
  )) as GithubRepo | null | { failed: true }
  if (told === null) return { reach: 'none' as Reach }
  if ('failed' in told) return { reach: 'unknown' as Reach }
  const visibility = told.visibility ?? (await readGithubRepo(told.key)).visibility
  return { reach: (visibility ?? 'unknown') as Reach, repo: told.key }
}

async function exposure(
  host: ExtensionHost,
  target: Target,
  page: ArtifactPage,
  signal: AbortSignal,
) {
  const { reach, repo } = await reachOf(host, target, signal)
  const name = 'current' in target ? basename(host.projectRoot) : target.name
  const ownPage =
    page.repo && repo
      ? page.repo === repo
      : !!page.project && page.project.toLowerCase() === name?.toLowerCase()
  return { reach, warn: !ownPage && !['private', 'none'].includes(reach) }
}

async function reference(
  host: ExtensionHost,
  target: Target,
  page: ArtifactPage,
  signal: AbortSignal,
) {
  const self = await selfAddress(host)
  return referenceText(page, {
    ...(await exposure(host, target, page, signal)),
    ...('current' in target ? {} : { from: `${self.project} on ${self.machine}` }),
    machine: self.machine,
    sameMachine: 'current' in target || target.machine === undefined,
  })
}

const isBranch = (row: Row) => !!row.parent && row.label !== 'thread' && row.label !== 'lander'

const record = (host: ExtensionHost, sent: Sent) =>
  host.harness().commit(async (tx) => {
    const doc = await tx.doc(SentPages, ROOT_CONVERSATION_ID)
    doc.sent.push({ ...sent, text: sent.text.slice(0, EXCERPT_CHARS) })
    if (doc.sent.length > SENT_LIMIT) doc.sent.splice(0, doc.sent.length - SENT_LIMIT)
    return null
  }, context)

async function submitHere(
  { host, writer, device }: Pick<ActionContext, 'host' | 'writer' | 'device'>,
  id: ConversationId,
  content: string,
) {
  const conversation = await host.harness().conversation(id, context)
  if (!conversation) throw new Error(`No conversation #${id}`)
  const submission = await conversation.submit(
    {
      type: 'input',
      content,
      whenBusy: 'followUp',
      entry: { kind: 'pi.user', data: { ...writer } },
    },
    context,
  )
  return async () => {
    const status = await submission.status(context)
    await host.harness().commit(
      (tx) =>
        host.emit(tx, UserInputEvent, {
          conversation: id,
          kind: status.status === 'queued' ? 'follow-up' : 'prompt',
          ...(status.entry === undefined ? { submission: submission.id } : { entry: status.entry }),
          length: content.length,
          ...device,
        }),
      context,
    )
  }
}

async function submitThere(target: Exclude<Target, { current: true }>, id: number, text: string) {
  await submitAsPerson(target, id, text).catch((error: Error) => {
    if (!error.cause) throw error
    throw new Error(
      `The message may have arrived: look at #${id} there before you send it again. ${error.message}`,
      { cause: error },
    )
  })
  return async () => {}
}

const idOf = (value: unknown, name: string) => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    throw new Error(`${name} must be a conversation id`)
  return parseConversationId(value)
}

export const actions = {
  recipients: implementAction(RecipientsAction, async (args, { host, signal }) => {
    const input = (args ?? {}) as Record<string, unknown>
    const target = await located(host, placeOf(input))
    const page = await pageAt(host, input.path, signal)
    const [rows, exposed] = await Promise.all([
      conversationsIn(host, target, {}, signal),
      exposure(host, target, page, signal),
    ])
    const recipients = rows
      .filter((row) => !row.concluded && !row.owner && (row.label === 'agent' || isBranch(row)))
      .map((row): Recipient => ({
        id: row.id,
        title: row.title ?? `#${row.id}`,
        kind: row.label === 'agent' ? 'agent' : 'branch',
        busy: !!row.busy,
      }))
    const rank = (row: Recipient) => (row.title === '@ultimate' ? 0 : row.kind === 'agent' ? 1 : 2)
    return {
      recipients: recipients.toSorted((a, b) => rank(a) - rank(b) || b.id - a.id),
      ...exposed,
    }
  }),
  reference: implementAction(ReferenceAction, async (args, { host, signal }) => {
    const page = await pageAt(host, (args as { path?: unknown } | null)?.path, signal)
    return { title: page.title, text: await reference(host, { current: true }, page, signal) }
  }),
  send: implementAction(SendAction, async (args, { host, by, device, writer, signal }) => {
    if (by.source !== 'person')
      throw new Error(
        'Only the user sends a page this way, as their own message; use the message tool and name the page in it.',
      )
    const input = (args ?? {}) as Record<string, unknown>
    const id = idOf(input.conversation, 'conversation')
    const { text } = input
    if (typeof text !== 'string' || !text.trim() || text.length > MESSAGE_CHARS)
      throw new Error(`Write a message of at most ${MESSAGE_CHARS} characters to go with the page`)
    const place = placeOf(input)
    const target = await located(host, place)
    const page = await pageAt(host, input.path, signal)
    const [row] = await conversationsIn(host, target, { id }, signal)
    if (!row || row.concluded)
      throw new Error(`#${id} has ended; pick another agent. Nothing was sent.`)
    const content = `${text.trim()}\n\n${await reference(host, target, page, signal)}`
    const afterwards =
      'current' in target
        ? await submitHere({ host, writer, device }, id, content)
        : await submitThere(target, id, content)
    const sent: Sent = {
      path: page.path,
      kind: 'message',
      conversation: id,
      to: row.title ?? `#${id}`,
      text: text.trim(),
      at: Date.now(),
      ...('current' in target
        ? {}
        : { project: target.name, ...(target.machine && { machine: target.machine }) }),
    }
    return Promise.all([afterwards(), record(host, sent)]).then(
      () => ({}),
      (error: unknown) => ({ unlisted: String(error) }),
    )
  }),
  started: implementAction(StartedAction, async (args, { host, signal }) => {
    const input = (args ?? {}) as Record<string, unknown>
    const id = idOf(input.thread, 'thread')
    const page = await pageAt(host, input.path, signal)
    if (typeof input.text !== 'string') throw new Error('started takes the text it opened with')
    const metadata = await host.harness().snapshot(host.metadata, id, context)
    if (metadata?.label !== 'thread') throw new Error(`#${id} is not a thread`)
    return record(host, {
      path: page.path,
      kind: 'side-chat',
      conversation: id,
      to: '@ultimate',
      text: input.text,
      at: Date.now(),
    })
  }),
}

export default defineExtension({ name: 'artifact-chat' })
