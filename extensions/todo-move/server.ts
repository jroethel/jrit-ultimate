import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Tx } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { locate, postAction, selfAddress } from '../../lib/remote.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { SOURCE_HEADER } from '../../shared/protocol.ts'
import { ConversationsApi } from '../conversations/api.ts'
import type { Item } from '../inbox/refs.ts'
import { Standing } from '../subagents/api.ts'
import { MoveAction, MovedEntry, TodoMoved } from './refs.ts'
import type { Moved } from './refs.ts'

const COMMENT_CHARS = 4000

function moveArgs(args: unknown) {
  const { id, project, machine, comment } = (args ?? {}) as Record<string, unknown>
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
    throw new Error('Expected { id: <to-do id>, project }')
  if (typeof project !== 'string' || !project.trim())
    throw new Error('Name the project to move the to-do to')
  if (machine !== undefined && (typeof machine !== 'string' || !machine))
    throw new Error('machine must be a machine name from the projects list')
  if (comment !== undefined && (typeof comment !== 'string' || comment.length > COMMENT_CHARS))
    throw new Error(`The comment must be text of at most ${COMMENT_CHARS} characters`)
  return {
    id,
    project: project.trim(),
    machine,
    comment: comment?.trim() || undefined,
  }
}

async function openTodo(host: ExtensionHost, id: number) {
  const token = host.doc('todos')
  if (!token) throw new Error('The Inbox is off in this project; turn it on to move its to-dos')
  const items = ((await host.harness().snapshot(token, ROOT_CONVERSATION_ID, context))?.items ??
    []) as Item[]
  const item = items.find((candidate) => candidate.id === id && candidate.kind === 'todo')
  if (!item) throw new Error(`No to-do #${id} here`)
  if (item.done !== undefined) throw new Error(`To-do #${id} is already done or moved`)
  return item
}

async function submitAsPerson(target: { url: string; label: string }, text: string) {
  const signal = AbortSignal.timeout(30_000)
  const ultimate = await postAction(target, 'subagents', 'standing', { name: 'ultimate' }, signal, {
    source: 'person',
  })
  if (typeof ultimate !== 'number')
    throw new Error(`${target.label} did not name its @ultimate conversation`)
  const response = await fetch(`${target.url}/api/conversations/${ultimate}/submit`, {
    method: 'POST',
    headers: {
      Origin: new URL(target.url).origin,
      'Content-Type': 'application/json',
      [SOURCE_HEADER]: 'person',
    },
    body: JSON.stringify({ text, whenBusy: 'followUp' }),
    signal,
  })
  if (!response.ok)
    throw new Error(
      `${target.label} refused the prompt (${response.status}): ${(await response.text()).slice(0, 300)}`,
    )
  await response.body?.cancel()
}

async function tickAndTell(
  host: ExtensionHost,
  tx: Tx,
  item: Item,
  moved: {
    project: string
    machine?: string
    id: number
    url: string
    comment: boolean
  },
) {
  const inbox = (await tx.doc(host.doc('todos')!, ROOT_CONVERSATION_ID)) as {
    items: Item[]
  }
  const stored = inbox.items.find((candidate) => candidate.id === item.id)
  if (!stored || stored.done !== undefined)
    throw new Error(
      `To-do #${item.id} was ticked meanwhile; it is #${moved.id} in ${moved.project} too`,
    )
  stored.done = Date.now()
  const where = `${moved.project}${moved.machine ? ` on ${moved.machine}` : ''}`
  const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
  if (ultimate)
    await host.need(ConversationsApi).submitAfter(tx, ultimate, {
      type: 'write',
      requestId: `todo-move:${item.id}`,
      entry: {
        kind: MovedEntry.kind,
        data: {
          from: item.id,
          project: moved.project,
          ...(moved.machine && { machine: moved.machine }),
          id: moved.id,
        },
        model: [
          {
            role: 'user',
            content: `Note: the user moved to-do #${item.id} ("${item.text}") to ${where}, where it is to-do #${moved.id}${moved.comment ? "; the user's comment on it went to that project's @ultimate" : ''}. It is off this Inbox; leave it to that project.`,
            timestamp: Date.now(),
          },
        ],
      },
    })
  await host.emit(tx, TodoMoved, {
    from: item.id,
    text: item.text,
    project: moved.project,
    ...(moved.machine && { machine: moved.machine }),
    id: moved.id,
    url: moved.url,
  })
}

export const actions = {
  move: implementAction(MoveAction, async (args, { host, by }): Promise<Moved> => {
    if (by.source !== 'person')
      throw new Error(
        'Only the user moves a to-do to another project, from the Inbox; ask them, or message that project.',
      )
    const input = moveArgs(args)
    const item = await openTodo(host, input.id)
    const target = await locate(host, input.project, input.machine)
    if ('current' in target) throw new Error(`${input.project} is this project`)
    const self = await selfAddress(host)
    const added = (await postAction(target, 'inbox', 'add', {
      text: item.text,
      owner: item.owner,
      key: `todo-move:${self.project}@${self.machine}:${item.id}`,
    })) as Item
    const where = {
      project: target.name,
      ...(target.machine && { machine: target.machine }),
      id: added.id,
    }
    await host.harness().commit(
      (tx) =>
        tickAndTell(host, tx, item, {
          ...where,
          url: target.url,
          comment: !!input.comment,
        }),
      context,
    )
    if (!input.comment) return { ...where, started: false }
    return submitAsPerson(
      target,
      `About newly moved to-do #${added.id} (from ${self.project} #${item.id}): ${input.comment}`,
    ).then(
      () => ({ ...where, started: true }),
      (error: unknown) => ({
        ...where,
        started: false,
        startError: error instanceof Error ? error.message : String(error),
      }),
    )
  }),
}

export default function todoMoveExtension(host: ExtensionHost) {
  host.need(ConversationsApi)
  return defineExtension({ name: 'todo-move' })
}
