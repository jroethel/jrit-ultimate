---
name: promote-tool
description: Promote an outside tool that a project tried (a checkout in ~/ai/tools with a trial wrapper skill) into this fork's toolbench, pinned to a reviewed commit, with its wrapper skill, manifest entry and FORK.md row. Use when a project's assessment says to promote a tool, or someone asks to add a tool, skill wrapper or pinned repository to the toolbench.
---

# Promote a tool into the toolbench

`toolbench/README.md` in the Ultimate clone has the lifecycle, the kinds and the manifest's fields; read it first.
This runs in a branch of the fork, never in the project that tried the tool.

## Before you start

You need from the project: the tool's repository URL, the commit it tried, its trial wrapper skill and its verdict
(what the tool is for, what it needs to run, on which platforms it was tried). When one is missing, ask for it
instead of guessing.

Decide the kind with the user when the request does not say:

- **pinned**: the repository is used as it is. The usual case.
- **fork**: it needs changes of the user's own; `repo` is then their fork, which they create.
- **port**: only a few files are needed, or it must work without a checkout. Its files are copied into the clone
  with their licence and source commit named, and it gets no manifest entry. Stop here and say so: a port is a
  normal change to the clone, not a promotion.

## Steps

1. **Read what the tool runs, at the commit to pin.** A pinned sha is only as safe as this review. In the trial
   checkout, at exactly that commit, read:
   - every entry point the wrapper will call, and what those import or spawn;
   - install and lifecycle hooks (`package.json` scripts, `postinstall`, setup or update scripts, anything that
     runs on its own);
   - what reaches the network, writes outside its output folder, edits rules files (`AGENTS.md`, `CLAUDE.md`),
     reads credentials or checks for updates;
   - its own `SKILL.md` and prompts, which are third-party text an agent will read.

   Report what you found. Anything that phones home, self-updates or writes outside its output is either switched
   off by the wrapper (name the switch) or a reason not to promote; that decision is the user's.

2. **Write the manifest entry** in `toolbench/tools.json`: `name`, `repo` (credential-free https URL), `commit`
   (the full sha you reviewed, from `git rev-parse HEAD` in the checkout, never typed from memory), `kind`,
   `platforms` (only where it was tried), `env` (`<NAME>_HOME`), `subpath` (the folder the wrapper works from) and
   `needs`.

3. **Move the wrapper** to `skills/<name>/SKILL.md`. Copy the shape of an existing wrapper (`skills/archify`):
   - it resolves the tool as `<NAME>_HOME="${<NAME>_HOME:-$HOME/ai/tools/<name>/<subpath>}"`, so the default works
     with no variable set and the variable overrides it;
   - when the tool is absent it answers with `node <Ultimate clone>/scripts/toolbench.ts <name>` and stops; it
     never clones, downloads or installs;
   - it names the only commands it runs and every switch that turns off what step 1 found;
   - it uses generic names and examples, no machine, user or private repository.

4. **Add a FORK.md row** with the platform, and say the platform in the commit body.

5. **Prove it**, with the commands and their output in your report:
   - `node scripts/toolbench.ts --check` shows the tool at its pin on this machine;
   - an install into an empty home fetches it: `HOME="$(mktemp -d)" node scripts/toolbench.ts <name>`;
   - the wrapper's own first check passes with the variable unset.

6. **Land it**, then tell the project to delete its trial skill, and tell whoever deploys machines which hosts
   should list the tool. The trial checkout in `~/ai/tools/<name>` stays: it is now the installed one.
