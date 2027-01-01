Done: the project's record of what got done (landings, published pages, assessments, decisions), read like the Inbox and marked read as you open it.

## Items

The `done` document on conversation 1 holds `{ next, items }`, oldest first, capped at the newest **1000** rows by
time; older rows drop off (a published page itself stays in its folder). A row is
`{ id, kind, title, gist?, text?, feature?, links[], notes[], chain?, origin?, conversation?, at, read, slug?, landing? }`:

- `kind`: `landed`, `assessment`, `artefact` (a published page), `decision`, `settings` (a settings or memory change)
  or `closed` (closed without building).
- `gist`: one line on what it means for the user; `text`: the full Markdown.
- `links`: `{ label?, url?, tailnet?, conversation?, path? }`; `url` is `http(s)` only.
- `chain`: the row's lineage, oldest step first, stored whole so it still shows after another project prunes its
  messages or its machine goes offline. A step is `{ role, title?, conversation?, entry?, project?, machine?,
  message?, key?, nested?, at? }`; `project` and `machine` are absent for this project on this machine, `entry` is the
  step's own entry in `conversation` (the user's message for `you`, the call that sent a message), `message` and `key`
  name a cross-project message (its number in that project's log and the key both sides share), `nested` marks a
  helper of the step before.
- `origin`: the user's own message the row came from, `{ quotes, replies? }`. A quote is `{ conversation, entry,
  excerpt, at?, project?, machine? }`, at most **4**: `excerpt` is his exact words (at most 200 characters) for this
  row's part of the message, two spans of one message are two quotes with the same `entry`, and a cluster is quotes
  of several messages (a thread's follow-up included). `replies` are his later replies about it, `{ conversation,
  entry, at }`, at most **20**. A local quote or reply must be one of his own messages in that conversation: a
  `pi.user` he typed (it carries his device; a prompt an agent wrote does not), a `board.message` from him, or a
  `board.answered` he gave (neither one settled for him nor a dismissal), and the
  excerpt must appear in it word for word (whitespace may differ); `at` is taken from the entry. Anything else is
  refused with the fix. A quote with `project` cannot be checked and is stored as given.
- `notes`: `{ conversation?, text, at }`, what a branch added, shown as collapsible more detail inside the row. A
  branch never gets a row of its own.

## Who files

- **Landings** file themselves: a reaction to `workspaces.landed` adds a `landed` row with the branch's title, feature,
  first summary line as the gist, the commit range and subjects, its divergence (unless "None") as the first note, and
  its chain from this project's records: the branch's starters, the branch, its owned helpers, then the landing. Its
  origin comes from the `Origin: #<conversation>/<entry>` lines in the branch's first input (up to 4), each with the
  message's first 200 characters, for @ultimate to narrow with `update`; no line, no origin.
- **Published pages** file themselves: a reaction to `artifacts.published` adds an `artefact` row per slug with its
  page link (desktop and tailnet). Publishing the slug again updates that row, moves it to now and marks it unread.
- **@ultimate** files the rest with `done {action: 'add' | 'update' | 'list'}`, with a `chain` for work that crossed
  into another project (`update`'s chain replaces the stored one) and an `origin` (`update`'s origin replaces the
  stored one and leaves the chain alone), and updates a landing's gist when it
  reports; `update {id, note}` attaches a branch's detail to the row it belongs to. The tool is deferred and belongs to
  @ultimate: any other caller is refused. The user's overlay `~/.ultimate/agents/ultimate.md` adds it
  (`addTools: [done]`) with a paragraph on when to file; the shipped `agents/ultimate.md` does not name it.

Both reactions start from the moment the extension first opens, so earlier landings and pages are not backfilled.

## Surface

**Done** is the tab after Inbox and Open (`order: 11`). Kind chips with counts over a list grouped Today, Yesterday, then
by date, newest first; each row shows the feature tag, title, gist, link chips, time and an unread dot. The reading
pane shows the full text, the links, **Open page** for an artefact (the tailnet link when the page itself is open over
the tailnet, else the desktop link) and the branch notes, collapsed. Opening a row marks it read. One column on phones.

**Unread** (the chip before the kind chips) shows only unread rows, on top of the kind filter and the search; its
count is the unread rows of the chosen kind, and the kind chips count only unread rows while it is on. It is stored
with the filter (`ext.done.unread`). With nothing unread it says so and offers to show read rows too.

When the list column is too narrow for the kind chips on one line, they collapse into one menu that shows the chosen
kind and its count; **Unread** stays beside it. The controls in the header (view, grouping, **Mark all read**) shorten
the same way. `Fit` (`fit.solid.tsx`) measures the room, so dragging a pane counts and the window's width does not.
The Artifacts tab does the same with its scope chips.

**Search** (the box above the kind chips, focused with `/`) narrows List and Board as you type, on top of the kind
filter: every word has to appear, in any order and ignoring case, in a row's title, gist, text, feature tag or the
"you said" excerpts. The chip counts count only the matching rows. × or Escape clears it; with no match it says so
and offers to clear. A row the search hides closes the reading pane, as the kind filter does. The search lives only in
the open tab and starts empty after a reload: it is a quick lookup, and a stale stored search would hide rows without
the user noticing.

**Board** (the List/Board toggle in the header) shows the same filtered rows as read-only groups: by type, by
feature, by read/unread, by message or by date (one group per day, newest first, labelled like the list's days; stored
as `time`), offered in alphabetical order; features with one row share a first One-offs group. The **Layout** switch
(column and row icons) beside the List/Board toggle lays each group out as a
column (groups side by side, cards top to bottom) or as a row (groups stacked, cards left to right, each row scrolling
on its own), in the same order, stored as `ext.done.boardLayout`. Either way the board keeps room for one whole
column or one card beside an open card, and on phones columns and the cards in a row snap at 80% of the screen.
Opening a card shows the reading pane beside the board.

**Lineage** is the chain of who asked whom that led to a row. Beside a wide reading pane it is a rail; in a narrow
pane and on phones it is a closed line under the gist that opens in place. A stored `chain` is drawn whole, grouped by
project with a border band where it crosses to another one; a row with only a `conversation` gets the chain derived
from this project's conversations, marked "from this project's records". A step here opens its conversation at its
`entry`, or a `message` step at the entry or tool call the messages log records for that message; without either it
opens the conversation. A step in another project links to its conversation there while Projects lists that project
as running; otherwise its project reads as offline and the steps stay, without links.

**Widths and the rail's side.** On a desktop, the boundary between the list and the reading pane, between the board
and an open card, and beside the lineage rail is a thin handle: drag it to resize, double-click to reset. Each pane
keeps a minimum and always leaves its neighbour room, so a stored width never breaks a narrow window. The ⇄ button in
the header swaps the rail and the card. In a pane too narrow for the rail, the lineage line under the gist starts open
on a desktop. Widths and side are durable UI state (`ext.done.listWidth`,
`ext.done.paneWidth`, `ext.done.railWidth`, `ext.done.railSide`), like the filter and selection, not settings. The
folded lineage and phones have no handles.

**Origin** sits above the chain: "you said" with his words clamped to three lines; a click opens his conversation at
that entry. "whole message" opens it in place, read live, the quoted parts bright and the rest dim; nothing of it is
stored. "same message also led to" lists the other rows that quote the same entry. A row without an origin says
"Not recorded" with the exact point its branch was started, never a guessed message. A quote from an offline project
keeps its words and loses its link. On a phone the origin sits open between the gist and the closed Lineage line.

**Lineage verbosity** (`done.lineage` in `~/.ultimate/settings.json`, the Concise/Verbose control in the rail,
marked as a fork setting): `concise` (default) hides his later replies; `verbose` adds one closed line "then you
replied N times" that opens to them.

The list groups by Date or by Message, and the board has a Message grouping too: one group per message his rows came
from, the rows without an origin last. On the board, messages that led to one row each share a first One-offs
group.

The unread count is the Done tab's badge only: never the app icon, the Inbox count or the sidebar.

## Artifacts tab

**Artifacts** (`order: 12`, between Done and System) lists every published page this machine serves, in all three
scopes (see the artifacts README), from the artifacts `list` action, polled every 30 s while the page is visible.
It shares Done's search box (`/`) and Unread chip, has scope chips (All, Global, Local, Project) with counts, and
List or Board (Columns or Rows) grouped by Date, Conversation, Project or Scope; phones group by date, with the
List/Board control beside the search box. A card shows the scope badge, project, time, title, page count and source conversation. The reading pane has **Open page**
(the tailnet link over the tailnet), the source conversation, **Move to Global/Local**, the desktop and tailnet links
and the folder to copy, and the other pages of a folder. **Keep** and **Delete** are there and on each card, which
shows when a local page expires (amber in its last 7 days). Under the list, Undo follows a delete and **Trash** lists
what can be restored. Other extensions add
buttons (`ArtifactActions`) and sections (`ArtifactDetails`) to it through the points in `ui.solid.tsx`, as artifact-chat
does; `useOpenArtifact` opens a page there by any of its addresses. A page is unread while Done's row for its slug is unread;
opening it marks that row read. Its view is durable UI state under `ext.done.artifacts.*`.

## Actions

- `read { id }` marks one row read; `read { all: true }` marks every row read. Both return `{ read }`, how many changed.
- `message { conversation, entry }` returns `{ text, at }`, one of the user's own messages in this project, read live.
- `settings {}` returns `{ lineage }`; `settings { lineage }` sets it in the user settings first.
