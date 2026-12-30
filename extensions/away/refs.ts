/** Away in the browser: when the user was last here and the absences they have not acknowledged. Browser-safe. */
import { actionRef, docRef } from '../../shared/extension-api.ts'

/** One absence, from the last sign of the user to the next, epoch ms. */
export type Absence = { from: number; to: number }

/**
 * `seen` is the user's last sign on any device, `absences` the ones the card covers, oldest first, and `gotIt` when they
 * acknowledged it; absent while they have not. All epoch ms.
 */
export type AwayState = { seen?: number; absences: Absence[]; gotIt?: number }

/** The state on conversation 1. */
export const AwayDoc = docRef<AwayState>('away')

/** No arguments → `null`: the user is here now. Ignored unless a person's page calls it. */
export const HereAction = actionRef<null, null>('away', 'here')

/** `{ to }` → `null`: acknowledge the absences that ended at or before `to`; a later one stays on the card. */
export const GotItAction = actionRef<{ to: number }, null>('away', 'gotIt')
