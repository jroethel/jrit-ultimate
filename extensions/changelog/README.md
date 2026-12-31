The Changelog tab: what changed in Ultimate, from upstream and from this fork, with a count of the changes you haven't seen.

## Entries

Each change is one line of JSON in `.ultimate/artifacts/upstream-changelog/entries.txt`, oldest first. The page beside it
(`index.html`, `changelog.js`) reads that file and draws everything from it, so adding a line is the whole update: no build
and no publish. Git merges lines that two branches add at the same time (`merge=union`). The folder is public.

| Field     | Meaning                                                                                              |
| --------- | ---------------------------------------------------------------------------------------------------- |
| `date`    | The day it landed; `add` fills in today                                                              |
| `by`      | `upstream` or `fork`                                                                                 |
| `about`   | `screen`, `agents`, `settings`, `skills`, `fixes`, or `kept` (what the fork kept its own way)        |
| `at`      | For `screen`: the places, such as `inbox` or `panel` (`PLACES` in `entries.ts`)                      |
| `name`    | A short name, shown in bold                                                                          |
| `text`    | What the user sees or gets, at most 400 characters; code goes in backticks                           |
| `checked` | For `screen`: whether it was seen working in the app                                                 |
| `impact`  | `small`, `medium` or `major`: the agent's best guess until versions define them; new entries need it |
| `try`     | Optional: `true` when it is worth trying; the page shows the newest four under Try these first       |
| `image`   | Optional, with `alt`: a PNG in the same folder, from a preview with made-up content                  |
| `commit`  | Optional: the landing on `main` it describes, when the entry comes in a later commit                 |

## The script

- `node scripts/changelog.ts add < entry.json` checks one entry and appends it. It refuses home paths, addresses,
  conversation numbers and the names of the user's projects and machines, then asks a small classifier model whether the
  entry names anything else that is private. `--approved` adds a refused entry once @ultimate has read it.
- `node scripts/changelog.ts check` checks every entry without a model.
- `node scripts/changelog.ts missing` lists landings on `main` without an entry. An entry added later covers the
  landing its `commit` names; `Changelog: none` in a commit message marks a landing that needs none.

## The tab

- **Views:** All, From upstream, From this fork and Your setup, each also a ⌘K command. After 30 days
  (`DAYS_ON_THE_PAGE` in `changelog.js`) an entry moves to Earlier; the file keeps everything.
- **Your setup** lists the `settings` rows of this project's Done. They are read in the app only and never written to the
  public folder.
- **The count** is kept in `~/.ultimate/changelog-seen.json`, so every project on the machine shares it. Opening the tab
  marks what it shows as seen and tags it New for that visit. An agent that opens the tab leaves the count alone. On first
  use everything counts as seen.
- **The frame:** the page runs sandboxed without `allow-same-origin`, under a policy that lets it load nothing. The only
  message it takes is which view to show, and it sends none.
