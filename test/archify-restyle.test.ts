import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { restyle } from '../skills/archify/restyle.ts'

const css = readFileSync(join(import.meta.dirname, '../skills/archify/elucid-flow.css'), 'utf8')
const faces = [
  { range: 'U+0000-00FF', css: '@font-face{font-family:Latin}' },
  { range: 'U+0400-045F', css: '@font-face{font-family:Cyrillic}' },
]
const page = `<html data-preset="classic"><head><style id="archify-fonts">own fonts</style></head><body>
<button data-preset-value="classic"><strong>Classic</strong><small>Default</small></button>
<button data-preset-value="signal-flow"><strong>Поток</strong><small>Движение</small></button>
<div data-preset-badge-signal-flow="ПОТОК"></div><h1>Costs $1</h1>
<script>{"viewer.preset.classic":"Classic","viewer.preset.flow":"Signal \\"Flow\\"","viewer.preset.flow.short":"Flow","viewer.preset.flow.hint":"Motion","viewer.preset.badge.signalFlow":"SIGNAL"}
var h = layout.cardHeight, r = 16; if (layout.light) { ctx.shadowColor = 1 }</script>
</body></html>
`

test('a restyled page names the look, carries its fonts and still opens in Classic', () => {
  const styled = restyle(page.replace(/[А-Яа-я]+/g, 'Signal'), css, faces).replace(css, '')
  expect(styled).not.toMatch(/"Flow"|Signal|Motion|SIGNAL/)
  expect(styled.match(/Elucid Flow/g)!.length).toBeGreaterThanOrEqual(5)
  expect(styled).toContain('<strong>Classic</strong><small>Default</small>')
  expect(styled).toContain('<html data-preset="classic">')
  expect(styled).toContain('own fonts@font-face{font-family:Latin}\n</style>')
  expect(restyle(page, css, faces).split('</script>')[1]).toContain(css)
})

test('a page restyled already, or one Archify did not make, is refused', () => {
  expect(() => restyle(restyle(page, css, faces), css, faces)).toThrow('restyled already')
  expect(() => restyle('<html><body></body></html>', css, faces)).toThrow('not an Archify diagram')
})

function alternatives(list: string) {
  let flat = list
  while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, '')
  return flat.split(',')
}

test('no rule of the style block can reach the other three looks', () => {
  const selectors = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/[{}]/)
    .filter((part, index, parts) => index < parts.length - 1 && !/[;]|^\s*$/.test(part))
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith('@') && !/^(from|to|[\d.%, ]+)$/.test(part))
  expect(selectors.length).toBeGreaterThan(2)
  for (const selector of selectors.flatMap(alternatives)) expect(selector).toContain('signal-flow')
})
