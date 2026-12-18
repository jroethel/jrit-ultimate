import { CircleCheckBig, Library } from '@lucide/solid'
import { defineWebExtension } from '@/sdk/solid'
import { ARTIFACTS } from './artifacts.web.ts'
import { ArtifactsSurface } from './artifacts.solid.tsx'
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
    {
      id: ARTIFACTS,
      title: 'Artifacts',
      icon: Library,
      description: 'Published pages in every scope: global, local and project',
      order: 12,
      component: ArtifactsSurface,
    },
  ],
  commands: [
    {
      id: 'done.open',
      title: 'Open Done',
      run: (context) => context.showSurface(SURFACE),
    },
    {
      id: 'artifacts.open',
      title: 'Open Artifacts',
      run: (context) => context.showSurface(ARTIFACTS),
    },
  ],
})
