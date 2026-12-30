Every environment variable Ultimate reads, its value and where that value comes from, with editing for the ones a person may change.

A section in Settings (⌘K **Environment…**). Each row names the variable, says in plain words what it
does and who reads it, and shows the value the running process sees and where it came from: your
env settings, the environment that started Ultimate, or the default.

Groups:

- **You can change these** — values a person may set, saved to the `env` block of
  `~/.ultimate/settings.json` (`lib/settings.ts` `userEnv`, applied by the harness at start), so the
  bash tool, test runs, lander checks and previews inherit them. A save applies from the next start;
  the row says so while the running value is still the old one. **Add a name** covers anything the
  inventory does not describe yet (the number of test workers, a lander knob).
- **Read where Ultimate starts** — person-settable, but read by the supervisor or installer before
  settings apply (`ULTIMATE_HOME`, `ULTIMATE_PORT`, `ULTIMATE_CLONE`, …), so the panel shows them
  read-only.
- **Secrets** — `ULTIMATE_CLOUD_TOKEN` and `ULTIMATE_CLOUD_SNAPSHOT_KEY`: set or not set, never a
  value, and the set action refuses them so they stay in the Secrets panel.
- **Set by Ultimate itself** — the plumbing the supervisor, previews and tools inject
  (`ULTIMATE_GENERATION`, `ULTIMATE_INSTANCE_OWNER`, …), folded away and read-only.

The inventory lives in `inventory.ts`; a new variable in the codebase gets a row there. The scope
layers of model families do not fit these values: `env` is user settings only and read at start
(`docs/settings.md`), so the panel writes that one layer and points the rest at where they are read.
In a preview the section shows the preview's own process and home; changes there are thrown away
with it.

Server actions: `view` (no arguments → every row), `set` (`{ name, value }`; `null` removes).
`set` refuses secrets, harness-set and start-read names and malformed names or values, and records
the write as a `ui.changed` event.
