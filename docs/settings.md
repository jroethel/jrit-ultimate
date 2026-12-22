## Discovery and settings

Discovery is clone built-ins, then `~/.ultimate/`, then `<project>/.ultimate/`; later names replace earlier ones.
Enabled extensions may ship `agents/` definitions, loaded as built-ins before user and project definitions or overlays.
Disabling the extension removes its definitions too.
Skills ([Agent Skills](https://agentskills.io) folders with a `SKILL.md`, as Pi loads them) come from clone `skills/`, the
project's `.pi/skills/`, `~/.ultimate/skills/`, then, once the project is trusted, its `.agents/skills/` and
`.ultimate/skills/`; a later scope overrides an earlier skill of the same name. Every agent's
system prompt lists each skill's name, description and path after the project context, and the agent reads `SKILL.md`
when a task matches (`disable-model-invocation: true` leaves a skill out of that list; an agent definition's `skills:`
list narrows it for that agent, and the Agent card shows the result as pills). The user runs one with
`/skill:name request` in the composer or ⌘K → Run a skill: the server sends the skill's body in Pi's `<skill>` block
ahead of the request. Codemode's `ultimate.system()` lists skills with their scope, overrides and Pi's load warnings, and a skill that doesn't load is a setup issue; a read of a
`SKILL.md` shows as `skill <name>` in the transcript. Personal instructions load from `~/.ultimate/AGENTS.md`
(or `CLAUDE.md`) ahead of the project's. Pi's own `~/.pi/agent/skills/` and `~/.pi/agent/AGENTS.md` and the shared
`~/.agents/skills/` are not read: they belong to other agents, so link a skill into `~/.ultimate/skills/` to use it here.
Built-ins are on by default, including `messages` (durable agent messages, @ultimate's messages to you and the answer cards of its questions), `lineage` (branches, the project memory and compaction) and `update` (tells you when the Ultimate clone is behind `origin`, checked hourly). The ones that need something of their own ship installed but off (`defaultOff` in `shared/extension-api.ts`): `cloud` (backups; your own backup Worker), `parallel` (web tools; a Parallel API key), `tailscale` (remote access; Tailscale on this machine), `classify` (Jev typed judgments; a Jev key), `sounds` (notification sounds), `push`, `showme` (preview walkthroughs and the tester), `video` (`watch_video`; a ChatGPT/Codex login or OpenAI key) and `telemetry` (a System tab with the OpenTelemetry export status and today's model calls). A default-off built-in that an enabled extension `requires` turns on with it, unless settings name it. `recall` (project memories recalled for @ultimate's messages) is on but idle until `classify` is. Settings → Extensions turns them on. Settings layer defaults, `~/.ultimate/settings.json`, then `<project>/.ultimate/settings.json`:
`extensions.enable` and `extensions.disable` are name arrays, later layers win, and changes apply live without a
restart. User/project extension folders are on by default too; `disable` turns off any extension outside the core
tier, while a core-tier name (`onboarding`, `subagents`, `lineage`, …) is ignored with a notice. Unknown names
produce a notice. To skip onboarding on a machine whose user knows Ultimate, set `"onboarding": false` in
`~/.ultimate/settings.json` (user settings only): no Get ready, while ⌘K Get ready… stays available. Model families (⌘K Model families…, `extensions/models/README.md`) are kept per project in
`~/.ultimate/model-families.json`, with the first saved ones as the start for projects without their own; `modelFamilies` in
`~/.ultimate/settings.json` (same shape) sits under both, the user's default for every project on the machine; a
project's `.ultimate/settings.json` `modelFamilies` is the team's default: it applies over that start, and a person's own families for the project apply over it. `summaryModel` (`"provider/id[:thinking]"`; project over user; without it the
summaries family's model, by default the tiny family's `openai-codex/gpt-6-luna:low`)
pins the model for automatic titles, summaries and reply summaries. Set it in either file or with
the "Summary model…" command, and it applies to the next request. `update.channel` (`"stable"` or `"nightly"`, user
settings only, default `"stable"`) chooses whether the `update` extension tracks the latest CalVer (`vYYYY.M.PATCH`)
release tag merged into `origin/<default>` or `origin/<default>` directly; self-hosted Ultimate dev checkouts always
track `origin/<default>` (`extensions/update/README.md`). `fastModels` (`["openai-codex/<id>", …]`, or `openai/`; project over
user) runs those models on the priority tier through the `fast` extension, at a higher usage rate. `instance.model`
(`"provider/id"`, project over user, default the previews family's model, the fast family's `openai-codex/gpt-6.1-sol`; `null` turns it off) is the one model every
agent in a preview (`instance start`) runs on, fast tier included; see `extensions/instance/README.md`.
`env` (user settings only, `{ "<NAME>": "<value>" }`) sets environment variables of the host process, which the bash
tool, test runs, lander checks and previews inherit; a command's own `NAME=value` prefix still wins. For example
`{ "VITEST_MAX_WORKERS": "4" }` (Vitest's own variable, over the 8 workers both test configs name) keeps a machine with few
performance cores responsive during whole-suite runs. Read at start; a removed name leaves with the next start.
`inbox.todoChars` (a whole number, project over user, default 300) is the longest to-do text the `todo` tool and the Inbox's field accept; a longer one is refused with an error naming the setting. Notices and failed runs on the Inbox keep their whole text. Changes apply live.
`modelConcurrency` (user settings only, `{ "<provider>": <n> }`, for example `{ "zai": 4 }`) caps the model requests in flight per provider in this process; more wait in order (`extensions/model-gate/README.md`). Changes apply live.
`work.memoryMax` (bytes or a cgroup size such as `"12G"`, project over user, default 70% of RAM) caps the memory of
the bash tool (foreground and background), previews, and lander checks when the service runs with a delegated
cgroup (`Delegate=yes`, `DelegateSubgroup=core`, as `pnpm setup:machine` writes it): each process group gets its own
cgroup under `work/`, which the kernel kills as a whole when `work/` runs out, so the core keeps running. Read at start.
`remotes` (user settings only, `{ "<machine>": { "<project>": "<url>" } }`) names other machines' Ultimate instances,
for example `{ "laptop": { "my-app": "https://laptop.tail1234.ts.net:4747" } }`: codemode's `{ project }` reads and
`message {to: 'project:<name>'}` reach a project on another machine at that URL (its Tailscale Serve address; the caller's tailnet login
must be in its `tailscale.allow`). The projects rail lists every machine named there with all its running projects,
so one entry per machine is enough for the rail (`extensions/projects/README.md`). A project running on this machine answers here first unless another machine is
named; a project listed on several machines needs a `machine` (`lib/remote.ts`).
Compaction thresholds come from Pi's settings (`~/.pi/agent/settings.json`, then `<project>/.pi/settings.json`,
key `compaction`: `enabled`, `reserveTokens`, `keepRecentTokens`) over Pi Durable's defaults (reserve 16k, keep 20k,
background compaction 32k below the blocking threshold), which suit a ~200k window. `lib/compaction.ts`
(`compactionProfile`) sets values by each model's context window: windows of 500k and of 1M or more keep more
recent context and start compacting in the background earlier. `compaction.modelOverrides` in those settings files, keyed by exact `"provider/modelId"` (fields
`reserveTokens`, `keepRecentTokens`, `backgroundTokens`, `enabled`), replaces them field by field. Pi's settings files
are read when the server starts.
`hooks` (project over user, field by field) switches and words what the harness does to agents by itself: `checklist`
(`on`, `text`), `memoryLookup` (`on`), `wakeNote` (`text`), `compactionNudge` (`on`, `percent`) and `keepWarm` (`on`); its
section in Settings edits them (`extensions/hooks/README.md`). Changes apply live.
The compaction nudge (an agent that can compact itself gets a prompt above its composer at N% context, 40 by default) is the built-in
automation `compaction-nudge`; change its percent or pause it in its dialog (`extensions/automations/README.md`).
User config is independent of `ULTIMATE_HOME`. A project's `isolates.worktree` sets its checkouts' `setup` commands and, optionally, where they live (`path`) and
how they are made and removed (`add`, `remove`); see `extensions/workspaces/README.md`.
This repository's `.ultimate/settings.json` holds its isolate setup,
lander checks and preview model.

A project's `name` (for example `"My App"`) replaces its folder name in the title bar, the sidebar's project heading,
the projects rail and for other projects: the `<projects>` prompt section lists it and `message {to: 'project:<name>'}` finds
the project by it. Unset or blank, the folder name stays. The project list reads it from the project's
`project.json`, written at each start, so other projects see a new name after the project's next start.

The project list (the projects rail, ⌘K → Go to project…, `host.projects()`) is sorted by home folder. `projects.order`
(user settings only, an array of project names, for example `["api", "web"]`) puts the named projects first in that
order and the rest after them as before, so a new project does not move the ones you know. A name matches the
project's `name` (or its folder name when unset); names that match nothing are ignored. It is read on every listing.

A project can name the app it installs as and pin its port, so each project's Chrome or home-screen app keeps its own
name, icon and origin. `app.name` (for example `"Ultimate - my-app"`) is the web manifest's `name` and `short_name`
and the home-screen title; `app.icon` is a PNG path relative to the project (512×512 is best), served as the
manifest's only icon, the favicon and the apple-touch icon. Unset or unusable, each stays stock. Chrome reads them
only at install and its daily manifest update check: a new name and an icon that changes much wait for the user to
accept Chrome's update prompt. `port` (an integer) is the supervisor's port when neither `--port` nor
`ULTIMATE_PORT` is given; unlike the first free port from 4747 it is fixed, so a taken port fails the start with its
number. The supervisor reads `port` from the file directly, before the project decision applies; `app` goes through
the gated project settings like every other key.

A project's `.ultimate/` applies only once it is chosen: its `extensions/`, the project `extensions` settings layer,
`agents/`, and `skills/` load only when the project decision is local. Decisions are kept per project path with Pi's
`ProjectTrustStore` in `~/.ultimate/trust.json`, and a linked git worktree shares its main checkout's; undecided behaves like global and is reported in system info
(`project.decision`). Every `.ultimate/settings.json` key (`defaultSurface`, `isolates`, …) goes through the gated
`host.projectSettings()`. The `manager` extension's section in Settings makes and changes the choice live, and the setup status item reports it while undecided. Resources you add to a
project's `.ultimate/` stay unloaded until that project is local; tests seed the decision in their temporary home.

### Scope check

`pnpm scope-check` (`scripts/scope-check.ts`; `~/.ultimate/bin/ultimate-scope-check` runs it from `~/create/jrit-ultimate`) is
read-only and prints problems as `<check> <project>: <what> -> <what to do>`, or `ok: no problems` with exit 0; any problem exits 1.
With no arguments it checks every project with saved families plus the clone: unknown families, unparsable layers, models no
provider lists, models a running Ultimate on this machine doesn't list or has no login for (switched-off ones excepted), duplicate aliases, frozen copies and shadowed overrides of agents, uncommitted project agents and routes that point
nowhere. `--host <ssh> [--agents <dir>] [--exclude a.md,b.md] [--clone <path under home>]` reads a host over one ssh
connection and lists every agent whose model or thinking would change if `<dir>` (default `~/.ultimate/agents`) were synced
there, and an `old-clone` when the host's clone predates family orders or its `off` list.
`--snapshot <file>` records, for every project on this machine with a running Ultimate, each agent's model and thinking as that
host resolves them (`subagents.definitions`), the main agent and the features that run on a family, with the host's clone sha,
generation and whether it runs core older than its clone. `--against <file>` reads them again and prints only what changed,
grouped by project, plus every host that is down or stale; it exits 1 when anything did. Take a snapshot before a family or agent
migration and compare after it, instead of trusting a dry run.
