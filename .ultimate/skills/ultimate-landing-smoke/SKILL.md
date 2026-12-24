---
name: ultimate-landing-smoke
description: 'Check the running Ultimate host after a landing card arrives, before reporting the landing as live: the clone is on the landed sha and clean, the host restarted when the card says `restarts the host` and is healthy afterwards, and one read proves the landed behaviour. Use after every landing on this repository, by @ultimate or any agent reporting one.'
---

# Smoke-check a landing

This instance self-hosts on `main` from its own checkout, so the landing card is one line,
`#<id> <title> landed as <sha> on main · pushed · restarts the host`, then its divergence. It says what was merged; it
does not prove the host runs it. Read it back, then report only what you
read back: the sha, the errors, the models, the proof.

## Steps

1. **Clone:** the host clone is on the card's sha and clean (`git log --oneline -1`, `git status --short`).
2. **Restart:** a card with `restarts the host` restarts it by itself after the landing's `pnpm install`;
   everything else reloads on its own. Check the generation went up; report a missing restart.
3. **Health, after any restart:** the build generation went up and left no facet out, no extension has a load
   error, Claude Code is logged in with its models, and your own model in `pi.agent` is the one you expect.
   After every landing, restart or not: the status line's setup issues are unchanged or gone.
4. **Feature proof:** one read that shows the landed behaviour itself: the file on `main`, a document, an action's
   result, the served bundle, a screenshot. Never the card's word alone. A landing that changes Settings is shown with
   `screenshot` of `/?surface=settings&section=<id>` (`agents`, `models`, …), which opens Settings on that section.

## One snippet

Run it in codemode after any restart; it returns steps 1 and 3 as one small object. Add the feature proof by hand.

```js
const sh = async (command) => {
  const { output, exitCode } = await tools.bash({ command })
  if (exitCode !== 0) throw new Error(`${command} exited ${exitCode}: ${output}`)
  return output.trim()
}
const sys = await ultimate.system()
const clone = await sh(`cd ${sys.code.ultimateRoot} && git log --oneline -1 && git status --short`)
const claudeCode = JSON.parse(
  await sh(
    `curl -s ${sys.process.url}/api/models | jq -c '{configured: (.providers[] | select(.id=="claude-code") | .status.configured), models: [.models[] | select(.provider=="claude-code")] | length}'`,
  ),
)
const ext = await ultimate.extensions()
return {
  clone,
  build: {
    generation: sys.build.generation,
    at: sys.build.at,
    error: sys.build.error,
    left: sys.build.left,
  },
  extensionErrors: ext.filter((e) => e.server?.error).map((e) => `${e.name}: ${e.server.error}`),
  claudeCode,
  model: (await ultimate.doc('pi.agent')).model,
}
```

`ultimate.system()` gives the host's clone (`code.ultimateRoot`) and URL (`process.url`). `/api/models` is large;
keep it in `jq`, out of your context.

## Who checks

@ultimate checks a landing itself, with the steps above. When the landing changes something the user sees (a
`.solid.tsx` file, CSS, a card, a page, a Settings section), a helper checks it instead; a trial of ten landings
showed that a second pair of eyes finds visual flaws there and adds little elsewhere.

1. Record the clone's `git status -sb`, HEAD and the shasums of both `settings.json` files (project and user).
2. Start an isolated branch on family `fast` with the landing card word for word, the entry id of the branch's report
   (never your retelling), the screens to look at, and these rules:
   - Read-only: no edits, commits, settings, to-dos, restarts or subagents. Never `cd` into the live clone, use `git -C`.
   - Screenshots of each changed screen at desktop and phone width. Never open the user's conversations in a browser:
     it marks them as seen.
   - Save every raw output and screenshot in `~/.ultimate/scratch/landing-checks/<sha>/`, output only with this skill's
     `save.sh`; a codemode result goes through its stdin form from inside the script, never retyped.
   - Report at most three lines: live or not, the proof, anything wrong or not checked. Each claim names its file.
3. Open its raw files and every screenshot, not only the report. Compare the clone and both settings files with step 1
   and look for new Inbox notices. Then conclude the helper and report the landing.

## Report

The landed sha, whether it restarted and why, the health line (`generation`, extension errors, Claude Code models,
own model), the feature proof, and anything unverified named as such. If one call can prove a line you would report as
not tried, make the call first. In the browser, wait for something only the new version shows.
