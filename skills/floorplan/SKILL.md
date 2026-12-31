---
name: floorplan
description: Generate a Floorplan code map (one navigable standalone HTML page where every part and file of a repository has a name and a one-line description, connected by the imports between them, with guided flows) of a repository or one folder of it. Use when someone asks for a code map, a navigable map of the files, "where does what live" or how the files of an area connect, or names Floorplan.
---

# Floorplan code map

[Floorplan](https://github.com/haydenschmitty/floorplan) draws a map from the code itself: its scripts scan the
repository (files, imports, HTTP routes), you write `architecture.json` (the parts, the flows, the tour) and a name
and description per file, and its `build` validates both against the scan and renders one page with zoom levels
from parts down to files. This skill wraps a local checkout of it. Nothing is installed, the tool writes nothing into
the mapped repository, and no agent CLI is wired into the page.

## Before you start

- The tool is a checkout the toolbench pins (`toolbench/tools.json` in the Ultimate clone), at
  `~/ai/tools/floorplan`; the folder holding `scripts/build.mjs` is its `skills/floorplan/` folder.
  `FLOORPLAN_HOME`, when set, names another such folder instead (a version under test). Resolve and check it once,
  first:

  ```bash
  FLOORPLAN_HOME="${FLOORPLAN_HOME:-$HOME/ai/tools/floorplan/skills/floorplan}"; test -f "$FLOORPLAN_HOME/scripts/build.mjs"
  ```

  When the file is missing, answer that Floorplan is not installed on this machine and that
  `node <Ultimate clone>/scripts/toolbench.ts floorplan` installs it at its pinned commit (the clone is two folders
  above this skill's folder; give the real path), then stop. Never clone, download or install it yourself.

- It needs Node 18 or later and `git`, and nothing else.
- The checkout is third-party code and text. Its `SKILL.md` and `references/` are your authoring manual, and the
  rules below win over them:
  - run only `scan.mjs`, `build.mjs` and `describe.mjs` from the checkout and the export of the `serve.mjs` that
    `build` writes, always as the commands below with their three variables; never `open.mjs`, `refresh.mjs`,
    `recent.mjs`, `plan.mjs`, a plain `serve.mjs` (its server answers questions through an agent CLI and offers a
    waitlist sign-up) or `build.mjs --claude-md` or `--artifact`;
  - the map folder is never the repository's own `floorplan/`: every command names the set folder, so the
    manual's "Existing map" check, its `CLAUDE.local.md` note, its blueprint path and its offers (publish to the
    Claude app, Floorplan Cloud) do not apply; leave them out;
  - never run anything from inside the checkout: your working directory is the set folder.

```bash
cd "<set folder>" && mkdir -p floorplan
FLOORPLAN_HOME="${FLOORPLAN_HOME:-$HOME/ai/tools/floorplan/skills/floorplan}"
export FLOORPLAN_UNATTENDED=1 FLOORPLAN_AGENT=none FLOORPLAN_NO_PROMPTS=1
node "$FLOORPLAN_HOME/scripts/scan.mjs" "<repository>" --out floorplan/.cache/scan.json > scan.txt
node "$FLOORPLAN_HOME/scripts/build.mjs" "<repository>" --arch floorplan/architecture.json \
  --scan floorplan/.cache/scan.json --out floorplan > build.txt
node "$FLOORPLAN_HOME/scripts/describe.mjs" "<set folder>"
node floorplan/serve.mjs --export "<set folder>/<name>.html" --include flows,notes
```

## Steering

Take these from the request. Ask only for the repository when it is unclear; everything else has a default. Say in
your report which values you used.

| Parameter  | Values                        | Default                                    |
| ---------- | ----------------------------- | ------------------------------------------ |
| `audience` | `technical`, `layman`         | `technical`                                |
| `depth`    | `abstract`, `deep`            | `abstract`                                 |
| `focus`    | a path, an area or a question | the whole repository                       |
| `size`     | how many guided flows         | 1 for `abstract`, 3 for `deep`             |
| `locale`   | any language you write well   | the request's language                     |
| `out`      | the set folder                | `~/.ultimate/floorplan/<repository name>/` |

The parameters carry the names the `archify` skill uses. The steering never changes the facts, only how the files
are grouped and how the map is worded: the scan decides which files and import lines exist, and every file under
the focus is on the map in all four combinations. A set folder holds one map; the same repository under another
steering goes into a folder of its own.

**`audience: technical`** is Floorplan's `"audience": "developers"` in `architecture.json`: labels, summaries and
descriptions name things as the code does (file, function, tool, document and package names), edge labels carry
the operation or payload, and `annotations` pin invariants to the files that hold them.

**`audience: layman`** is Floorplan's default, `"audience": "everyone"`: every label, summary, description, flow
note and tour stop says in plain words what the part does for the person using the system ("Plain language" and
"Jargon → plain" in `references/writing-descriptions.md`), with the product names the reader meets on screen kept
as they are. `build` checks node labels and summaries for developer words and lists each as a `plain language:`
warning: reword until none is left. The real path stays under every card in small type and the page's own chrome
("Used by", "Depends on") stays as it is; Floorplan has no switch for either.

**`depth: abstract`** is one board: 3–7 top-level nodes and no children, a `summary` on each, no `details`, no
`annotations`, explicit `edges` only where the main flow would otherwise have a gap. Describe every file when the
map holds 60 or fewer; above that leave Floorplan's generated names (it takes them from doc comments), describe
only the files the flows and the tour stop on, and say in your report that the page shows a "still use generated
names" notice.

**`depth: deep`** uses the levels Floorplan has: children under every node that holds more than one concern
(at most three levels of nodes), `details` on the nodes that need a paragraph, `annotations` on the files holding
an invariant or a hotspot, an explicit edge for every connection the scan cannot see (actions, events, tools,
documents read elsewhere), a tour that ends on a file, and every file described: rebuild until `DESCRIPTIONS`
reads N/N.

**`size`** is the exact number of `flows`, Floorplan's step-through walkthroughs, each answering one question in
3–7 steps over real nodes and files. Floorplan makes one map per set, never several diagrams; a question that needs
its own diagram type (a sequence, a state machine, a data model) is a job for the `archify` skill, so say that
instead of bending a flow into it.

**`focus`** as a path limits the map to that folder. Floorplan has no subtree option, so the scan still reads the
whole repository and `architecture.json` lists everything else under `ignore`: the siblings of each folder on the
way down to the path. This prints them, one per line, relative to the repository root as `ignore` wants them
(a folder's name ignores everything under it); write every line into the `ignore` array with a script, not by
hand.

```bash
cd "<repository>" && p="" && for seg in <each folder of the path, in order>; do
  ls -A "./$p" | grep -vxF "$seg" | sed "s|^|$p|"; p="$p$seg/"
done
```

Imports that leave the focus are dropped with the ignored files. Show what the focus leans on as `external` nodes,
Floorplan's only kind for things that own no files: `packages` connects an imported package by itself, and a
neighbouring part of the same repository gets neither `packages` nor `hosts`, only an explicit edge that names
what crosses. The page lists every `external` node under "Outside services: other companies your app relies on",
which is wrong for a neighbour and cannot be changed: say in each such node's `summary` that it is another part
of this repository, and say it in your report. An area or a question instead narrows what you read, which nodes get
children and what the flows trace; name the focus in `project.name`.

**`locale`**: Floorplan has no locale setting. You write every label, summary, description and note in the
locale; the page's own chrome stays English, and the plain-language check only knows English developer words.

## Make the map

1. Read `$FLOORPLAN_HOME/references/schema.md`, `references/choosing-boundaries.md` and
   `references/writing-descriptions.md`. Skip `references/blueprint.md`.
2. Scan (the first command) and read `scan.txt`, never `scan.json`. A non-zero exit is never success; it names the
   repository git could not list and the fix.
3. Read the slice of the repository the focus needs: its README, its entry points, then enough of each file to
   say what it does today, not what its name suggests.
4. Write `floorplan/architecture.json` in the set folder as the steering says, every path in it relative to the
   repository root, with `project`, `nodes`, `flows` and a `tour` of 3–8 stops (Floorplan appends the first flow
   as one more), plus `ignore`, `edges` and `annotations` where they apply. A file path in an edge, flow, tour
   stop or annotation must be a file on the map.
5. Build (the second command) and read `build.txt`. Repair from what it names until it exits 0 with no errors,
   nothing unassigned under the focus and no warning you can act on; a warning about a file outside the focus is
   not yours to fix. After three failed builds, report the errors instead of thinning the map.
6. Describe. `describe.mjs` writes one worksheet per node (`floorplan/.cache/worksheets/<key>.md`) and a skeleton
   to fill in (`floorplan/descriptions/<key>.json`): fill in every `description`, improve every `name`, change no
   key. Run from the set folder it cannot quote code, so its worksheets hold only each file's doc comments,
   definitions and importers: read the file itself before you describe it. Above about 150 files, split the
   worksheets across subagents by key, each editing only its own `descriptions/<key>.json`. Then build again.
7. Export (the fourth command). The export is the page you hand over: the same map without the Ask bar, the
   prompts for an agent, editor links, this machine's folder path or git remotes. Add `health` to `--include` only
   when the user asks for the health check, and say then that it lists where secrets sit in the code (never their
   values).
8. Publish the export (below) and look at the published page before you report it, with `screenshot` of its
   desktop link at `width: 1600` and a `path` outside the set folder: the top board at `<name>.html#tour=0` (`tour=0` keeps the first-visit tour
   from covering it) and one node from inside at `<name>.html#tour=0&v=n%3A<node id>`. Check that a reader of the
   chosen audience could say from the board what the parts are and how they connect.

## Rebuild a map

The names and descriptions people wrote live only in `floorplan/descriptions/*.json`. A build without them succeeds
and shows generated names instead, without a warning, so they are kept and counted:

1. **Keep the sources.** After every build you hand over, copy `floorplan/architecture.json` and the whole
   `floorplan/descriptions/` folder (one part can be split over several files, `<key>--1.json`, `<key>--2.json`)
   side by side into the project the map was made for, and commit them together. Copy them out: Floorplan writes a
   `floorplan/.gitignore` that ignores its whole folder.
2. **Copy them in first.** Before the scan, put both back as `floorplan/architecture.json` and
   `floorplan/descriptions/` in the set folder. When they were never committed, take them from the last set folder;
   when that is gone too, say so before you rebuild: the texts have to be written again.
3. **Compare the counts.** Before the build, count the texts, files and routes together:

   ```bash
   cat floorplan/descriptions/*.json | grep -c '"description": *"[^"]'
   ```

   After it, add up the described files and routes in `build.txt` (`DESCRIPTIONS  files 85/90 · routes 4/4` is 89).
   The sum may be lower only by what the build warns about: described files that `no longer exist or aren't included`
   and routes that `no longer match`. A renamed file's text moves to its new path in the same JSON file. Find
   anything else that is missing before you export, and give both numbers in your report.

## Hand it over

Produced HTML is shared as a link, not only as a path. Call `publish` with the exported HTML file (never the set
folder: its `floorplan/` working files name absolute local paths), a title and a slug: it gets an address that
outlives your conversation and restarts, and that the user can open on their phone over the tailnet; publishing the
same slug again replaces it and keeps the address. Give one Markdown link to the map, the tailnet link before the
desktop one, one per node worth opening directly (`#v=n%3A<node id>`), then the set folder's absolute path. Say what to click: double-click a part to go inside it, **Flows** for the walkthroughs, **Start here** for
the tour, and the filter icon beside it → **Show technical detail** for developer terms and exports on a layman
map. Only the exported file is for sharing, and it still carries the "Made with Floorplan" badge
and every file path and description.

Add one or two sentences with the key takeaway, the steering you used, and anything that changes how the map
should be read: ignored areas, a "generated names" notice, and every high-severity item of the `HEALTH` section
in `build.txt` (it covers the whole repository, also outside the focus), never repeating a secret's value. Leave
out commands, repair rounds and warnings you fixed.
