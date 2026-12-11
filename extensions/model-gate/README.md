Caps how many model requests run at once per provider, so a provider whose limit is concurrency (the GLM Coding Plan allows about 5 in flight per account) gets requests in turn instead of 429s.

## Setting

`modelConcurrency` in `~/.ultimate/settings.json`: `{ "<provider>": <whole number ≥ 1> }`, for example `{ "zai": 4 }`. Providers not named have no cap. Changes apply live. An invalid value caps nothing and leaves a notice naming the fix. The cap is per Ultimate process: several Ultimates on one account each need their share.

## How it works

- The core's model gate (`server/model-gate.ts`) admits every model request, the agents' and extensions' alike, in `guardToolArguments` (`server/tool-arguments.ts`), before the stall timer starts, so waiting never counts as a stalled stream.
- A request over the cap waits in order; the next one takes a freed slot. One aborted while it waits ends `aborted` and never reaches the provider.
- A waiting request lives in memory inside its generation's `request` phase. A restart while it waits counts as an interrupted attempt: Pi retries it after its backoff, spending one of its retries.
- The `pause` extension holds a rate-limited provider through the same gate: its requests wait until Play while other providers keep running.

## UI

`statusline.right`: while a provider has requests in flight, a chip such as `zai 4/4 · 2 waiting` (amber while requests wait or the provider is held); its popover lists each provider. The chip polls the `load` action.
