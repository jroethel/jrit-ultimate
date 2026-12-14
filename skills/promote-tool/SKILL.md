---
name: promote-tool
description: Promote an outside tool that a project tried and assessed (the assess-tool skill's verdict) into this fork. It decides where the tool goes (a pinned repository with a wrapper skill, or a skill, agent definition or extension copied into the clone), lands it with its FORK.md row and hands deployment on. Use when a project's assessment says to promote a tool, or someone asks to add a tool, skill wrapper, agent, extension or pinned repository to the fork.
---

# Promote a tool into the toolbench

`toolbench/README.md` in the Ultimate clone has the lifecycle, the kinds and the manifest's fields; read it first.
This runs in a branch of the fork, never in the project that tried the tool.

## Before you start

You need from the project the `assess-tool` skill's verdict (what it tried, by commit, package version or app
version, what it is for, what it runs and needs, the platforms it was tried on), its trial folder
(`<project>/.ultimate/trials/<name>`) when there is one, and its wrapper skill: the trial wrapper, or the working
wrapper of whichever project already has one. An app has no trial folder to ask for. When something the kind needs
is missing, ask for it instead of guessing.

## Placement

Decide where the tool goes, with the user when the verdict does not say:

| Kind       | When                                                             | Where it goes                                                                     |
| ---------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **pinned** | The repository is used as it is. The usual case.                 | Wrapper in `skills/<name>`, an entry in `toolbench/tools.json`                    |
| **fork**   | It needs changes of the user's own.                              | The same; `repo` is their fork, which they create                                 |
| **app**    | An installed application or CLI with no repository to pin.       | Skill in `skills/<name>`, an `app` entry in `toolbench/tools.json`                |
| **port**   | Only a few files are needed, or it must work without a checkout. | Copied into the clone: `skills/<name>`, `agents/<name>.md` or `extensions/<name>` |
| **core**   | Every machine should have it, on by default.                     | Ported like a port; an earlier `tools.json` entry is deleted                      |

A port or a core tool gets no manifest entry and no checkout: in the steps below, step 1 still applies to every
file copied, steps 2 and 3 are replaced by the copy, and step 5 by the project's checks.

- The commit body names each copied file's source repository, commit and licence; a licence that does not allow
  the copy stops the promotion.
- A skill or agent definition is rewritten to this repository's conventions (generic names, no third-party
  instructions an agent would follow unread).
- An extension follows the `write-extension` skill and is listed in FORK.md as fork-only.

A tool that installs another way (an npm package, a binary release) has no kind yet: stop and report what the
manifest and the installer would need, instead of fitting it into one of these. An app that is not pinned can
drift across hosts: `--check` shows each host's version; say so in the report rather than pinning it.

## Steps

1. **Read what the tool runs, at the commit to pin.** A pinned sha is only as safe as this review. In the project's
   trial checkout, at exactly that commit, read:
   - every entry point the wrapper will call, and what those import or spawn;
   - install and lifecycle hooks (`package.json` scripts, `postinstall`, setup or update scripts, anything that
     runs on its own);
   - what reaches the network, writes outside its output folder, edits rules files (`AGENTS.md`, `CLAUDE.md`),
     reads credentials or checks for updates;
   - its own `SKILL.md` and prompts, which are third-party text an agent will read.

   Report what you found. Anything that phones home, self-updates or writes outside its output is either switched
   off by the wrapper (name the switch) or a reason not to promote; that decision is the user's. An app's updates
   from a vendor the user chose are recorded as accepted, not switched off.

2. **Write the manifest entry** in `toolbench/tools.json`: `name`, `repo` (credential-free https URL), `commit`
   (the full sha you reviewed, from `git rev-parse HEAD` in the checkout, never typed from memory), `kind`,
   `platforms` (only where it was tried), `env` (`<NAME>_HOME`), `subpath` (the folder the wrapper works from) and
   `needs`. When `needs` differs by platform, write each with its platform in the text (`"Node 22 (linux)"`).

3. **Move the wrapper** to `skills/<name>/SKILL.md`. Copy the shape of an existing wrapper (`skills/archify`):
   - it resolves the tool as `<NAME>_HOME="${<NAME>_HOME:-$HOME/ai/tools/<name>/<subpath>}"`, so the default works
     with no variable set and the variable overrides it;
   - when the tool is absent it answers with `node <Ultimate clone>/scripts/toolbench.ts <name>` and stops; it
     never clones, downloads or installs;
   - it names the only commands it runs and every switch that turns off what step 1 found;
   - it uses generic names and examples, no machine, user or private repository.

4. **Add a FORK.md row** with the platform, and say the platform in the commit body.

5. **Prove it**, with the commands and their output in your report:
   - `node scripts/toolbench.ts <name>` installs it into `~/ai/tools/<name>` on this machine, and `--check` then
     shows it at its pin;
   - an install into an empty home fetches it: `HOME="$(mktemp -d)" node scripts/toolbench.ts <name>`;
   - the wrapper's own first check passes with the variable unset.

6. **Land it**, then end your report with two requests for @ultimate to send, filled in:
   - to the project that tried it: "`<name>` is promoted at `<landed sha>`. Delete `.ultimate/trials/<name>` and
     `.ultimate/skills/<name>`; the fork's `skills/<name>` replaces the wrapper."
   - to whatever deploys machines, for a pinned or forked tool: "List `<name>` in
     `~/.ultimate/operations/toolbench/host.json` on `<hosts>`, then run `node scripts/toolbench.ts` in each
     host's clone after it is updated to `<landed sha>`. It needs: `<needs>`. Platforms: `<platforms>`."
     Which hosts is the user's choice; ask when the verdict does not say. A port needs no request: it arrives
     with the clone. For an app, the request is to every project that had its own wrapper: "Delete your copy of
     the `<name>` wrapper; keep installing the app as you do."
