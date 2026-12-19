import { defineWebExtension, provide } from '@/sdk/solid'
import { TodoActions } from '../inbox/ui.solid.tsx'
import { MoveButton, MoveDialog } from './dialog.solid.tsx'
import { MovedEntry } from './refs.ts'

const modelOnly = () => null

export default defineWebExtension({
  slots: { overlay: [MoveDialog] },
  entries: { [MovedEntry.kind]: modelOnly },
  provides: [provide(TodoActions, MoveButton)],
})
