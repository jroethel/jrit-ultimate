import { CircleDot } from '@lucide/solid'
import { defineWebExtension } from '@/sdk/solid'
import { SURFACE } from './groups.web.ts'
import { OpenBadge, OpenSurface } from './surface.solid.tsx'

export default defineWebExtension({
  surfaces: [
    {
      id: SURFACE,
      title: 'Open',
      icon: CircleDot,
      description:
        'Everything open, by who it waits on: you, a working branch, something else, parked',
      order: 10.5,
      component: OpenSurface,
      badge: OpenBadge,
    },
  ],
  commands: [
    {
      id: 'open-board.show',
      title: 'Open the Open tab',
      run: (context) => context.showSurface(SURFACE),
    },
  ],
})
