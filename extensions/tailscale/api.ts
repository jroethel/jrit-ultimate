/**
 * Tailscale: publishes this server on the user's tailnet over HTTPS. Other extensions read where it is reachable.
 */
import { defineApi } from '../../shared/extension-api.ts'
import type { Status } from './refs.ts'

export type { Status }

/** What the `tailscale` service gives other extensions: this server's status, `url` once it is published. */
export interface TailscaleService {
  /** This server's current publication status; read `url` for its tailnet address. */
  status(): Status
  /**
   * Serves `http://127.0.0.1:<localPort>` on the tailnet under registry key `key` (an absolute path that stays on disk,
   * so startup cleanup keeps its entry), on the same HTTPS port every time; this process becomes its owner. `verify`
   * admits a request's headers only for a login in `tailscale.allow`, as for Ultimate itself. Throws with the reason and
   * its fix when Tailscale is not ready or the port is held by another mapping.
   */
  publish(
    key: string,
    localPort: number,
  ): Promise<{
    url: string
    verify(request: { headers: Record<string, string | string[] | undefined> }): Promise<boolean>
  }>
}
/** Tailnet publication; `want` it, since tailscale is optional. */
export const TailscaleApi = defineApi<TailscaleService>()('tailscale')
