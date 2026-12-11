Shows how much of your Claude Code, Codex and GLM Coding Plan subscription limits is used, in one status-line chip with a popover per subscription.

## How it works

- **Claude Code:** every Claude Code answer already carries Claude Code's rate-limit reading (the `claude-code.rate-limit` diagnostic, its `unifiedWindows`). An `afterResponse` hook keeps the newest one; nothing extra is requested.
- **Codex:** after a Codex answer, and once when the host opens, it reads `chatgpt.com/backend-api/wham/usage` with the ChatGPT login, as the Codex CLI does, at most every 10 minutes. The token is used in memory only. A failed read keeps the last windows and notes the error.
- **GLM Coding Plan (Z.AI):** after a `zai` answer, and once when the host opens, it reads Z.AI's quota endpoint (`api.z.ai/api/monitor/usage/quota/limit`) with the provider's API key, the same way and at most every 10 minutes (`zaiAskedAt`). Each `CREDIT_LIMIT` entry is one window, told apart by its `unit` and `number`: 3 and 5 is `five_hour`, 6 and 1 is `seven_day`; other entries are left out. `level` is the plan. This is the shape a credits-based Pro plan answered with on 2026-12-11; Z.AI's own plugin describes older plans differently (`TOKENS_LIMIT`, `TIME_LIMIT`), which read as `unexpected response` here.
- Readings live in the `limits.state` document on conversation 1, so every open page updates at once. Nothing polls on a timer; a crash loses at most one reading, which the next answer takes again.

## Pace

Where a window will be at its reset at the current burn rate (`pace.shared.ts`). The window's length comes from its name (`five_hour` 5 h, `seven_day…` 7 d; others have no pace). The rate is the last hour of samples when they span at least 15 minutes, else the window's average since it opened. No pace before 10 % of the window has elapsed, past its reset, or without a reset time. None either when an old reading's projection says 100 % was already hit: the reading cannot tell whether it was. It gives the share at reset (`projected`), when 100 % is hit if that is before the reset (`hitsAt`) and the multiple of the current rate that would end exactly at 100 % (`headroom`).

Samples are kept per provider and window in `limits.state` (`samples`): at most one per 5 minutes, the last hour, dropped when the window's reset time changes. They are written with each reading; a document without them still reads.

## The chip

`statusline.right`, behind ⋯ on a phone. The number is the highest share used across every open window of every subscription (past-reset windows and the overage window are left out). The tone comes from pace: error when a window is limited, warning when a window would hit 100 % more than 30 minutes before it resets, otherwise neutral whatever the share: reaching 100 % inside the last 30 minutes is the aim. No chip until a reading exists; it dims once every reading is older than 6 hours. The popover lists each subscription with its plan and the age of its reading, and each window (weekly first, then five hours) as a bar with its reset time and a pace line (`on pace for 44% at reset · 3.7× headroom`, or `hits 100% at 14:20 · resets 15:00`; a headroom of 10 or more shows as `10×+`). Claude's `seven_day_overage_included` shows as `Weekly · overage included`, without pace.

The Telemetry tab's **Plans** card shows the same sections (`Plans` in `ui.solid.tsx`) while `limits` is on.

The Claude and OpenAI marks are from Simple Icons (CC0).

## What agents see

Agents that can start subagents get a `<plan_pace>` prompt section: one line per subscription with a fresh reading (under 6 hours old), each window as `under pace` (projected under 70 % at reset), `on pace`, `over pace` (hits 100 % more than 30 minutes before the reset) or `limited`; a window past its reset and the overage window are left out, for example `claude-code: weekly under pace, 5-hour on pace`. It uses the window's average rate, not the samples, and names a band rather than a number, so the prompt changes only when a band does and the prompt cache survives ordinary readings. What to do about it is in the `ultimate` and `coordinator` definitions ("Plan pace"); no code holds or reroutes a request.
