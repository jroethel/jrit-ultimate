import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  docs: {} as Record<string, unknown>,
  calls: [] as unknown[],
  fail: false,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { writerNow } = await import('../../../../web/src/sdk/writer.ts')
  return {
    store: createStore(),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: {
      action: async (_ref: unknown, args: unknown) => {
        harness.calls.push({ args, who: writerNow() })
        if (harness.fail) throw new Error('Storage is full')
        return null
      },
    },
  }
})
vi.mock('@/sdk/solid', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@/sdk/solid')>()
  return {
    ...sdk,
    useEnabled: () => () => true,
    useDocOf: (_id: unknown, ref: { kind: string }) => () => harness.docs[ref.kind],
  }
})

import { registerShortcut } from '@/sdk/solid'
import { AwayCard } from '../../card.solid.tsx'

it('keeps its keys from the page and says when Got it was not saved', async ({
  onTestFinished,
}) => {
  harness.docs = {
    away: { absences: [{ from: 1, to: 9 }] },
    board: { messages: [], next: 1 },
    todos: { items: [], next: 1 },
    done: { items: [{ id: 1, kind: 'landed', title: 'Lists', links: [], notes: [], at: 5 }] },
  }
  const behind = vi.fn<() => void>()
  for (const key of ['enter', 'escape', 'tab']) onTestFinished(registerShortcut(key, behind))
  const page = renderSolid(() => <AwayCard />)
  await settle()
  const card = () => page.querySelector<HTMLElement>('[data-away-card]')
  card()!.focus()
  const press = (key: string) =>
    card()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))

  const gotIt = [...page.querySelectorAll('button')].find((button) =>
    button.textContent.includes('Got it'),
  )!
  harness.fail = true
  gotIt.click()
  await settle()
  flush()
  expect(harness.calls).toEqual([{ args: { to: 9 }, who: 'person' }])
  expect(card()!.querySelector('[role="alert"]')?.textContent).toContain('Storage is full')

  for (const key of ['Enter', 'Tab', 'Escape']) press(key)
  await settle()
  flush()
  expect(behind).not.toHaveBeenCalled()
  expect(card()).toBeNull()
})
