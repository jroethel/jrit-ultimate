Canvas: a published page beside the conversation, where you point at a spot and talk about it.

The **Canvas** surface frames a page from the pages server (`artifacts`: `.md`, `.html`, Archify diagrams) next to
the docked conversation, in the app's light or dark theme. A plain click uses the page; ⌥-click or right-click on an
element, or a text selection, opens a popup at that spot with the pin's type (question, explain, follow-up, design)
and a note box that has focus. **Queue**, or the keys the user chose for sending, queues the pin. **Process** in the dock sends the whole queue as one message;
the agent groups the pins and works through one group at a time. While the agent works, the dock's composer queues
by default, and a switch makes it steer instead. Inline code `pin N` in any message renders as a chip that rings the
spot on the page.

## Pins

The `canvas.pins` document on conversation 1 keeps `{ pages: { [path]: { next, pins } } }`, where `path` is the
page's file on the pages server (`/<slug>/<file>`). A pin is `{ n, by, type?, anchor, note, at, sent? }`, numbered across all pages; its anchor is
`{ kind, selector, quote?, label?, line?, tag? }`: a CSS path, the clicked or selected text, an Archify node's
`data-node-label`, and the Markdown source line published pages carry (`data-source-line`). On the page, a pin is
found again by label, then selector (when its text still matches), then quote, then source line.

## Actions

- `page {path, scheme?}` → `{html, title}`: the page's HTML with the picker script injected (which also rewrites the
  page's `prefers-color-scheme` rules and `matchMedia` to follow `scheme`), framed as `srcdoc` in a
  `sandbox="allow-scripts"` frame (an opaque origin: the page reaches neither Ultimate nor the pages server's
  cookies). Its own CSP meta tag is dropped so the picker runs; page and files up to 8 MB together.
  The pages server lets no other origin load its files, so the page's own images, scripts and stylesheets (with the
  files those name) are put into the HTML as `data:` URLs. Only files in the page's published folder are: any other
  address stays as written, and the browser refuses it when it is another published page's file. Not put in: files
  named by inline styles, `srcset`, module imports or a script at run time.
- `draft {path, anchor, type, note}` → `{n}`, `edit {path, n, note?, type?, remove?}`.
- `send {path, conversation, note?}` → `{count}`: Process; every queued pin as one user message (queued as a follow-up
  when the agent is busy), recorded as the user's input.
- `pin {path, selector?, quote?, label?, note}` → `{n}`: the agent points back. In codemode:
  `tools.action({extension: 'canvas', action: 'pin', args: {path, quote: 'text on the page', note}})`.

The sent message tells the agent the page's path and source file, each pin's anchor and note, and how to cite and
pin back. Pins on a phone are not supported yet: the surface shows the page without the dock there.
