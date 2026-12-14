Done: the project's record of what got done (landings, published pages, assessments, decisions), read like the Inbox and marked read as you open it.

## Items

The `done` document on conversation 1 holds `{ next, items }`, oldest first, capped at the newest **1000** rows by
time; older rows drop off (a published page itself stays in its folder). A row is
`{ id, kind, title, gist?, text?, feature?, links[], notes[], chain?, conversation?, at, read, slug?, landing? }`:

- `kind`: `landed`, `assessment`, `artefact` (a published page), `decision`, `settings` (a settings or memory change)
  or `closed` (closed without building).
- `gist`: one line on what it means for the user; `text`: the full Markdown.
- `links`: `{ label?, url?, tailnet?, conversation?, path? }`; `url` is `http(s)` only.
- `chain`: the row's lineage, oldest step first, stored whole so it still shows after another project prunes its
  messages or its machine goes offline. A step is `{ role, title?, conversation?, project?, machine?, message?, key?,
  nested?, at? }`; `project` and `machine` are absent for this project on this machine, `message` and `key` name a
  cross-project message (its number in that project's log and the key both sides share), `nested` marks a helper of
  the step before.
- `notes`: `{ conversation?, text, at }`, what a branch added, shown as collapsible more detail inside the row. A
  branch never gets a row of its own.

## Who files

- **Landings** file themselves: a reaction to `workspaces.landed` adds a `landed` row with the branch's title, feature,
  first summary line as the gist, the commit range and subjects, its divergence (unless "None") as the first note, and
  its chain from this project's records: the branch's starters, the branch, its owned helpers, then the landing.
- **Published pages** file themselves: a reaction to `artifacts.published` adds an `artefact` row per slug with its
  page link (desktop and tailnet). Publishing the slug again updates that row, moves it to now and marks it unread.
- **@ultimate** files the rest with `done {action: 'add' | 'update' | 'list'}`, with a `chain` for work that crossed
  into another project (`update`'s chain replaces the stored one), and updates a landing's gist when it
  reports; `update {id, note}` attaches a branch's detail to the row it belongs to. The tool is deferred and belongs to
  @ultimate: any other caller is refused. The user's overlay `~/.ultimate/agents/ultimate.md` adds it
  (`addTools: [done]`) with a paragraph on when to file; the shipped `agents/ultimate.md` does not name it.

Both reactions start from the moment the extension first opens, so earlier landings and pages are not backfilled.

## Surface

**Done** is the tab right after Inbox (`order: 11`). Kind chips with counts over a list grouped Today, Yesterday, then
by date, newest first; each row shows the feature tag, title, gist, link chips, time and an unread dot. The reading
pane shows the full text, the links, **Open page** for an artefact (the tailnet link when the page itself is open over
the tailnet, else the desktop link) and the branch notes, collapsed. Opening a row marks it read. One column on phones.

**Board** (the List/Board toggle in the header) shows the same filtered rows as read-only columns, grouped by type,
by feature or by read/unread; features with one row share a One-offs column. Opening a card shows the reading pane
beside the board.

**Lineage** is the chain of who asked whom that led to a row. Beside a wide reading pane it is a rail; in a narrow
pane and on phones it is a closed line under the gist that opens in place. A stored `chain` is drawn whole, grouped by
project with a border band where it crosses to another one; a row with only a `conversation` gets the chain derived
from this project's conversations, marked "from this project's records". A step in another project links to its
conversation there while Projects lists that project as running; otherwise its project reads as offline and the steps
stay, without links.

The unread count is the Done tab's badge only: never the app icon, the Inbox count or the sidebar.

## Actions

- `read { id }` marks one row read; `read { all: true }` marks every row read. Both return `{ read }`, how many changed.
