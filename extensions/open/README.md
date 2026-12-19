Open: a read-only board of everything still open, grouped by who it waits on, each card linking to its conversation, card or to-do.

## Groups

The tab sits between Inbox and Done (`order: 10.5`). It derives everything from documents other extensions already
keep (messages, goals, the inbox's to-dos and provided items, conversations and their overview, the lander queue and
results, the pause's parked runs, armed automations) and stores nothing.

- **You:** open cards (a branch with an open card shows here, linked to the card), other extensions' Inbox items
  such as the upstream sync, and the user's to-dos.
- **Goals** (while the goal extension is on): each open goal of any conversation, with its criteria (met, open,
  blocked), its tasks and the branch each task links, with that branch's state from the other groups (or
  `concluded`). A branch's own goal that a task of an open goal links is drawn inside that task, not as a goal of its
  own; a branch goal whose parent goal has ended stands alone and says which goal it was a step of. Goals of
  concluded conversations sort last. **Finished**, folded: ended goals newest first with their outcome and summary,
  ten at a time. The column reads every conversation's `goal` document through the `goals` action (`server.ts`),
  polled every 20 s while the tab is open.
- **Working:** each open branch that is running, or whose subagents or background work are, with its latest
  activity line and its running subagents under it.
- **Waiting on something else:** a branch in the lander queue, one with an armed timer, one whose report waits for
  its starter to be free, an idle branch (a guess: whoever got its last message), and the last one-way message to
  another project that nothing came back from yet (a guess).
- **To-dos:** @ultimate's open to-dos, shown as written.
- **Parked:** runs the pause holds, and to-dos whose text says PARKED or ON HOLD (a guess from the text).

An open branch is one that is not concluded and has not landed since its last input. A state the app records is
drawn with a solid outline; a guess is dashed and italic, prefixed `~`, with its reason on the card.

A card opens its conversation, or its item in the Inbox; @ultimate's to-dos open the Inbox's to-do filter.
