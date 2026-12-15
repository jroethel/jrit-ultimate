# Toolbench

The toolbench is the set of outside tools this fork's skills and extensions lean on, and the rules for how a tool
gets here. All of it is in files of the fork's own that upstream does not have, so its merges never meet them.

- `tools.json`: one entry per tool that lives outside the clone, with the commit it is pinned to.
- `scripts/toolbench.ts` (the installer; it sits with the repository's other scripts, where the type check reaches it): puts the tools a machine lists into `~/ai/tools/<name>` at their pins, and reports their state.

## Lifecycle

| Step    | Who                             | What happens                                                                                                                                                                     |
| ------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trial   | The project that needs the tool | The `assess-tool` skill: what it reads and runs in that project's `.ultimate/trials/<name>` and an untracked trial skill in its `.ultimate/skills/`. Nothing leaves the project. |
| Assess  | The same project                | A verdict the user picks on a card: drop it, keep it local (the wrapper stays, the trial folder may go), or promote it.                                                          |
| Promote | A branch in this fork           | The `promote-tool` skill: decide where the tool goes, read what it runs, pin it in `tools.json` and move the wrapper to `skills/<name>`, or copy it into the clone.              |
| Deploy  | Whatever sets up a machine      | The machine's tool list names the tool; the installer fetches it at its pin.                                                                                                     |
| Core    | A branch in this fork           | The tool is ported into the clone and its `tools.json` entry is deleted.                                                                                                         |

## The five kinds

| Kind                 | Where it lives                                                 | Its version              | How a machine gets it | Per-machine choice                  |
| -------------------- | -------------------------------------------------------------- | ------------------------ | --------------------- | ----------------------------------- |
| Pinned repo, wrapped | Wrapper in `skills/<name>`; checkout in `~/ai/tools/<name>`    | `commit` in `tools.json` | The installer         | The machine's tool list             |
| Fork of a repo       | The same; `repo` is the owner's fork, `kind` is `fork`         | `commit` in `tools.json` | The installer         | The machine's tool list             |
| Installed app        | Installed by the vendor's installer; skill in `skills/<name>`  | The vendor's             | The machine's setup   | The machine's tool list             |
| Port                 | Files in the clone (`skills/`, `agents/`, `extensions/<name>`) | The clone's own commit   | With the clone        | `extensions.disable` for extensions |
| Core                 | The clone, on by default                                       | The clone's own commit   | With the clone        | None                                |

A tool that is not promoted lives only in the project that tried it. `~/ai/tools` holds promoted tools alone, put
there by the installer.

A wrapper skill is listed on every machine, also where its tool is absent: there it answers with the install
command and stops. It never clones by itself.

## `tools.json`

```json
{
  "name": "my-tool",
  "repo": "https://github.com/someone/my-tool",
  "commit": "<full 40-character sha>",
  "kind": "pinned",
  "platforms": ["darwin", "linux"],
  "env": "MY_TOOL_HOME",
  "subpath": "packages/cli",
  "needs": ["Node 18 or later"]
}
```

- `commit` is always a full sha, never a branch or tag: those move.
- `kind` is `pinned` (someone else's repository) or `fork` (the owner's fork of one).
- `platforms` are Node's `process.platform` values; the installer skips a tool elsewhere.
- `subpath` is the folder inside the checkout the wrapper works from, and `env` the variable that overrides it.
- `needs` is what must already be on the machine; the installer prints it and installs none of it.
- `assets` (optional) holds release files the tool needs beside its checkout, such as a prebuilt binary, keyed by
  `<platform>-<arch>` (Node's `process.platform` and `process.arch`): `{"url", "sha256", "path"}`. The installer
  downloads the file for this machine at install time, writes it to `path` inside the checkout only when its sha256
  matches, and makes it executable; `path` must be ignored by the tool's own `.gitignore` so the checkout stays
  clean. `--check` reports a missing asset or one that fails its checksum, and the installer fetches it again. Take
  the sha256 from the tool's own pinned checksum file when it has one, never from a file published beside the asset.

An installed app (kind `app`) is an application or CLI the toolbench never clones or installs:

```json
{
  "name": "my-app",
  "kind": "app",
  "platforms": ["darwin", "linux"],
  "detect": "my-app version",
  "install": {
    "darwin": "the vendor's app",
    "linux": "the vendor's install command"
  }
}
```

- `detect` is run (split on spaces, no shell); its first output line is the version, and a missing command means
  absent.
- `install` holds one hint per platform. The installer and `--repin` only print it; `--check` shows it when the app
  is absent.

## A machine's tool list

Each machine names the tools it wants in `~/.ultimate/operations/toolbench/host.json`, a file outside the
repository:

```json
{ "tools": ["my-tool"] }
```

Without the file the machine wants none: the installer installs nothing, and `--check` still reports every tool.

## The installer

Run from the clone:

```bash
node scripts/toolbench.ts            # install every listed tool that is absent
node scripts/toolbench.ts my-tool    # add my-tool to this machine's list, then the same
node scripts/toolbench.ts --repin    # also move clean checkouts at another commit to their pin
node scripts/toolbench.ts --check    # print each tool's state; changes nothing
```

`--check` prints one line per tool in `tools.json`: its state (absent, at the pin, at another commit, has local
changes, is not a git checkout), the pin, whether this machine lists it, its path and the command that fixes it.
An app's line says present with its version, or absent with its install hint.
It exits 1 when a listed tool is not at its pin or a listed app is absent, and so does an install that had to leave one alone.

The installer never touches a checkout with local changes, and moves one sitting at another commit only with
`--repin`. Otherwise it says what it found and the command that would fix it.

## Wrapper paths and testing a new version

A wrapper finds its tool at the fixed default `~/ai/tools/<name>/<subpath>`, with no variable set. The variable
named in `env` overrides that when set:

```bash
MY_TOOL_HOME="${MY_TOOL_HOME:-$HOME/ai/tools/my-tool/packages/cli}"
```

To try a new version, clone it somewhere else (not into `~/ai/tools/<name>`, which the installer owns) and point
the variable at it, in the shell or under `env` in `~/.ultimate/settings.json` (read at the next start). Remove
the variable when done.

## Bumping a pin

1. Try the new commit through the override variable, as above.
2. Read what changed between the two commits in what the tool runs (`git diff <old>..<new>`): a pin is only as
   safe as that review.
3. Change `commit` in `tools.json`, and the wrapper when the tool's commands changed. Land it like any commit.
4. On each machine: `node scripts/toolbench.ts --repin`.

## `tools.sh` and this manifest

Two installers stay, with one rule:

- `~/.ultimate/tools.sh` (a script of the person's own home setup, not part of this repository) installs personal CLIs and login-adjacent tools: what a person uses at a prompt, on every
  machine of theirs.
- `tools.json` holds what a wrapper skill or extension of this fork needs to run, chosen per machine.

A tool belongs in exactly one of them.

## What a deployment tool needs

It needs no knowledge of any single tool:

- a tool list per host, written to that host's `~/.ultimate/operations/toolbench/host.json`;
- one step that runs `node scripts/toolbench.ts` in the host's clone after the clone is updated (add `--repin`
  when hosts should follow pin bumps unattended);
- `node scripts/toolbench.ts --check` for its status view: one line per tool, exit code 1 when a listed tool is
  not at its pin.
