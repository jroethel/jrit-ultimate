---
name: i-have-adhd
description: 'Shape output for a reader with ADHD: lead with the next action, number multi-step work, restate state across turns, suppress tangents, give specific time estimates, make wins visible. Invoke with /skill:i-have-adhd; stays on until "stop adhd mode".'
disable-model-invocation: true
---

# i-have-adhd

[i-have-adhd](https://github.com/ayghri/i-have-adhd) (MIT) is an output style: a ruleset that shapes every answer
so a reader with ADHD can act on it. This skill wraps a local checkout of it. It only reads the ruleset; the
package's own extension, hooks and always-on flag are not used.

## Before you start

The tool is a checkout the toolbench pins (`toolbench/tools.json` in the Ultimate clone), at
`~/ai/tools/i-have-adhd`; the ruleset is `skills/i-have-adhd/SKILL.md` in it. `I_HAVE_ADHD_HOME`, when set, names
another such folder instead (a version under test). Resolve and check it once, first:

```bash
I_HAVE_ADHD_HOME="${I_HAVE_ADHD_HOME:-$HOME/ai/tools/i-have-adhd/skills/i-have-adhd}"; test -f "$I_HAVE_ADHD_HOME/SKILL.md"
```

When the file is missing, answer that i-have-adhd is not installed on this machine and that
`node <Ultimate clone>/scripts/toolbench.ts i-have-adhd` installs it at its pinned commit (the clone is two folders
above this skill's folder; give the real path), then stop. Never clone, download or install it yourself.

## Use it

Read `$I_HAVE_ADHD_HOME/SKILL.md` whole and follow its rules for the rest of this conversation, until the reader
says "stop adhd mode" or "normal mode". Leave out its `agents/` folder, its hooks and its install notes. Where a
rule fights this harness's own instructions (cards, reports, tool use), the harness wins and the shape stays, as
the ruleset's own "A rule fights the harness" says.
