Canvas: a published page beside the conversation, where you point at a spot and talk about it.

The **Canvas** surface frames a page from the pages server (`artifacts`: `.md`, `.html`, Archify diagrams) next to
the docked conversation. With **pointing** on, a click on the page or a text selection drops a numbered draft pin;
write a note on it in the pins tray, and **Send** delivers every draft as one message from the user to the
conversation in the dock, shown as a pin card. The agent answers by number: inline code `pin N` in any message renders
as a chip that rings the spot on the page.

## Pins

The `canvas.pins` document on conversation 1 keeps `{ pages: { [path]: { next, pins } } }`, where `path` is the
page's file on the pages server (`/<slug>/<file>`). A pin is `{ n, by, anchor, note, at, sent? }`; its anchor is
`{ kind, selector, quote?, label?, line?, tag? }`: a CSS path, the clicked or selected text, an Archify node's
`data-node-label`, and the Markdown source line published pages carry (`data-source-line`). On the page, a pin is
found again by label, then selector (when its text still matches), then quote, then source line.

## Actions

- `page {path}` → `{html, title}`: the page's HTML with the picker script injected, framed as `srcdoc` in a
  `sandbox="allow-scripts"` frame (an opaque origin: the page reaches neither Ultimate nor the pages server's
  cookies). Its own CSP meta tag is dropped so the picker runs; pages up to 8 MB.
- `draft {path, anchor, note}` → `{n}`, `edit {path, n, note?}` (no note deletes the draft).
- `send {path, conversation, note?}` → `{count}`: every draft as one user message, recorded as the user's input.
- `pin {path, selector?, quote?, label?, note}` → `{n}`: the agent points back. In codemode:
  `tools.action({extension: 'canvas', action: 'pin', args: {path, quote: 'text on the page', note}})`.

The sent message tells the agent the page's path and source file, each pin's anchor and note, and how to cite and
pin back. Pins on a phone are not supported yet: the surface shows the page without the dock there.
