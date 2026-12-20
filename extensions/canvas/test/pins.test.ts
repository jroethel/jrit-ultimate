import { expect, it } from 'vitest'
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
          note: 'Why is the cache before the retriever?',
          at: 1,
          anchor: anchorOf({ kind: 'element', selector: '#node-cache', label: 'Semantic Cache' }),
        },
        {
          n: 3,
          by: 'you',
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
  expect(text).toContain('pin 2 · "Semantic Cache"\n  selector: #node-cache\n  Why is the cache')
  expect(text).toContain('pin 3 · text "hybrid search", source line 12')
  expect(text).toContain("action: 'pin', args: {path: '/rag/rag.html'")
})

it('refuses a page path that is not an address on the pages server', () => {
  for (const path of ['../etc/passwd', 'http://evil/', '/a/../b', '/a b'])
    expect(() => pageOf({ path })).toThrow('path must be')
  expect(pageOf({ path: '/_global/plan/plan.html' })).toBe('/_global/plan/plan.html')
})
