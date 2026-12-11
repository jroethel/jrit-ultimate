import { defineWebExtension } from '@/sdk/solid'
import { Chip } from './chip.solid.tsx'
import { ModelOnlyPaceNote } from './note.solid.tsx'

export default defineWebExtension({
  entries: { 'limits.note': ModelOnlyPaceNote },
  slots: { 'statusline.right': [{ component: Chip, order: -1 }] },
})
