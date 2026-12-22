import { defineWebExtension } from '@/sdk/solid'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { Hooks, HooksSummary } from './page.solid.tsx'
import { TITLE } from './title.shared.ts'

export default defineWebExtension({
  provides: [
    settingsSection({ id: 'hooks', title: TITLE, order: 25, summary: HooksSummary, body: Hooks }),
  ],
  commands: [
    { id: 'hooks.open', title: `${TITLE}…`, opens: true, run: () => openSettings('hooks') },
  ],
})
