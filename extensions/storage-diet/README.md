Removes the images tool results left in conversations concluded long ago from the database, on request only.

Screenshots, `browser` captures, image reads and codemode `image()` results are stored as base64 inside their tool-result entry and are never removed otherwise; on a project with much UI work they are most of `state.sqlite`.

## The prune

The `prune` action (`{ apply?: boolean }`) looks at every conversation concluded for at least the configured number of days, with the conversations it owns, and at each image block in their tool results. The date is that of its latest
`conversations.concluded` event.

- Without `apply: true` it is a dry run: it returns the images and base64 bytes it would remove, per conversation, and changes nothing.
- With `apply: true` it replaces each of those image blocks with a text block, `[image removed 2026-01-31: image/png, 187 KB]`, and returns the same report. This cannot be undone.

Images the user attached and images forwarded in messages stay. A screenshot's full-resolution PNG in `<home>/screenshots/` stays too; its path is in the tool result's text. A subagent of a thread closed that long ago is pruned with it, also when it was written to since.

Nothing runs it by itself. Call it from a script (`tools.action({ extension: 'storage-diet', action: 'prune', args: {} })`), read the dry run, then apply.

## After a prune

- A pruned conversation opens as before; a screenshot's card shows the line above its title and PNG path, other tools show it in their output.
- A pruned conversation that is resumed keeps running. A host that still holds the conversation in memory may send the model the image once more; read from the database, it gets the line.
- `images: <entry id>` on a pruned entry fails with "has no images".
- `state.sqlite` does not shrink: SQLite reuses the freed pages for new entries, so it stops growing until they are used up.

## Setting

`storageDiet` in `~/.ultimate/settings.json`: `{ "days": <number ≥ 0> }`, default `{ "days": 7 }`. An invalid value fails the action with the fix.

## How it works

Pi's storage has no write that changes an entry, so the action rewrites the entry rows through the host's own database connection (`host.sql`), each in its own transaction. Pi caches the newest entry of each conversation and the entries a running turn reads; a concluded conversation has neither until it is opened or resumed, which reads the rows again.
