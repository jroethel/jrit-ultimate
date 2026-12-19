Move an Inbox to-do to another project's Ultimate in one step, and start it there with your comment, without asking either @ultimate to relay it.

## What the user does

A to-do in the Inbox gets **Move…** beside Done and the Ask buttons (through the Inbox's `TodoActions` point). The
dialog lists the other running projects from Projects' list, one row per project and machine (an offline machine's
rows are disabled). **Start it now** opens a comment box: the comment goes along with the move as one prompt. The
button reads **Move to <project>** or **Move & start in <project>**. After the move the dialog says where it went
(`Moved to Deploy Kit as #41`) and offers **Open <project> ↗** in a new tab: its @ultimate when started, else its
Inbox at the new to-do. A failure shows in the dialog, and the to-do stays here.

## What happens

`move { id, project, machine?, comment? }`, from a person's page only (an agent's call is refused):

1. Locates the project as cross-project messages do (`lib/remote.ts`: this machine's running instances, then the
   `remotes` in user settings; a project on several machines needs `machine`).
2. Posts the target's core `inbox/add` with the same text and owner, under the key
   `todo-move:<this project>@<this machine>:<id>`, so a retry adds it once. The target needs no extension.
3. Only after the target answered: ticks the to-do here, writes a `todo-move.note` to @ultimate (read with its next
   input; no run starts), and emits `todo-move.moved` (`TodoMoved`), from which Done files a `moved` row
   (`To-do #12 → deploy-kit #41`, linking to the target's Inbox).
4. With a comment: opens the target's @ultimate and submits
   `About newly moved to-do #41 (from <this project> #12): <comment>` with the person source, so it arrives as the
   user's own message. A failure here leaves the move done and says so in the dialog (`startError`).

Across machines the target admits the call only when this machine's tailnet login is in its `tailscale.allow`; it
fails with that message otherwise, and the to-do stays here.
