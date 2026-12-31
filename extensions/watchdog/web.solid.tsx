import { attention, defineWebExtension } from '@/sdk/solid'
import { Failure, StandingFailure } from './failure.solid.tsx'
import { Restarted } from './restarted.solid.tsx'

export default defineWebExtension({
  entries: {
    'watchdog.failure': Failure,
    'watchdog.standing-failure': attention(StandingFailure),
    'watchdog.left-out': () => null,
    'watchdog.restarted': Restarted,
  },
})
