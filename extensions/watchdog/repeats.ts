import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai'
import type { ConversationId, Cursor, EntryRecord, Tx } from '@earendil-works/pi-durable'

export const REPEAT_LIMIT = 3
export const REPEATED_FAILURE = 'repeated_failure'
const SHOWN_ERROR_CHARS = 300
const SCAN_PAGE = 20

type TurnFailure = { tool: string; text: string; key: string }

function commandRan(entry: EntryRecord, result: ToolResultMessage) {
  if (result.toolName !== 'bash') return false
  const { diagnostics } = (entry.data ?? {}) as { diagnostics?: { code: string }[] }
  return (
    diagnostics?.some(({ code }) => code === 'exit_code') === true ||
    result.content.some(
      (part) => part.type === 'text' && /^(\[error\] )?Command timed out after \d/m.test(part.text),
    )
  )
}

function sharedFailure(
  message: AssistantMessage,
  results: ReadonlyMap<string, ToolResultMessage>,
): TurnFailure | undefined {
  let shared: TurnFailure | undefined
  for (const call of message.content) {
    if (call.type !== 'toolCall') continue
    const result = results.get(call.id)
    if (!result?.isError) return undefined
    const text = result.content
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .join('')
    const key = JSON.stringify([call.name, text])
    if (shared && shared.key !== key) return undefined
    shared = { tool: call.name, text, key }
  }
  return shared
}

export async function repeatedFailure(tx: Tx, conversationId: ConversationId) {
  const results = new Map<string, ToolResultMessage>()
  let latest: TurnFailure | undefined
  let turns = 0
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanEntries({ conversationId, order: 'descending' }, SCAN_PAGE, cursor)
    for (const entry of page.items) {
      if (entry.input) return undefined
      for (const message of entry.model ?? []) {
        const waitingByRepeatingACommandIsUsefulWork =
          message.role === 'toolResult' && commandRan(entry, message)
        if (message.role === 'toolResult' && !waitingByRepeatingACommandIsUsefulWork)
          results.set(message.toolCallId, message)
        if (message.role !== 'assistant') continue
        const failedRequestIsNoTurn =
          message.stopReason === 'error' || message.stopReason === 'aborted'
        if (failedRequestIsNoTurn) continue
        const failure = sharedFailure(message, results)
        if (!failure || (latest && failure.key !== latest.key)) return undefined
        latest ??= failure
        turns += 1
        if (turns === REPEAT_LIMIT) return latest
      }
    }
    cursor = page.next
  } while (cursor)
  return undefined
}

export function describeRepeat({ tool, text }: Pick<TurnFailure, 'tool' | 'text'>) {
  const plain = text
    .replaceAll(/<\/?harness>\n?/g, '')
    .replace(/^\[error\] /, '')
    .trim()
  const start =
    plain.length > SHOWN_ERROR_CHARS ? `${plain.slice(0, SHOWN_ERROR_CHARS).trimEnd()}…` : plain
  return `\`${tool}\` failed ${REPEAT_LIMIT} times in a row with the same error, so this run was stopped: ${start || '(no error text)'}`
}

export const REPEAT_HINT =
  'Nothing continues it by itself. Fix what the error names, or message the conversation with another way to do it; the same call would fail again'
