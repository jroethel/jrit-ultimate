/**
 * Tailscale in the browser: whether this server is published on the user's tailnet, and the action that tries again
 * after fixing what blocked it. Browser-safe.
 */
import { actionRef } from '../../shared/extension-api.ts'

/** The publication state, the tailnet `url` once ready, and a `hint` when something blocks it. */
export type Status = {
  state:
    | 'disabled'
    | 'starting'
    | 'ready'
    | 'not-installed'
    | 'not-running'
    | 'not-operator'
    | 'https-disabled'
    | 'port-conflict'
    | 'error'
  url?: string
  /** The tailnet logins allowed in (`tailscale.allow` in settings, by default the tailnet's owner). */
  allow: string[]
  /** The login of the machine's owner (`Self.UserID` in `tailscale status --json`), once status lists it. */
  owner?: string
  hint?: string
  /** Set while the CLI fails and it keeps serving the registration a status read verified at this time (ISO). */
  verifiedAt?: string
}

/** No arguments → this server's publication status. */
export const StatusAction = actionRef<null, Status>('tailscale', 'status')
/** No arguments → the status reached after starting the publication again; a ready one stays as it is. */
export const RetryAction = actionRef<null, Status>('tailscale', 'retry')
