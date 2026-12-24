---
name: old-database-check
description: Boot the current commit on a paused copy of a real old Ultimate database inside a sandbox, and prove a supervised restart or run a command against it. Use for any server, preview or measurement on copied real data, and before submitting a change to crash recovery, replay or report delivery.
---

# Check a change on an old database

A copied database still names live checkouts by absolute path, and startup work such as releasing concluded worktrees
runs even while paused. So copied data only ever opens in a sandbox: `run.sh`'s on Linux, `mac.sh`'s on macOS ([below](#on-macos)); never
with `instance start`, `pnpm start` or any other server.

Commit first (only `HEAD` is tested), then name a backup, never the live `state.sqlite`:

```bash
.ultimate/skills/old-database-check/run.sh ~/.ultimate/projects/<home>/backups/pre-swap-<time>.sqlite
```

It copies the backup, pauses the copy, boots a private clone under the supervisor, restarts it and ends with
`restart proven` and exit code 0. That means: paused before and after the restart, every event handler caught up, and,
once the core has stopped cleanly, the same pending tasks, two start events and no other new entry, and an unchanged
source. A change that is meant to write entries on open fails here; read the kinds it names.

A command after the backup runs in the same sandbox instead of the restart, against `http://127.0.0.1:4799`, from the
clone and with the state in `/check/state`:

```bash
.ultimate/skills/old-database-check/run.sh <backup> node my-check.ts
```

- **Inside** there is `/usr`, Node and one scratch folder (`/check`, the only writable place besides an in-memory
  `/tmp`), its own processes, and a network with nothing but loopback. No home, project, login, socket or model is
  reachable. `inside.sh` checks this first and refuses to start anything when it does not hold.
- **Output** goes to whoever reads the terminal: print ids, kinds and counts, never contents.
- **Cleanup** is automatic on success, failure, Ctrl+C and TERM. Only a `kill -9` of `run.sh` or a power loss leaves the
  folder it printed first as `scratch:`. Remove that one folder, never a pattern: others may be running. This does
  nothing while any process of its run is alive:

  ```bash
  D=/var/tmp/ultimate-old-db-<its suffix>
  flock -n "$D/lock" rm -rf "$D" || echo "still in use"
  ```

- **Limits:** Linux with bubblewrap only; on a Mac use `mac.sh`. If the sandbox does not start, stop and report it.
  Model calls, logins and anything else that needs a network cannot be tested here: use a fresh preview.

## On macOS

`bwrap`, `flock` and `/proc` do not exist there, so `run.sh` cannot run. `mac.sh` serves the same paused copy from a
private clone under macOS's `sandbox-exec`, and proves nothing by itself:

```bash
.ultimate/skills/old-database-check/mac.sh ~/.ultimate/projects/<home>/backups/pre-swap-<time>.sqlite
```

Run it in the background. Once the log it names says `supervisor: Ultimate: http`, check these yourself:

```bash
U=http://127.0.0.1:4799
post() { curl -s -m 300 -H 'content-type: application/json' -H "origin: $U" -d "$2" "$U$1"; }
post /api/extensions/pause/actions/state '{"args":null}'   # must say "paused":true; if not, stop it at once
post /api/restart '{"force":true}'                         # then wait for the log's next `supervisor: ready`
sqlite3 -readonly <scratch>/state/state.sqlite "select id, json_extract(record, '$.kind') from entries order by id desc limit 20"
```

After the restart it must still be paused, and the only new entries are one `event.ultimate.started` per start. Stop it
with Ctrl+C or `kill <pid of mac.sh>`; it removes its scratch folder.

It is weaker than `run.sh`: the sandbox shares this Mac's processes and system services, and can read files outside the
folders it blocks (Ultimate's, Pi's, Claude's and SSH's). It cannot itself write outside its scratch folder, signal other
processes, reach the internet, start apps, or connect to a local port that was already open when it started. A port that
an Ultimate opens later, as its core does on a restart, is not blocked.
