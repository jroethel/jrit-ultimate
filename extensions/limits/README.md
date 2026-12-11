Shows how much of your Claude Code, Codex and GLM Coding Plan subscription limits is used, in one status-line chip with a popover per subscription.

## How it works

- **Claude Code:** every Claude Code answer already carries Claude Code's rate-limit reading (the `claude-code.rate-limit` diagnostic, its `unifiedWindows`). An `afterResponse` hook keeps the newest one; nothing extra is requested.
- **Codex:** after a Codex answer, and once when the host opens, it reads `chatgpt.com/backend-api/wham/usage` with the ChatGPT login, as the Codex CLI does, at most every 10 minutes. The token is used in memory only. A failed read keeps the last windows and notes the error.
- **GLM Coding Plan (Z.AI):** after a `zai` answer, and once when the host opens, it reads Z.AI's quota endpoint (`api.z.ai/api/monitor/usage/quota/limit`) with the provider's API key, the same way and at most every 10 minutes (`zaiAskedAt`). Each `CREDIT_LIMIT` entry is one window, told apart by its `unit` and `number`: 3 and 5 is `five_hour`, 6 and 1 is `seven_day`; other entries are left out. `level` is the plan. This is the shape a credits-based Pro plan answered with on 2026-12-11; Z.AI's own plugin describes older plans differently (`TOKENS_LIMIT`, `TIME_LIMIT`), which read as `unexpected response` here.
- Readings live in the `limits.state` document on conversation 1, so every open page updates at once. Nothing polls on a timer; a crash loses at most one reading, which the next answer takes again.

## Pace

Where a window will be at its reset at the current burn rate (`pace.shared.ts`). The window's length comes from its name (`five_hour` 5 h, `seven_day…` 7 d; others have no pace). The rate is the last hour of samples when they span at least 15 minutes, else the window's average since it opened. No pace before 20 % of the window has elapsed, while under 50 % of it is used (such a window is quiet everywhere: no pace line, no chip warning, no word to agents), past its reset, or without a reset time. None either when an old reading's projection says 100 % was already hit: the reading cannot tell whether it was. It gives the share at reset (`projected`), when 100 % is hit if that is before the reset (`hitsAt`) and the multiple of the current rate that would end exactly at 100 % (`headroom`).

Samples are kept per provider and window in `limits.state` (`samples`): at most one per 5 minutes, the last hour, dropped when the window's reset time changes. They are written with each reading; a document without them still reads.

## The chip

`statusline.right`, behind ⋯ on a phone. The number is the highest share used across every open window of every subscription (past-reset windows and the overage window are left out). The tone comes from pace: error when a window is limited, warning when a window would hit 100 % more than 30 minutes before it resets, otherwise neutral whatever the share: reaching 100 % inside the last 30 minutes is the aim. No chip until a reading exists; it dims once every reading is older than 6 hours. The popover lists each subscription with its plan and the age of its reading, and each window (weekly first, then five hours) as a bar with its reset time and a pace line (`on pace for 92% at reset · 1.2× headroom`, or `hits 100% at 14:20 · resets 15:00`; a headroom of 10 or more shows as `10×+`). Claude's `seven_day_overage_included` shows as `Weekly · overage included`, without pace.

The Telemetry tab's **Plans** card shows the same sections (`Plans` in `ui.solid.tsx`) while `limits` is on.

The Claude and OpenAI marks are from Simple Icons (CC0).

## What agents see

Nothing, until the user turns on **Tell agents the pace** in the popover (`tellAgents` in `limits.state`, the user-only `set` action; off at first, so pacing can be watched before it steers anything). While on, an agent that can start subagents gets a note with its next input (`limits.note`, a `beforeInput` hook, not a prompt section, so the prompt cache is untouched) whenever the lines changed since it was last told: one line per subscription with a fresh reading (under 6 hours old), each window with pace as `under pace` (projected under 70 % at reset), `on pace`, `over pace` (hits 100 % more than 30 minutes before the reset) or `limited`, for example `claude-code: 5-hour over pace`, followed by what to do about it (`RULE` in `server.ts`: the rule travels with the note, so the off switch leaves no rule text in any prompt). A fork carries what its parent was last told (`limits.told` forks `current`), so it also gets the retraction. It uses the window's average rate, not the samples, and names a band rather than a number, so notes are rare. When no window is left to name, or the switch goes off, an agent that was told gets one note saying the earlier ones no longer apply. No code holds or reroutes a request: a full quota on these plans is refused by the provider until its reset, not billed.
