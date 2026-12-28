import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { ExtensionName } from '@/sdk/solid'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { useColumnWidth } from '../../columns.solid.tsx'
import { GoalsColumn } from '../../goals.solid.tsx'
import type { GoalsOf } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  submits: [] as { path: string; body: unknown }[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fake = await import('../../../../test/web/fake-source.ts')
  const server = fake.fakeSubscriptions(harness.sources)
  const fetch = fake.answerReadsWith(async (input, init) => {
    const path = input as string
    if (path === '/api/extensions/open-board/actions/goals') return Response.json({ result: goals })
    if (path.endsWith('/submit')) {
      harness.submits.push({ path, body: JSON.parse(init!.body as string) })
      return Response.json({ submissionId: 1 })
    }
    return server.handle(path, init) ?? Response.json({ ok: true })
  })
  const store = createStore({
    eventSource: (url) => {
      const stream = new fake.FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

import { store, uiState } from '../../../../web/src/sdk/client.ts'

const goals: GoalsOf[] = [
  {
    conversation: parseConversationId(62),
    goals: [
      {
        id: 2,
        text: 'Families become provider + model families',
        startedAt: 1,
        criteria: [
          { text: 'A family is a named group', status: 'met' },
          { text: 'Each provider + model has a model card', status: 'open' },
        ],
        tasks: [
          { title: 'Stage 1: families on screen', status: 'done', child: parseConversationId(110) },
        ],
        decisions: 0,
      },
    ],
  },
]
const closedGoal = (conversation: number, text: string): GoalsOf => ({
  conversation: parseConversationId(conversation),
  goals: [
    {
      id: 1,
      text,
      startedAt: 1,
      criteria: [{ text: 'Never ticked', status: 'open' }],
      tasks: [],
      decisions: 0,
      ended: { at: 5, by: 'agent', outcome: 'concluded' },
    },
  ],
})
goals.push(closedGoal(110, 'Stage 1 checklist'), closedGoal(95, 'A loose checklist'))
const key = 'goal:62:2'
const agent = createAgent()
const control = (label: string) =>
  agent.snapshot().find((entry) => !entry.offPage && entry.label === label)

const mount = async () => {
  const view = renderSolid(() => (
    <ExtensionName value="open-board">
      <GoalsColumn
        facts={{ concluded: new Set(), own: new Set([62]), landed: new Set([110]) }}
        now={0}
        stateOf={() => undefined}
      />
    </ExtensionName>
  ))
  await settle()
  flush()
  await settle()
  flush()
  expect(view.querySelector('[data-open-row]')).not.toBeNull()
  return view
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  harness.submits.length = 0
  for (const name of ['opened', 'asked', 'widths']) uiState.set(`ext.open-board.${name}`, {})
  store.start()
  harness.sources.at(-1)!.open()
})
afterEach(() => {
  store.stop()
  vi.unstubAllGlobals()
})

it('starts a lone goal open with its criteria folded, and remembers what was folded', async () => {
  const view = await mount()
  expect(view.querySelector('[data-goal-task]')).not.toBeNull()
  expect(view.querySelector('[data-goal-criterion]')).toBeNull()

  const criteria = control('Criteria of goal 2 of #62')!
  const goal = control('Goal 2 of #62: Families become provider + model families')!
  expect(
    (await agent.act({ steps: [{ ref: criteria.ref, action: 'setOpen', args: [true] }] })).ok,
  ).toBe(true)
  expect(
    (await agent.act({ steps: [{ ref: goal.ref, action: 'setOpen', args: [false] }] })).ok,
  ).toBe(true)
  flush()
  expect(uiState.get('ext.open-board.opened')).toEqual({
    [`${key}:criteria`]: true,
    [key]: false,
  })
  expect(view.querySelector('[data-goal-task]')).toBeNull()
})

it('keeps an ended checklist folded under its phase and a loose one in Branch work', async () => {
  const view = await mount()
  const phase = view.querySelector('[data-goal-task] [data-goal-nested="goal:110:1"]')!
  expect(phase.textContent).toContain('landed')
  expect(phase.textContent).not.toContain('Stage 1 checklist')
  expect(control('Finished goals')).toBeUndefined()

  const opened = await agent.act({
    steps: [
      { ref: control('Checklist of #110, goal 1')!.ref, action: 'setOpen', args: [true] },
      { ref: control('Branch work')!.ref, action: 'setOpen', args: [true] },
    ],
  })
  expect(opened.ok).toBe(true)
  flush()
  expect(phase.textContent).toContain('Stage 1 checklist')
  const loose = view.querySelectorAll('[data-goal-finished]')
  expect(loose).toHaveLength(1)
  expect(loose[0].textContent).toContain('not landed')
  expect(loose[0].textContent).not.toContain('0/1')
})

it('sends one question to the goal’s conversation with the item quoted', async () => {
  uiState.set('ext.open-board.opened', { [`${key}:criteria`]: true })
  const view = await mount()
  const ask = 'Ask about criterion 2 of goal 2'
  const opened = await agent.act({
    steps: [{ ref: control(ask)!.ref, action: 'setOpen', args: [true] }],
  })
  expect(opened.ok).toBe(true)
  await settle()
  const field = control('Your question about criterion 2')!
  const sent = await agent.act({
    steps: [
      { ref: field.ref, action: 'setValue', args: ['Who writes the card?'] },
      { ref: control('Send to #62')!.ref, action: 'press' },
    ],
  })
  expect(sent.ok).toBe(true)
  await settle()
  flush()
  expect(harness.submits).toEqual([
    {
      path: '/api/conversations/62/submit',
      body: {
        text: 'About goal 2, criterion 2:\n> Each provider + model has a model card\n\nWho writes the card?',
        whenBusy: 'followUp',
      },
    },
  ])
  expect(Object.keys(uiState.get('ext.open-board.asked') as object)).toEqual([`${key}:c2`])
  expect(view.textContent).toContain('question sent · answer in #62')
})

it('remembers a dragged column width and forgets it on reset', async () => {
  let width!: ReturnType<typeof useColumnWidth>
  renderSolid(() => (
    <ExtensionName value="open-board">
      {(() => {
        width = useColumnWidth(() => 'goals')
        return (
          <section>
            <div data-handle onPointerDown={(event) => width.start(event)} />
          </section>
        )
      })()}
    </ExtensionName>
  ))
  const handle = document.querySelector<HTMLDivElement>('[data-handle]')!
  handle.setPointerCapture = () => {}
  handle.parentElement!.getBoundingClientRect = () => ({ width: 320 }) as DOMRect
  const pointer = (type: string, clientX: number) =>
    handle.dispatchEvent(
      Object.assign(new MouseEvent(type, { bubbles: true, clientX }), { pointerId: 1 }),
    )
  pointer('pointerdown', 100)
  pointer('pointermove', 250)
  pointer('pointerup', 250)
  flush()
  expect(uiState.get('ext.open-board.widths')).toEqual({ goals: 470 })
  expect(width.style()).toMatchObject({ width: '470px' })
  width.reset()
  flush()
  expect(uiState.get('ext.open-board.widths')).toEqual({})
})
