Merges the upstream Ultimate repository into this fork once a day, runs the lander's checks, pushes the merge to the fork and fast-forwards the clone.

## When it runs

On by default. Every 30 s a pass runs in the Ultimate whose project is the clone itself (`host.ultimateRoot`, or
host.json `project`): several Ultimate servers can run from one clone, and only that one syncs; the others stay
inactive. Never in a preview, and only while the clone has an `upstream` remote: a clone without one
(an ordinary install) never sees it do anything. Each machine has `~/.ultimate/operations/upstream/host.json`,
read on every pass:

```json
{ "enabled": true, "at": "01:00", "project": "/path/to/the/clone" }
```

A missing file or key means on, `01:00` and the clone. `"enabled": false` stops the sync on that machine from the
next pass; the panel's "On this machine" switch and daily time write it. The same folder keeps the state:
`status.json`, `memory.json`, the scratch worktree `merge/`, the flags `check`, `approve`, `skip` the actions leave
for the next pass, and `restarted`.

## The daily check

At `at` in `timeZone` it fetches `upstream` and `origin` and picks a target on `upstream/durable` by `freshness`:
`latest` (newest), `quiet` (newest once upstream has not pushed for 3 h, else hourly retries), `24h` (default) or
`48h` (newest first-parent commit at least that old). A failed fetch retries `fetchRetries` times (default 3),
`fetchRetryDelay` seconds apart (default 3600), carrying an approve along; only a fetch that fails every retry is
refused. A fetch of a GitHub origin retries over the other transport (SSH ↔ HTTPS). `durable` is upstream's branch for
this app (`UPSTREAM_BRANCH` in `sync.ts`), since its `main` may become a project that shares no history with the fork;
when the branch is gone or shares no history, the check is `refused` and says so.

With `autoMerge` off (default) a new range is reported once and waits for Merge or Skip. On Merge (or with
`autoMerge` on) it merges in the scratch worktree and runs the lander's checks there: `pnpm install
--frozen-lockfile --prefer-offline`, `pnpm check`, `pnpm test:affected` (one retry), with `ULTIMATE_LANDER_BASE` set
to the clone's HEAD. Then it pushes the merge to `origin/<branch>` (non-force, retried once over the other
transport) and only after a successful push fast-forwards the clone, comparing and moving it under the lander's
[landing lock](../workspaces/README.md#landing-lock); checks, the scratch merge and the push run outside it. A landing
that holds the lock makes it wait; after two minutes the pass ends with a notice and later passes try the fast-forward
again, the merge kept. When that landing moved the clone, the sync leaves it there with the merge on origin; with
`lander.push`, origin refuses the landing's push and the lander integrates the merge on its retry. When the push fails:

- origin already holds the target (another machine merged it): the state is `current`, the merge is dropped and the
  clone is left for the `update` extension to fast-forward;
- origin is unreachable: the state is `merged`, not pushed yet; the push is retried every minute, then the clone
  fast-forwards, and @ultimate hears `upstream-sync pushed:`;
- origin is reachable but refuses the push (a hook, permissions, a branch that moved without the target): `failed`,
  with git's message; Merge again retries.

When another landing moves the clone during the checks (or while a conflict waits), the pass merges the clone's new
HEAD into the merge in the scratch worktree, keeping a committed conflict resolution, and runs the checks again; the
panel shows "moved to …; merging it and checking again" and nothing reaches the Inbox. Only a conflict with the new
HEAD (`conflict`, its files named), a failed check, a clone reset away from the merge's base or a move after three
re-merges in one pass ends in a state that waits on the user. The merge lands with the clone's latest HEAD as its first parent.

The push sends the merge commit, so a clone ahead of origin is pushed together with the merge, as the lander's own
push does.

A range that adds a `migrations/*.md` guide (the gate the `update` extension has for its own fast-forward) is
reported as pending with the guides named, also with `autoMerge` on, and after its merge the host never restarts by
itself: the guide's steps come before the switch, so @ultimate works through them with the user first.

Nothing lands on a conflict or a failed check. A conflict waits in the scratch worktree to be resolved, committed
and approved. The coordinator makes and checks the same merge in its own worktree first: the commit in the scratch
worktree comes last, because Land resolved merge appears with it. While a conflicted merge waits there (`conflict`, or `failed` after its checks), the daily check,
Check now, auto-merge and a refusal leave it in place; only approve or skip moves on, and Merge again runs the
checks on the committed resolution again. Uncommitted edits in the worktree fail the landing before the checks. A
host restarted during the checks turns `checking` into `failed` (Merge again), back into `conflict` (approve again),
or `merged` with the push still owed. With `autoRestart` on, a merge that changed the core or
the installed packages restarts the host that runs the sync once: when the clone holds the merge, it installs the
packages still owed, then restarts. A failed install leaves the host running, with a notice.

## Preferences

`upstreamSync` in `~/.ultimate/settings.json`, shared by the user's machines: `autoMerge` (false), `autoRestart`
(false), `freshness` (`24h`), `timeZone` (`America/New_York`), `fetchRetries` (3), `fetchRetryDelay` (3600),
`branch` (`main`, the clone's own branch and its push target on origin) and `checks`
(`[{ command, timeout, retry? }]`, default the lander's).

## Messages to @ultimate

A result the user should hear arrives in @ultimate's conversation as an input starting `upstream-sync
pending|merged|pushed|conflict|failed|refused|current:`, with one line on how to handle it. Each is sent once
(its request id is the state, target and check time).

## Panel, Inbox item and actions

The Upstream sync panel (⌘K "Upstream sync…") has the machine switch and daily time, the shared switches,
freshness, fetch retries, the last check and Merge / Skip / Check now. A sync that waits on the user is an Inbox
item keyed `upstream-sync:<target>:<state>` (`pending`, `checking`, `failed`, `conflict`, or `merged` with a
restart owed). Actions, also for agents: `state`, `set {autoMerge?, autoRestart?, freshness?, fetchRetries?,
fetchRetryDelay?}`, `host {enabled?, at?}`, `check`, `approve`, `skip`. `state` also says `inactive`, why this
process runs no passes, and in `conflict` `resolved`, whether the scratch merge is committed without conflict markers.
