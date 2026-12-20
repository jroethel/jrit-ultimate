/** Canvas in the browser: pins on a published page and the actions that read the page and send pins. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

/**
 * Where a pin points on a page, in words the agent can find again: `selector` a CSS path, `quote` the selected or
 * clicked text, `label` the element's own name (an Archify node's `data-node-label`, an `id`), `line` the Markdown
 * source line published pages carry on each block (`data-source-line`).
 */
export type Anchor = {
  kind: 'element' | 'text'
  selector: string
  quote?: string
  label?: string
  line?: number
  tag?: string
}

/**
 * One pin: `n` its number on the canvas, shown and cited as `pin n`; `by` who dropped it (`you` or `agent`); `note` what
 * was said about the spot; `sent` once the user's pin went out in a message (the entry id), and drafts have none.
 */
export type Pin = {
  n: number
  by: 'you' | 'agent'
  anchor: Anchor
  note: string
  at: number
  sent?: number
}

/**
 * The pins of every page, keyed by the page's path on the pages server (`/<slug>/<file>`); `next` numbers pins across
 * all pages, so `pin n` names one pin wherever it is cited.
 */
export type CanvasState = { next: number; pages: Record<string, { pins: Pin[] }> }

/** The `canvas.pins` document on conversation 1: every page's pins. */
export const CanvasDoc = docRef<CanvasState>('canvas.pins')

/**
 * `{ path }` (a page's address on the pages server, such as `/my-page/index.html`) → its HTML to frame, with the
 * picker script injected, and its title.
 */
export const PageAction = actionRef<{ path: string }, { html: string; title: string }>(
  'canvas',
  'page',
)

/** `{ path, anchor, note }` → `{ n }`: a draft pin by the user on that page. */
export const DraftAction = actionRef<{ path: string; anchor: Anchor; note: string }, { n: number }>(
  'canvas',
  'draft',
)

/** `{ path, n, note? }`: change a draft's note, or with no note delete the draft. */
export const EditAction = actionRef<{ path: string; n: number; note?: string }, null>(
  'canvas',
  'edit',
)

/**
 * `{ path, conversation, note? }` → `{ count }`: send every draft pin on the page to `conversation` as one message from
 * the user, and mark them sent.
 */
export const SendAction = actionRef<
  { path: string; conversation: ConversationId; note?: string },
  { count: number }
>('canvas', 'send')

/**
 * `{ path, selector?, quote?, label?, note }` → `{ n }`: the agent drops a pin of its own on a page (anchored by a
 * selector, a quote to find, or an element label), to point back at a spot; it then cites it as `pin n`.
 */
export const PinAction = actionRef<
  {
    path: string
    selector?: string
    quote?: string
    label?: string
    note: string
  },
  { n: number }
>('canvas', 'pin')

/** What a sent batch records on its user entry: the page, its title and the pins, for the transcript's pin card. */
export type SentPins = {
  path: string
  title: string
  note?: string
  pins: Pin[]
}

/** A pin as the frame draws it: its number, who dropped it, where, and whether it is still a draft. */
export type FramePin = {
  n: number
  by: 'you' | 'agent'
  anchor: Anchor
  draft: boolean
}

/**
 * What the surface sends the framed page: whether clicks pin (`point`), the pins to draw, and the one to bring into
 * view and ring (`focus`, null for none).
 */
export type ToFrame =
  | { canvas: 'point'; on: boolean }
  | { canvas: 'pins'; pins: FramePin[] }
  | { canvas: 'focus'; n: number | null; scroll: boolean }

/** What the framed page sends the surface: a spot the user pointed at, or a pin marker they clicked. */
export type FromFrame = { canvas: 'pick'; anchor: Anchor } | { canvas: 'select'; n: number }
