/** Telemetry in the browser: what this host exports over OpenTelemetry, and today's model calls. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'

/** Model calls and their tokens and dollars, summed. */
export type Usage = {
  calls: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cost: number
}

/**
 * `export` is off (with the reason it failed to start, if any) or on to `receiver` (host and port only) as `service`;
 * content is never exported by the host. `models` and `conversations` sum the traced model calls since `since` (ISO),
 * most expensive first; calls recorded before cost was traced count as $0.
 */
export type Telemetry = {
  export: { on: false; error?: string } | { on: true; receiver: string; service: string }
  since: string
  models: (Usage & { model: string })[]
  conversations: (Usage & { conversation?: ConversationId })[]
}

/** `{ since }` (ISO; the browser's local midnight) → the export status and the model calls since then. */
export const TelemetryAction = actionRef<{ since: string }, Telemetry>('telemetry', 'telemetry')
