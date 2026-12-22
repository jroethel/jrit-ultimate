import { afterEach, expect, it } from 'vitest'
import { findAt } from '../../find.web.ts'

const DEFAULT_LOOK = '1px 1px 1px 2px'
const THICK_TOP = '3px 1px 1px 1px'
const LEFT = 100
const TOP = 50

afterEach(() => document.body.replaceChildren())

function cardWith(borderWidth: string) {
  const card = document.createElement('section')
  card.dataset.inboxLook = 'done'
  card.style.border = 'solid'
  card.style.borderWidth = borderWidth
  card.getBoundingClientRect = () => new DOMRect(LEFT, TOP, 400, 200)
  document.body.append(card)
  document.elementsFromPoint = () => [card]
  const sheet = document.createElement('div')
  return (x: number, y: number) => {
    const { path, level } = findAt(LEFT + x, TOP + y, sheet)!
    return path[level].part.name
  }
}

it('names the top line of a card with a thick top border, and leaves its header to the card', () => {
  const nameAt = cardWith(THICK_TOP)
  expect(nameAt(200, 1)).toBe('Top line')
  expect(nameAt(200, 5)).toBe('Top line')
  expect(nameAt(200, 6)).toBe('Inbox card')
  expect(nameAt(2, 100)).toBe('Inbox card')
})

it('keeps the side border and offers no top line in the default look', () => {
  const nameAt = cardWith(DEFAULT_LOOK)
  expect(nameAt(200, 1)).toBe('Inbox card')
  expect(nameAt(2, 100)).toBe('Side border')
  expect(nameAt(8, 100)).toBe('Side border')
  expect(nameAt(9, 100)).toBe('Inbox card')
})
