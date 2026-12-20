import type { JSX } from '@solidjs/web'
import type { ConversationId } from '@earendil-works/pi-durable'
import { definePoint } from '@/sdk/solid'

export type FastModeProps = {
  model: string
  familyFast?: boolean
  setFamilyFast?: (fast: boolean) => void
  disabled: boolean
}

export const FastMode = definePoint<FastModeProps, JSX.Element>('models.fast-mode')

export type PickerNoteProps = { conversation: ConversationId; family: string | undefined }

export const PickerNote = definePoint<PickerNoteProps, JSX.Element>('models.picker-note')

export const HiddenFamilies = definePoint<null, ReadonlySet<string>>('models.hidden-families')
