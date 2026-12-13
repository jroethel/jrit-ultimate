/** Model gate in the browser: each capped or held provider's requests running and waiting. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'
import type { ProviderLoad } from '../../shared/protocol.ts'

/** One provider: requests in flight, requests waiting for a slot, its cap, and `held` while a rate limit holds it. */
export type { ProviderLoad }

/** No arguments → each provider that has a cap, is held, or has requests running or waiting. */
export const LoadAction = actionRef<null, Record<string, ProviderLoad>>('model-gate', 'load')
