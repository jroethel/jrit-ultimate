import { CircleCheckBig } from '@lucide/solid'
import { defineWebExtension } from '@/sdk/solid'
import { SURFACE } from './items.web.ts'
import { DoneSurface, UnreadBadge } from './surface.solid.tsx'

export default defineWebExtension({
  surfaces: [
    {
      id: SURFACE,
      title: 'Done',
      icon: CircleCheckBig,
      description: 'What got done: landings, published pages, assessments and decisions',
      order: 11,
      component: DoneSurface,
      badge: UnreadBadge,
    },
  ],
  commands: [
    {
      id: 'done.open',
      title: 'Open Done',
      run: (context) => context.showSurface(SURFACE),
    },
  ],
})
