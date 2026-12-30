import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { MessageNavigation } from '../../navigation.solid.tsx'

const { emit, board, opened } = vi.hoisted(() => ({
  emit: vi.fn<(event: string, data: unknown) => void>(),
  board: {
    messages: [
      { id: 7, from: 812, to: 'user', reply: true, state: 'delivered', call: 'a', full: 44 },
    ],
  },
  opened: {} as { by?: (target: unknown) => void },
}))
vi.mock('@/sdk/solid', async () => ({
  ...(await vi.importActual('../../../../web/src/sdk/solid.ts')),
  events: { emit },
  useConversation: () => () => ({ id: 812, entries: [], loading: false }),
  useDocOf: () => () => board,
  useEvent: (_name: string, listener: (target: unknown) => void) => {
    opened.by = listener
  },
  useReady: () => () => ({ ready: true }),
  useStore: () => () => 'agent',
}))

beforeEach(() => {
  emit.mockClear()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => (run(), 0))
})

const openedAt = (entry: string) => {
  history.replaceState(null, '', `/?conversation=812&entry=${entry}`)
  renderSolid(() => <MessageNavigation />)
  flush()
  expect(location.search).toBe('?conversation=812')
  return emit.mock.calls
}

it('reveals the message a link names', () => {
  expect(openedAt('9031')).toEqual([
    ['ultimate:reveal-entry', expect.objectContaining({ conversationId: 812, entryId: 9031 })],
  ])
})

it.each(['', '0', '-1', 'x'])('looks for no message when the address says "%s"', (entry) => {
  expect(openedAt(entry)).toEqual([])
})

it.each([{ message: 7 }, { call: 'a' }])(
  'opens a question card under its full answer for %o',
  (target) => {
    history.replaceState(null, '', '/')
    renderSolid(() => <MessageNavigation />)
    opened.by!({ conversation: 812, ...target })
    flush()
    expect(emit).toHaveBeenLastCalledWith('ultimate:reveal-entry', {
      conversationId: 812,
      entryId: 44,
      toolCallId: 'a',
    })
  },
)
