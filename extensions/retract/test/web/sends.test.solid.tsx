import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import type { ComposerSent } from '../../../../web/src/sdk/types.ts'
import { retractable, track } from '../../sends.web.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('lets a sent message be retracted until its window ends', async () => {
  const conversation = parseConversationId(7)
  const send = {
    conversation,
    text: 'oops',
    images: [],
    submission: Promise.resolve(3),
    cancel: () => false,
    restore: () => {},
  } as ComposerSent
  track(send, 0, 5000)
  expect(retractable(conversation)).toBe(true)
  await vi.advanceTimersByTimeAsync(4999)
  expect(retractable(conversation)).toBe(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(retractable(conversation)).toBe(false)
})
