import { Show, createMemo } from 'solid-js'
import { useConversationSummary, useDocOf } from '@/sdk/solid'
import { DEFAULT_FAMILY, familyTitle } from '../../lib/families.shared.ts'
import { useFamilies } from '../models/ui.solid.tsx'
import type { PickerNoteProps } from '../models/ui.solid.tsx'
import { ProfileDoc } from './refs.ts'

export function DefinitionFamilyNote(props: PickerNoteProps) {
  const profile = useDocOf(() => props.conversation, ProfileDoc)
  const summary = useConversationSummary(() => props.conversation)
  const families = useFamilies()
  const own = createMemo(() => {
    const name = profile()?.adhoc ? undefined : (profile()?.definition ?? summary()?.label)
    const user = name && families()?.users.find((item) => item.id === `agent/${name}`)
    if (!user || !user.family || user.family === (props.family ?? DEFAULT_FAMILY)) return undefined
    return { name, family: user.family }
  })
  return (
    <Show when={own()}>
      {(definition) => (
        <span
          title={`The ${definition().name} definition runs on ${familyTitle(definition().family)}; this conversation was started on another family.`}
        >
          definition: {familyTitle(definition().family)}
        </span>
      )}
    </Show>
  )
}
