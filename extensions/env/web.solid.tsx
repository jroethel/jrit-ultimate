import { defineWebExtension } from '@/sdk/solid'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { Env, EnvSummary } from './page.solid.tsx'

export default defineWebExtension({
  provides: [
    settingsSection({
      id: 'env',
      title: 'Environment',
      order: 65,
      summary: EnvSummary,
      body: Env,
    }),
  ],
  commands: [
    { id: 'env.open', title: 'Environment…', opens: true, run: () => openSettings('env') },
  ],
})
