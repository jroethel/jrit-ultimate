Point at any part of the app to get its common name, its id and its file, so you have the words to ask for a change.

## Using it

Run "Point at a part to get its name" in ⌘K, or follow the link `[Point at a part](#open-parts.point)` in an answer.

- **Pointer:** the smallest named part under the pointer gets an outline. The left 8 px of a card, quote or note is its
  side border. Where a theme draws a thick line across a card's top, the top 5 px are its top line. An edge has a name
  only where its border is thicker than the opposite one, so the default look has no top line. A click copies name, id
  and file and pins the label, where you can step to a larger part, put the part in the prompt box or rename it. The
  wheel scrolls what is under the pointer.
- **Keys:** ↑ larger, ↓ smaller (one step below a card is its side border or top line), ← → the next part, Enter
  copies, P puts it in the prompt box, R renames, Tab reaches the buttons, Escape leaves.
- **Touch:** a tap picks and copies. There is no preview before the tap, and the page doesn't scroll while pointing.

A transparent sheet lies over the app, so the app gets no click, hover or key. It is mounted only while pointing.
⌘K still opens the palette, so the palette can be pointed at too.

A control or box without an entry gets a dashed outline, and the label says it has no name of its own and which part it
is in. On a tab with few ids, such as System, that is often the whole tab.

## The dictionary

`parts.json` is plain data that anything may read. Each entry has a stable `key`, a `name`, an `id` and a `file`. An
`id` that is one word is a `data-ui` label; any other is a CSS selector. `selector` says where to draw the outline when
that differs from the id. `edge` with `of` names one edge of other parts, and `surface` marks the entry that takes its
name and file from the tab shown. When an element matches two entries, the first one wins, so a specific card stands before `card`.

The user's own names are stored by key under `"parts"` in `~/.ultimate/settings.json`, apart from this file, so an
update or a new entry never touches them. An empty name goes back to the one here.

`test/parts.test.ts` fails when an id no longer appears in its file. It lists those files, because the affected-tests
selection runs a test that names a changed path.

## Actions

- `parts/names` → the user's names by key.
- `parts/rename { key, name }` → the names after the change. It refuses a name another part has.
