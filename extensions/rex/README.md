A **Rex** surface: the terminal sessions of the [Rex](https://rex.dev) server on this machine in a list, the selected one's screen live beside it, and what you type while the screen has focus sent to it. A prototype.

It runs the `rex` CLI, so it needs Rex installed and its server running; otherwise the surface says what is missing.

- The screen is `rex capture --format=vt` (the last 300 lines), polled twice a second while the surface is on screen, with colours but no cursor and no mouse. It has the session's own size, not the pane's.
- Click the screen to type. Printable keys go as text (`rex send`), the others as Rex key names (`rex send-key`: `enter`, `ctrl+c`, `shift+tab`). Keys the browser keeps (⌘W, ⌘T) never arrive.
- The selected session is UI state `ext.rex.session`.

Actions (contracts in `refs.ts`): `sessions` → the sessions or a setup state; `screen { session }` → `{ vt }`; `send { session, text | keys }`, user-only: an agent types with `rex send` in bash.
