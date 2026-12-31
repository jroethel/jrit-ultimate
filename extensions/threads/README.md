A thread is an exact fork of a conversation with full history, for taking one question or idea further without
interrupting it. Only `@ultimate` and standing agents (`label: 'agent'`) can start new threads; coordinators,
`@lander`, subagents and threads cannot, while already-existing threads remain openable.

**Starting one.** The sticky **Start conversations in a thread** toggle above the composer (`Tab` switches it) stays
selected across sends and posts each message as the first message of a new thread, forked after the shown
conversation's last finished answer (`start {source, text, images?}`); an entry's **Thread** action forks after that
entry instead (`at`). `start` rejects sources whose metadata `label` is not `'agent'`. The source does not react. The
thread keeps the source's agent document
as of the fork (definition, tools), so its first request starts with the source's last request byte for byte and the
provider's prompt cache hits. Model and thinking level are the source's current ones, as its model chip shows them and as
its family (`models.family`, forked current) names them: a model picked after the fork point runs the thread too, at
the cost of that cache. Its `conversations.thread` document (`Thread` in
conversations' `api.ts`) names its `source`, fork point `at`, the `root` it acts for, and a `summary` of the source before the fork that the summary model writes in the background (`threads.summary`) for
the thread's start card, alongside a short `feature` tag persisted into `OverviewDoc` and seeded onto branches started
from the thread so thread cards, sidebar rows and branches share the same tag and hue.

**Without the history.** `start {about: {title, text}}` starts a thread about one thing, such as a published page
(artifact-chat's side chat): a `pi.reset` before the start note leaves the source's history out, while the agent, tools,
model, notes and ending stay those of any thread. Its first message is `text` followed by `about.text`. The start note
says what it does not know and how to look it up, its start card says so in place of a summary, and the source shows
`about <title>` under the message.

**What it is told.** A `threads.start` note right after the inherited history tells the agent it is now a thread of
its source and what that means; it comes after the shared prefix, so the cache still hits. @ultimate's definition
(`agents/ultimate.md`, "Threads") says how to work in one: brainstorm there, ask before starting a coordinator unless
the user said to, steer it from the thread, never relay to main by message.

**What it can do.** Everything its source can: a thread of @ultimate settles questions, writes memory, keeps to-dos,
messages other projects and starts branches, because those checks compare the conversation's `root`. Branches it
starts belong to it: their reports reach the thread while it is open. **Conclude** closes the thread; its branches
report to its source from then on (`starterOf` and `board.route` follow a concluded thread to its source at report
time), and a branch's own input does not reopen it. The panel's **X** only hides the panel: a running answer carries
on, and the thread stays in the sidebar.

**Notes in the source.** The source gets a one-line `threads.note` per event, placed without waking it: a thread
started, it started a branch, a branch of it landed, it ended. They are the breadcrumbs main reads to know what its
threads are doing; the full story is in the thread.

**UI.** The source's transcript shows "N replies · title" under the entry a thread forked from ("replying…" while it
works, "· ended" once ended); it opens the thread in the right panel (`threads` panel, a sheet on a phone), with its
own transcript and composer and a header naming the thread and its source, with **End** and an X that
only hides it. An entry's **Thread** action opens the panel on a draft forked there: the message it replies to on top (`ThreadAnchor`, rendered like the source's
transcript, fetched from history when not loaded; a tool result shows the message that called it), a "0 replies"
divider, and the composer (`ComposerRedirect` with its own draft key); sending starts the thread. On an entry that
already has a thread it opens that one. A thread forked from an entry (`threads.start` with `replyTo`) starts with the
collapsed "Thread context" strip (`ThreadStartCard` in messages: the summary of the source before the fork, the system
prompt, project memory and the context at start, with a Source button), then the same anchor, then a live "N replies"
divider above its first message, an ordinary user turn. A thread started from the composer (without `replyTo`) shows
only the strip above its first message. Threads get no fork line. The sidebar lists open threads under their source's
row (`UnderRow`); an ended thread leaves it. **End** also shows in place of a row's `#id` on hover and keyboard focus, and always on touch.
It concludes the thread (`end.solid.tsx`): at once when idle; otherwise the sidebar's `ConcludeDialog` first names what
would stop or be lost: a running answer, subagents, background work, a preview it started, an open goal (goal's `open`),
unanswered questions for the user, or unlanded work. Its panel then closes, and its "· ended" line in the source still
opens it. `threads.note` entries render as one quiet line each in the source. Which thread or draft is open is kept per
source in UI state (`ext.threads.open`, `ext.threads.draft`).
