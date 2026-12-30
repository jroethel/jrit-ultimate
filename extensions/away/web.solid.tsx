import { defineWebExtension } from '@/sdk/solid'
import { AwayCard, AwayChip, OpenByCommand, showAway } from './card.solid.tsx'
import { Presence } from './presence.web.ts'

export default defineWebExtension({
  slots: {
    overlay: [Presence, AwayCard, OpenByCommand],
    'titlebar.right': [{ component: AwayChip, order: -10, phone: true }],
  },
  commands: [
    {
      id: 'away.show',
      title: 'Show what happened while you were away',
      run: () => showAway(),
    },
  ],
})
