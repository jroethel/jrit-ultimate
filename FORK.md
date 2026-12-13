# What this fork carries

This fork follows upstream `HazAT/ultimate`. Its `main` took upstream's v2 tree exactly in one merge commit, and the
changes below sit on top of it. The fork's line before v2 stays readable at the tag `pre-v2`: every feature listed
here, and every one not ported yet, can be read and ported from there (`git show pre-v2:<path>`,
`git log pre-v2 -- <path>`).

Platform says where the change has an effect. "All" means the code runs the same everywhere; the reason column says
when only one platform made it necessary.

## Carried on top of upstream

| Feature                                                                                        | Platform | Why it exists                                                                                                                                                                                                                                                                                                                                                                                                | Commit                 |
| ---------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| Web build request passed in a file (`server/web.ts`, `server/web-build.ts`)                    | All      | Found on macOS: an endpoint-security agent kills `node` at launch when one argument is longer than about 1000 characters, so the web UI never built. A file is as good everywhere.                                                                                                                                                                                                                           | `964827cc`             |
| `env` block in user settings (`lib/settings.ts`, `server/harness.ts`)                          | All      | A per-machine place for environment variables the host and everything it starts inherit, such as `VITEST_MAX_WORKERS` on a machine with few performance cores.                                                                                                                                                                                                                                               | `8337f25f`             |
| spawn helper ignores EPERM from a group signal (`lib/spawn-helper.ts`)                         | macOS    | macOS answers EPERM when a group is signalled after its leader exited while a process that left the group holds its output; it surfaced as an unhandled `kill EPERM`. Linux answers ESRCH, already ignored.                                                                                                                                                                                                  | `7c67f1d9`             |
| spawn helper sends a group a second SIGKILL (`lib/spawn-helper.ts`)                            | All      | A group SIGKILL races a fork in progress: the forked child can miss it and run on.                                                                                                                                                                                                                                                                                                                           | `7c67f1d9`             |
| `extensions/upstream-sync`: daily merge of upstream into the fork                              | All      | Keeps the fork current. Inert without an `upstream` remote; each machine switches it and sets its time in its own `~/.ultimate/operations/upstream/host.json`. A range that adds a migration guide waits.                                                                                                                                                                                                    | `2bf2ca7f`, `7b02fe0e` |
| `skills/archify`, `skills/floorplan`                                                           | All      | Wrap local checkouts of two diagram tools, found at `~/ai/tools/<name>`; `ARCHIFY_HOME` or `FLOORPLAN_HOME` names another checkout when set. Without the tool the skill names the install command and stops.                                                                                                                                                                                                 | `21f53a2d`             |
| `agents/architect.md`                                                                          | All      | A design agent that cites the user's knowledge packs: one card per pack in `~/.ultimate/packs/` (or `$ULTIMATE_PACKS`); it picks the packs a task needs and opens with which it used and their as-of dates. It does nothing useful on a machine without cards.                                                                                                                                               | `832728ab`             |
| `extensions/model-gate`: `modelConcurrency`, and a rate limit holding only its provider        | All      | A provider whose limit is concurrency answers 429 on overflow, and upstream pauses the whole host on the first 429 from any provider. Requests over the cap wait in order instead; a 429 holds that provider until Play while the others run. Not fixed: a host restart during a hold spends one of Pi's 3 retries of each waiting run, and the update extension can still restart then.                     | `7b663e61`             |
| Remove on a family from a settings file names the file (`extensions/models/families.ts`)       | All      | Remove in Settings closed the editor and the family stayed when `modelFamilies.families` in a settings file defined it, because the save writes only `model-families.json`. The save now fails with the file to edit.                                                                                                                                                                                        | `b60e1982`             |
| `tester.select` puts `node_modules/.bin` on PATH (`.ultimate/settings.json`)                   | All      | The tester runs the selector through `/bin/bash` without the project's binaries on PATH, so `scripts/test.ts` failed with `spawn vitest ENOENT` and no pass was ever reused for an unrelated change.                                                                                                                                                                                                         |
| `extensions/storage-diet`: prune of tool-result images in long-concluded conversations         | All      | Screenshots and other tool images are stored as base64 in their entries and nothing removes them; on a project with much UI work they were 58% of `state.sqlite`. The `prune` action replaces them with a text line in conversations concluded longer than `storageDiet.days` (default 7), after a dry run. Nothing schedules it. The screenshot card shows the line (`extensions/browser/calls.solid.tsx`). |                        |
| `toolbench/`, `skills/promote-tool`: outside tools pinned in a manifest, installed per machine | All      | Skills that wrap someone else's repository need that repository at a known commit on each machine that uses them. `toolbench/tools.json` pins each one, `scripts/toolbench.ts` fetches what a machine lists in `~/.ultimate/operations/toolbench/host.json` into `~/ai/tools/<name>` and reports its state with `--check`; it never touches a checkout with local changes.                                   |                        |

Nothing here is specific to a Linux VM or VPS.

## Not ported yet (in `pre-v2`)

- pi-opentelemetry's declared peers resolved from the host (`server/pi-opentelemetry.ts`, `2edecbdb` at `pre-v2`;
  all platforms). Without it a configured pi-opentelemetry package fails to import its peer, the host says
  "OpenTelemetry export is off" at each start and runs on without export. A port also has to match the package by
  its real path, or it does nothing behind a symlinked Pi npm folder, as in a preview.
- Telemetry tab in System, overlay Changes tab in the definition editor, quota pace, families grouped by where they
  are set: each decided separately.

## Dropped for now, to be redesigned on v2

- **Retract** (take back a message just sent, or one of the user's later): it was built on lineage's rewind, which v2
  removed. It is in use and wanted, so it gets a new design on v2 rather than a port. The old one is
  `extensions/retract` at `pre-v2`.

## Dropped

- Dream resuming a project's automations in a new chapter: v2 has neither dream nor chapters.
- Project-level model families: v2 keeps model choices personal.
- The four-reviewer team: upstream's single `reviewer` is used.
