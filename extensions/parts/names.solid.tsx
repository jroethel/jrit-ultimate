import { createSignal, onSettled, Show, untrack } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { api, errorMessage, keepLast, ROOT, useAction } from '@/sdk/solid'
import { nameOf } from './parts.shared.ts'
import type { Part } from './parts.shared.ts'
import { NamesAction, RenameAction } from './refs.ts'

export function useNames() {
  const read = useAction(NamesAction, null, { conversation: ROOT, onError: keepLast })
  return { ...read, names: () => read.data() ?? {} }
}

export function NameField(props: { part: Part; onDone: () => void }) {
  let input!: HTMLInputElement
  const { names, refetch } = useNames()
  const [draft, setDraft] = createSignal(untrack(() => nameOf(props.part, names())))
  const [failure, setFailure] = createSignal<string>()
  onSettled(() => input.select())
  const save = async () => {
    const done = props.onDone
    try {
      await api.action(RenameAction, { key: props.part.key, name: draft() })
    } catch (error) {
      setFailure(errorMessage(error))
      return
    }
    await refetch()
    done()
  }
  return (
    <Form class="min-w-0 flex-1">
      <div class="flex items-center gap-1.5">
        <Input
          aria-label={`Your name for ${props.part.name}`}
          onValueChange={(value) => setDraft(value)}
          placeholder={props.part.name}
          ref={input}
          value={draft()}
        />
        <Button
          aria-label={`Save the name of ${props.part.name}`}
          onClick={save}
          size="xs"
          type="submit"
        >
          Save
        </Button>
      </div>
      <p class="mt-1 text-[0.6875rem] text-muted-foreground">
        <Show when={failure()} fallback={`Leave it empty to go back to “${props.part.name}”.`}>
          {(message) => <span class="text-error">Not saved: {message()}</span>}
        </Show>
      </p>
    </Form>
  )
}
