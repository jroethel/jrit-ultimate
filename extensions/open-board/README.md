Open: a board of everything still open, grouped by who it waits on, each card linking to its conversation, card or to-do.

## Groups

The tab sits between Inbox and Done (`order: 10.5`). It derives everything from documents other extensions already
keep (messages, goals, the inbox's to-dos and provided items, conversations and their overview, the lander queue and
results, the pause's parked runs, armed automations) and stores nothing.

- **You:** open cards (a branch with an open card shows here, linked to the card), other extensions' Inbox items
  such as the upstream sync, and the user's to-dos.
- **Goals** (while the goal extension is on): each open goal of any conversation, with its criteria (met, open,
  blocked), its tasks and the branch each task links, with that branch's state from the other groups (or
  `concluded`). A branch's own goal that a task links is drawn inside that task, not as a goal of its own: in full
  while it is open, as one folded line with its outcome once it ended, under an open parent goal and under a finished
  one. Only an open branch goal whose parent goal has ended stands alone, and says which goal it was a step of. Goals
  of concluded conversations sort last. Below, both folded, newest first and ten at a time: **Finished**, the ended
  goals of the user's own conversations (@ultimate's, a thread's, any that no other conversation started), and
  **Branch work**, the ended goals of branches and subagents that no task links. Every ended goal is in exactly one of
  the three places. A goal the app ended because its branch was concluded says **landed** or **not landed** instead of
  a count: the branch has a landing in the worktree index (`ultimate.workspaces`) or a `landed` row in Done. "Not
  landed" covers this repository only, which its tooltip says: a branch closed after delivering elsewhere (a page, home files) also reads "not landed". The column reads every conversation's `goal` document through the `goals` action (`server.ts`),
  polled every 20 s while the tab is open. Each goal folds to its title and met count (a lone goal starts open); inside
  it, **Criteria** (met/total, folded at first) and **Phases** (the goal's tasks, by status) fold on their own. The
  folds are kept per goal in durable UI state (`ext.open-board.opened`). A long item shows two lines; a click opens
  it in full.
- **Working:** each open branch that is running, or whose subagents or background work are, with its latest
  activity line and its running subagents under it.
- **Waiting on something else:** a branch in the lander queue, one with an armed timer, one whose report waits for
  its starter to be free, an idle branch (a guess: whoever got its last message), and the last one-way message to
  another project that nothing came back from yet (a guess).
- **To-dos:** @ultimate's open to-dos, shown as written.
- **Parked:** runs the pause holds, and to-dos whose text says PARKED or ON HOLD (a guess from the text).

An open branch is one that is not concluded and has not landed since its last input. A state the app records is
drawn with a solid outline; a guess is dashed and italic, prefixed `~`, with its reason on the card.

## Asking about an item

A criterion or a phase shows a small question control on hover or focus. It opens a popup at the item with the text
box focused; **Send** or the keys the user chose for sending send, and Escape closes it. The question goes to the goal's own conversation as
the user's message, queued behind a running turn, starting `About goal <n>, criterion <n>:` with the item quoted.
The item then links to that conversation for the answer (`ext.open-board.asked`). This is the only write the tab
makes.

## Column widths

Every column's right edge drags it between 176 and 720 px; double-click resets it. Widths are kept per column in
durable UI state (`ext.open-board.widths`), capped at the board's width on a narrow screen, and the board scrolls
sideways when the columns outgrow it.

A card opens its conversation, or its item in the Inbox; @ultimate's to-dos open the Inbox's to-do filter.
