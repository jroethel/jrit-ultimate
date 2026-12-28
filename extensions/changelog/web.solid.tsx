import { Newspaper } from '@lucide/solid'
import { defineWebExtension } from '@/sdk/solid'
import { ChangelogSurface, UnreadBadge, showView } from './surface.solid.tsx'
import type { View } from './surface.solid.tsx'

const SURFACE = 'changelog'
const command = (view: View, title: string) => ({
  id: `changelog.${view}`,
  title,
  run: (context: { showSurface: (id: string) => void }) => {
    showView(view)
    context.showSurface(SURFACE)
  },
})

export default defineWebExtension({
  surfaces: [
    {
      id: SURFACE,
      title: 'Changelog',
      icon: Newspaper,
      description: 'What changed in Ultimate, from upstream and from this fork',
      order: 80,
      component: ChangelogSurface,
      badge: UnreadBadge,
    },
  ],
  commands: [
    command('all', 'Changelog: all changes'),
    command('upstream', 'Changelog: from upstream'),
    command('fork', 'Changelog: from this fork'),
    command('setup', 'Changelog: your setup'),
  ],
})
