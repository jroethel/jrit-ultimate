import type { Tx } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import type { ExtensionHost } from '../../../server/extensions.ts'
import type { CanvasState } from '../refs.ts'
import { Canvas, actions } from '../server.ts'
import { answerFor } from '../answers.shared.ts'
import { anchorOf, framed, pageOf, pinsText } from '../pins.shared.ts'

it('frames a Markdown page with the picker after its head and without its script-blocking CSP', () => {
  const page =
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src \'none\'"><title>Plan</title><main><p data-source-line="3">Hi</p></main>'
  const html = framed(page, 'http://127.0.0.1:4790/plan/plan.html', 'PICK()')
  expect(html).not.toContain('Content-Security-Policy')
  expect(html.indexOf('<script>PICK()</script>')).toBeLessThan(html.indexOf('<title>'))
  expect(html).toContain('<base href="http://127.0.0.1:4790/plan/plan.html" target="_blank">')
  expect(framed('<html><head><title>A</title></head></html>', 'http://x/', 'P')).toMatch(
    /^<html><head><base[^>]+><script>P<\/script><title>/,
  )
})

it('tells the agent each pin by number, with where it is and how to answer and pin back', () => {
  const text = pinsText(
    {
      path: '/rag/rag.html',
      title: 'RAG Pipeline',
      pins: [
        {
          n: 2,
          by: 'you',
          type: 'question',
          note: 'Why is the cache before the retriever?',
          at: 1,
          anchor: anchorOf({ kind: 'element', selector: '#node-cache', label: 'Semantic Cache' }),
        },
        {
          n: 3,
          by: 'you',
          type: 'design',
          note: 'Too vague.',
          at: 1,
          anchor: anchorOf({
            kind: 'text',
            selector: 'main > p',
            quote: 'hybrid  search',
            line: 12,
          }),
        },
      ],
    },
    '/tmp/rag.json',
  )
  expect(text).toContain(
    'Pins on the canvas page "RAG Pipeline" (/rag/rag.html, source /tmp/rag.json):',
  )
  expect(text).toContain(
    'pin 2 · question · "Semantic Cache"\n  selector: #node-cache\n  Why is the cache',
  )
  expect(text).toContain('pin 3 · design · text "hybrid search", source line 12')
  expect(text).toContain('group them by what they are about')
  expect(text).toContain("action: 'pin', args: {path: '/rag/rag.html'")
})

it('refuses a page path that is not an address on the pages server', () => {
  for (const path of ['../etc/passwd', 'http://evil/', '/a/../b', '/a b'])
    expect(() => pageOf({ path })).toThrow('path must be')
  expect(pageOf({ path: '/_global/plan/plan.html' })).toBe('/_global/plan/plan.html')
})

it('numbers pins across pages and keeps the document plain JSON', async () => {
  const state = (
    Canvas as unknown as { definition: { initial: () => CanvasState } }
  ).definition.initial()
  const tx = { doc: async () => state } as unknown as Tx
  const host = {
    harness: () => ({ commit: (fn: (tx: Tx) => unknown) => fn(tx) }),
  } as unknown as ExtensionHost
  const ctx = { host } as never
  const anchor = { kind: 'element', selector: 'h1' }
  expect(
    await actions.draft({ path: '/a/a.html', anchor, type: 'explain', note: '' }, ctx),
  ).toEqual({ n: 1 })
  expect(await actions.pin({ path: '/b/b.html', label: 'Cache', note: 'Here.' }, ctx)).toEqual({
    n: 2,
  })
  await actions.edit({ path: '/a/a.html', n: 1, remove: true }, ctx)
  expect(JSON.parse(JSON.stringify(state))).toEqual(state)
  expect(state.pages['/a/a.html'].pins).toEqual([])
  expect(state.pages['/b/b.html'].pins[0]).toMatchObject({ n: 2, by: 'agent', note: 'Here.' })
})

it("finds a pin's answer: the latest paragraph that cites only that pin, and what follows until the next pin", () => {
  const older = 'About `pin 2`: old take.'
  const latest = [
    'Group 1: `pin 1`, `pin 2`.',
    '`pin 2`: the cache sits early so a hit skips retrieval.',
    '- it also saves cost',
    '`pin 1`: something else.',
  ].join('\n\n')
  expect(answerFor([older, latest], 2)).toBe(
    '`pin 2`: the cache sits early so a hit skips retrieval.\n\n- it also saves cost',
  )
  expect(answerFor([older], 2)).toBe(older)
  expect(answerFor([latest], 3)).toBeUndefined()
})
