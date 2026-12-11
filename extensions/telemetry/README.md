A **Telemetry** tab on the System surface: whether this host exports OpenTelemetry, where to, and today's model calls with their tokens and cost. Optional and off by default; turn it on with `"extensions": { "enable": ["telemetry"] }`.

## Export

Ultimate exports through [pi-opentelemetry](https://github.com/akshatagarwl/pi-opentelemetry) when Pi has it installed (`pi install npm:pi-opentelemetry`) and it has an endpoint (`~/.pi/agent/pi-opentelemetry.json` or `PI_OTEL_ENDPOINT`); `server/pi-opentelemetry.ts` starts it. The card shows on or off, the receiver's host and port (never its path or headers), the service name (`ultimate`) and content, which the host never exports. When export failed to start, it shows why. Health reads "not reported": pi-opentelemetry does not hand its export failures to a host yet.

## Plans

While `limits` is on, a card between Export and Today shows each subscription's usage windows with their pace, the same sections as the status-line popover (`Plans` from the limits extension). Before any reading it says so.

## Today

The model calls in `trace.sqlite` since the browser's local midnight, summed per model or per conversation (`by model`, `by conversation`, kept in UI state `ext.telemetry.group`), most expensive first: calls, input (without cache), output, cache reads, cache writes and dollars. A model call's row records its usage and `cost` (Pi's `usage.cost.total`: the provider's, else the model table's price) when it finishes; failed calls count with no tokens. On a subscription the cost is notional. The trace keeps 7 days; longer spend history is not this tab's job. pi-opentelemetry exports the same Pi usage, but its `gen_ai.usage.input_tokens` includes cache reads and writes, so a receiver shows a larger input than this table.

Action (contract in `refs.ts`): `telemetry { since }` → `{ export, since, models, conversations }`. The tab polls it every 5 s while System is on screen.
