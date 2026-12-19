import { Brain, Cpu } from '@lucide/solid'
import { createMemo, createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { errorMessage, useAgent, useModels, useTranscript } from '@/sdk/solid'
import type { SolidEntryProps } from '@/sdk/solid'
import { selectModel } from './readers.solid.tsx'
import { switchAt } from './switches.web.ts'
import type { Switch } from './switches.web.ts'

const why = (model: NonNullable<Switch['model']>) =>
  [
    model.by === 'fallback' ? 'login fallback' : (model.reason ?? 'model changed'),
    model.onRetry && 'from the retry after an error',
  ]
    .filter(Boolean)
    .join(' ')

const explained = (model: NonNullable<Switch['model']>) =>
  model.by === 'fallback'
    ? `${model.fromRef} had no login here, so the conversation moved to ${model.toRef}.`
    : model.reason
      ? `The conversation moved from ${model.fromRef} to ${model.toRef} by itself: ${model.reason}.`
      : `The conversation's model was set to ${model.toRef} (a pick in the composer, a family change or an agent), and this response is the first on it.${model.onRetry ? ' The previous request failed and its retry ran on the new model.' : ''} A rate limit never switches models.`

export function Switched(props: SolidEntryProps) {
  const transcript = useTranscript()
  const agent = useAgent()
  const models = useModels()
  const modelSwitch = createMemo(() => switchAt(transcript(), props.entry))
  const [error, setError] = createSignal<string>()
  const [pending, setPending] = createSignal(false)
  const back = createMemo(() => {
    const model = modelSwitch()?.model
    const runs = agent().model
    if (!model || !runs || `${runs.provider}/${runs.modelId}` !== model.toRef) return undefined
    const newestSwitch = transcript().findLast((entry) => switchAt(transcript(), entry)?.model)
    if (newestSwitch?.id !== props.entry.id) return undefined
    const listed = models()?.models.find(
      (candidate) => `${candidate.provider}/${candidate.id}` === model.fromRef,
    )
    return listed?.available ? { provider: listed.provider, modelId: listed.id } : undefined
  })
  async function goBack(source: string) {
    const ref = back()
    if (!ref || pending()) return
    setPending(true)
    setError(undefined)
    try {
      await selectModel(ref, props.entry.conversationId, source)
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setPending(false)
    }
  }
  return (
    <Show when={modelSwitch()} fallback={props.core}>
      {(change) => (
        <div class="flex flex-col gap-3">
          <div
            class="flex items-center gap-3 font-mono text-[0.6875rem] text-muted-foreground/70 before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70"
            data-models-switch
            title={
              change().model
                ? explained(change().model!)
                : 'The model and thinking level from this response on'
            }
          >
            <span class="flex max-w-[90%] min-w-0 items-center gap-1.5">
              <Show when={change().model} fallback={<Brain class="size-3 shrink-0" />}>
                <Cpu class="size-3 shrink-0" />
              </Show>
              <span class="truncate">
                {[
                  change().model && `${change().model?.from} → ${change().model?.to}`,
                  change().thinking &&
                    `thinking ${change().thinking?.from} → ${change().thinking?.to}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <Show when={change().model}>
                {(model) => <span class="shrink-0">· {why(model())}</span>}
              </Show>
              <Show when={back()}>
                <Button
                  aria-label={`Back to ${change().model?.fromRef}`}
                  class="shrink-0 text-[0.6875rem] text-foreground/80 hover:text-foreground hover:underline"
                  disabled={pending()}
                  onClick={(_event, details) => void goBack(details.source)}
                  size={null}
                  title={`Run this conversation on ${change().model?.fromRef} again`}
                  variant={null}
                >
                  · back to {change().model?.from}
                </Button>
              </Show>
              <Show when={error()}>
                {(message) => <span class="shrink-0 text-destructive">{message()}</span>}
              </Show>
            </span>
          </div>
          {props.core}
        </div>
      )}
    </Show>
  )
}
