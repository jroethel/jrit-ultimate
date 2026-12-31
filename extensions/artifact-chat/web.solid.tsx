import { defineWebExtension, provide } from '@/sdk/solid'
import { ArtifactActions, ArtifactDetails } from '../done/ui.solid.tsx'
import { PageMessage } from './card.solid.tsx'
import { TalkButtons, TalkDialog } from './dialog.solid.tsx'
import { TalkedAbout } from './history.solid.tsx'

export default defineWebExtension({
  slots: { overlay: [TalkDialog] },
  entries: { 'pi.user': PageMessage },
  provides: [provide(ArtifactActions, TalkButtons), provide(ArtifactDetails, TalkedAbout)],
})
