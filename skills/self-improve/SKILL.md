---
name: self-improve
description: Run a self-improvement pass over @ultimate's and the branches' conversations since the last pass, and propose harness and memory changes as an assessment. Use when your branch prompt names the self-improve skill (the compaction prompt offers one) or the user asks for a self-improvement pass.
---

# Self-improvement pass

Ultimate reads back over its own recent work to learn from it. You build nothing: you send @ultimate one assessment,
and approved proposals become their own branches or `remember` calls.

## Since when

Find the newest earlier conversation titled "Self-improvement" in codemode `ultimate.conversations()`, other than
yours; read from its start. Without one, read the last 14 days.

## What to read, cheapest first

- @ultimate's handoff in your prompt: start from it.
- `memory` (the index, then the memories the findings touch).
- `ultimate.conversations()` in that window: titles, owners, concluded or not. Open single conversations with
  `ultimate.entries(id)` only where something points at them.
- The user's own words, read whole: what they typed, their card notes and their answers. Their corrections are mostly
  questions and card notes, which a phrase search misses. Typed messages carry `data.device`; system inputs of the
  same kind don't:

  ```js
  const since = Date.parse('<window start>')
  const kinds = ['pi.user', 'board.message', 'board.answered']
  const seen = new Map()
  for (const c of await ultimate.conversations()) {
    if (c.inputAt < since) continue
    for (const x of await ultimate.entries(c.id, { kinds, limit: 500, full: true })) {
      const msg = x.model?.[0]
      if (seen.has(x.id) || !(msg?.timestamp >= since)) continue
      if (!x.data?.device && x.data?.from !== 'user' && x.kind !== 'board.answered') continue
      const text = String(msg.content).replace(/\s+/g, ' ').slice(0, 300)
      seen.set(x.id, `#${c.id}/${x.id} ${x.kind}: ${text}`)
    }
  }
  return [...seen.values()].join('\n')
  ```

  A branch's entries include its parent's history up to the branch point, so the map keeps each entry once.

- Whether the last pass's rules held: from its report and the user's answers to it, list what it applied (commits on
  the target branch whose `Ultimate-Conversation` trailer names it or a branch it proposed, and its memory changes).
  For each, find the situations it covers since then (`ultimate.search()`, or a filter over the entries above) and
  mark it held or broke, with `#conversation/entry`.
- `ultimate.search()` for `watchdog.failure` cards, failed or rejected landings, and repeated nudges.
- `git log` on the project's target branch for reverts and fix-ups of recent landings.

Read conversation history and project memory yourself. Keep codemode output small: filter in the script and return
conclusions, not dumps. Use parallel `scout`s only for independent questions about files or git history (one question
each). The built-in `scout` has `read` and `bash`, not `codemode` or `memory`.

## Report

Send @ultimate the usual assessment shape:

1. One line: what this pass found overall.
2. Last pass's rules: one line each, held or broke, with `#conversation/entry`.
3. Findings, most important first, each with its evidence (`#conversation/entry`, a commit or `path:line`) and how
   often it happened.
4. Proposals, one per change: a slug, a one-line title, what changes (a prompt, an agent definition, a skill, an
   extension), size (S/M/L) and risk. Prefer deleting or tightening over adding.
5. Memory changes as add, update and delete ops, each with its reason and evidence.
6. A `Decisions:` block: one numbered line per proposal (`1. **slug:** (a) do it; (b) skip.`), then `My picks: …`.

Say what you could not check. List checks @ultimate can run itself separately; it runs them before sending the card.
