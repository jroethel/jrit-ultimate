Shows one card when you come back: what needs you, what stopped and what got done while you were away.

## When you count as away

**Nobody opened, clicked, typed or scrolled in Ultimate for 45 minutes, on any of your devices.** A page left open counts
as nothing. Pages an agent drives don't count either.

A page reports "the user is here" when it is opened or shown again and on a click, key press, scroll or pointer move, at
most once a minute. The server keeps the last such moment for all devices together (`away` document on conversation 1), so
the rule holds across a phone, two Macs, reloads and restarts. `away.minutes` in `~/.ultimate/settings.json` changes the 45.

## The card

- **Needs you:** every open question, once at least one thing happened while you were away. **Answer** opens it in the
  Inbox.
- **Stopped:** failed runs still open in the Inbox whose conversation has not run again since.
- **Landed** and **also done:** the rows Done filed in that time, with their gists.
- Its rows are read live, so a question answered on another device leaves it. Nothing in it calls a model.
- When nothing of this happened, there is no card.

It floats at the top right and never takes the focus or moves the page. Following one of its links folds it to **away** in
the title bar (the header on a phone), amber until **Got it**, which folds it on every device. Until then another absence
adds to the same card. **away** and ⌘K **Show what happened while you were away** open it again, until the next one.

## Actions

- `here` (no arguments) → `null`: the user is here now. Ignored unless a person's page calls it.
- `gotIt { to }` → `null`: folds the card whose newest absence ended at `to`; an absence that ended later stays.
