Lists everything the harness does to your agents by itself, in one Settings section, with switches and texts for the hooks that are yours.

The section's name is in `title.shared.ts`.

## Your hooks

Each is a key under `"hooks"` in `~/.ultimate/settings.json`; the same key in a project's `.ultimate/settings.json`
wins for that project, field by field. `lib/hook-settings.ts` holds the built-in settings and reads the layers.

| Key               | Fields          | Read                                                            |
| ----------------- | --------------- | --------------------------------------------------------------- |
| `checklist`       | `on`, `text`    | when a compaction of @ultimate starts, manual or automatic      |
| `memoryLookup`    | `on`            | at each message to @ultimate; the `memory` tool searches anyway |
| `wakeNote`        | `text`          | after a compaction @ultimate or you started                     |
| `compactionNudge` | `on`, `percent` | when it changes; it is copied to the automation                 |
| `keepWarm`        | `on`            | when a waiting ping wakes                                       |

- **A setting that cannot be used** (empty text, a wrong type, a file that is not JSON): the section and a notice say so.
  The checklist, the wake-up note and the nudge use the built-in setting meanwhile. The memory lookup and keep-warm
  stay off, because they send messages out or spend the plan and the file may hold a switch turned off.
- **A ping already waiting** when keep-warm is switched off sends nothing: it wakes at its time, sees the switch and ends.
  Switched on again before that time, it pings as if nothing happened; after it, @ultimate's next answer starts a new one.
- **The nudge** is an automation of each project and shows only in @ultimate's conversation. The setting is
  applied to it when it changes and when the app starts. A later change in the Automations tab stays, and the section
  says that the two differ.
- **The compacting checklist** joins the fixed instructions and the ones given to `compact`. What the last compaction was
  told is in the `lineage.compaction-instructions` document of the conversation.

## Everything else

An extension describes what it does to agents in a `hooks.json` in its folder: a list of
`{ name, does, when, who, group, code }` with, where they apply, `open` (the command that opens the place where it is
changed), `reason` (why it has no switch), `entry` (the entry kind it writes, which dates its last use), `automation`
(the built-in automation it is) and `control` (the hook above it belongs to). `group` is `notes`, `failures`, `reports`,
`alone`, `prompt` or `safety`. `upstream.json` here holds the same lists for extensions this fork does not own; a
folder's own `hooks.json` wins over it.

`code` counts the hook's places per file. `list.ts` searches server code for the calls that can act on an agent, and a
file with more places than its descriptions count shows under "Not described yet". It never fails a check. A text search
misses refusals inside a tool's own code, browser code and unusual spellings.

## Last used

Dates come from stored entries and the automations' own records; "not recorded" means none exists. The memory lookup
also counts messages since the count started (`counted` in `recall.state`) beside the baseline in
`~/.ultimate/optimizer/harness-kpis.jsonl`. That shows how often it adds something, not whether it helps.

## Actions

- `hooks/view` → everything the section shows.
- `hooks/set { id, value }` changes fields in the layer in force; `null` goes back to the built-in value.
- `hooks/scope { id, scope }`: `project` copies the setting in force into this project's settings; `user` removes it there.
