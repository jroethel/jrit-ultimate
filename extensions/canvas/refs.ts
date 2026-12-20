/** Canvas in the browser: pins on a published page and the actions that read the page and send pins. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

/**
 * Where a pin points on a page, in words the agent can find again (`page` for a note about the whole page): `selector` a CSS path, `quote` the selected or
 * clicked text, `label` the element's own name (an Archify node's `data-node-label`, an `id`), `line` the Markdown
 * source line published pages carry on each block (`data-source-line`).
 */
export type Anchor = {
  kind: 'element' | 'text' | 'page'
  selector: string
  quote?: string
  label?: string
  line?: number
  tag?: string
}

/** What a pin of the user's asks for. */
export type PinType = 'follow-up' | 'explain' | 'design' | 'question'

/**
 * One pin: `n` its number on the canvas, shown and cited as `pin n`; `by` who dropped it (`you` or `agent`); `type` what
 * the user's pin asks for; `note` what was said about the spot; `sent` (epoch ms) once it went to the agent, and a
 * queued pin has none.
 */
export type Pin = {
  n: number
  by: 'you' | 'agent'
  type?: PinType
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
 * `{ path, scheme? }` (a page's address on the pages server, such as `/my-page/index.html`, and the app's theme) → its
 * HTML to frame, with the picker script injected and the page's light or dark styles following `scheme`, and its title.
 */
export const PageAction = actionRef<
  { path: string; scheme?: 'dark' | 'light' },
  { html: string; title: string }
>('canvas', 'page')

/** `{ path, anchor, type, note }` → `{ n }`: queue a pin by the user on that page. */
export const DraftAction = actionRef<
  { path: string; anchor: Anchor; type: PinType; note: string },
  { n: number }
>('canvas', 'draft')

/** `{ path, n, note?, type?, remove? }`: change a queued pin's note or type, or remove it. */
export const EditAction = actionRef<
  { path: string; n: number; note?: string; type?: PinType; remove?: true },
  null
>('canvas', 'edit')

/**
 * `{ path, conversation, note? }` → `{ count }`: process the queue: send every queued pin on the page to `conversation`
 * as one message from the user, asking the agent to group them and work through one group at a time, and mark them
 * sent.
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

/** A pin as the frame draws it: its number, who dropped it, its type, where, and whether it is still queued. */
export type FramePin = {
  n: number
  by: 'you' | 'agent'
  type?: PinType
  anchor: Anchor
  queued: boolean
}

/** A box in the frame's viewport, in CSS pixels. */
export type Box = { left: number; top: number; width: number; height: number }

/**
 * What the surface sends the framed page: the pins to draw, the one to bring into view and ring (`focus`, null for
 * none), and the spot the open popup is about (`active`), whose box the frame then reports as it moves.
 */
export type ToFrame =
  | { canvas: 'pins'; pins: FramePin[] }
  | { canvas: 'focus'; n: number | null; scroll: boolean }
  | { canvas: 'active'; anchor: Anchor | null }

/**
 * What the framed page sends the surface: a spot the user pinned (⌥-click or right-click), a text selection that may
 * become a note (null when it collapses), a pin marker they clicked, and where the active spot is now.
 */
export type FromFrame =
  | { canvas: 'pick'; anchor: Anchor; box: Box }
  | { canvas: 'selection'; anchor: Anchor | null; box?: Box }
  | { canvas: 'select'; n: number; box: Box }
  | { canvas: 'active'; box: Box | null }
