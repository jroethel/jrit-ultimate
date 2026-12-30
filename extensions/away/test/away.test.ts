import { expect, it } from 'vitest'
import type { Message } from '../../messages/refs.ts'
import { awayRows, firstRows, stoppedParts } from '../rows.web.ts'
import type { Row } from '../rows.web.ts'
import { gotIt, here } from '../server.ts'
import type { AwayState } from '../refs.ts'

const MINUTE = 60_000
const LIMIT = 45 * MINUTE
const at = (minutes: number) => minutes * MINUTE

it('counts an absence only after the limit, and keeps it until Got it', () => {
  const state: AwayState = { absences: [] }
  here(state, at(0), LIMIT)
  here(state, at(44), LIMIT)
  expect(state.absences).toEqual([])
  here(state, at(100), LIMIT)
  here(state, at(101), LIMIT)
  expect(state.absences).toEqual([{ from: at(44), to: at(100) }])

  here(state, at(200), LIMIT)
  expect(state.absences).toHaveLength(2)
  gotIt(state, at(100), at(201))
  expect(state).toMatchObject({ absences: [{ from: at(101), to: at(200) }] })
  expect(state.gotIt).toBeUndefined()

  gotIt(state, at(200), at(202))
  expect(state.gotIt).toBe(at(202))
  here(state, at(202), LIMIT)
  here(state, at(300), LIMIT)
  expect(state).toEqual({ seen: at(300), absences: [{ from: at(202), to: at(300) }] })
})

const question = (id: number, when: number, state: Message['state'] = 'delivered') =>
  ({
    id,
    from: 40,
    to: 'user',
    text: 'x',
    at: when,
    reply: true,
    state,
    questions: [{ text: `Question ${id}?`, kind: 'text' }],
  }) as unknown as Message

const facts = (over: Partial<Parameters<typeof awayRows>[0]> = {}) => ({
  absences: [{ from: 100, to: 200 }],
  messages: [],
  inbox: [],
  overview: {},
  done: [],
  ...over,
})

it('stays silent when only an old question waits, and shows it beside news', () => {
  expect(awayRows(facts({ messages: [question(1, 50)] }))).toEqual([])
  const rows = awayRows(facts({ messages: [question(1, 50), question(2, 150)] }))
  expect(rows.map((row) => row.title)).toEqual(['Question 1?', 'Question 2?'])
  expect(awayRows(facts({ messages: [question(2, 150, 'answered')] }))).toEqual([])
})

it('shows a stopped branch once, unless it went on, was dismissed or stopped before', () => {
  const failure = (id: number, when: number, done?: number) =>
    ({
      id,
      kind: 'failure',
      text: `#${id} "Photo ${id}" failed: 413: {"error":{"message":"Files over 10 MB"}}`,
      owner: 'user',
      at: when,
      conversation: id,
      ...(done === undefined ? {} : { done }),
    }) as never
  const rows = awayRows(
    facts({
      inbox: [
        failure(1, 140),
        failure(1, 150),
        failure(2, 150),
        failure(3, 150, 160),
        failure(4, 50),
      ],
      overview: { 1: { runState: 'error' }, 2: { runState: 'answered' } },
    }),
  )
  expect(rows).toHaveLength(1)
  expect(rows).toMatchObject([
    { group: 'stopped', title: 'Photo 1 stopped', detail: 'Files over 10 MB', conversation: 1 },
  ])
  expect(stoppedParts('something else')).toEqual({ title: 'something else' })
})

it('never hides what stopped or landed behind many questions', () => {
  const row = (group: Row['group'], index: number): Row => ({
    key: `${group}:${index}`,
    group,
    title: '',
    at: 0,
  })
  const rows = [
    ...Array.from({ length: 20 }, (_, i) => row('needs', i)),
    row('stopped', 0),
    row('landed', 0),
  ]
  const first = firstRows(rows).map(({ group }) => group)
  expect(first).toEqual(['needs', 'needs', 'needs', 'needs', 'stopped', 'landed'])
})
