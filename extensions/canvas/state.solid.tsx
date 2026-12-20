import { Show, createMemo, createRoot, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { ROOT, cn, useDocOf, useTranscript, useUiState } from '@/sdk/solid'
import { answerFor } from './answers.shared.ts'
import { PAGE } from './page.web.ts'
import { CanvasDoc } from './refs.ts'
import { openOnCanvas } from './ui.solid.tsx'

const [focused, setFocused] = createRoot(() => createSignal<{ n: number; at: number } | null>(null))

export function useAnswer(n: () => number) {
  const transcript = useTranscript()
  const texts = createMemo(() =>
    transcript().flatMap((entry) => {
      const message = entry.model?.[0]
      if (entry.kind !== 'pi.assistant' || message?.role !== 'assistant') return []
      const text = message.content
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n\n')
      return text ? [text] : []
    }),
  )
  return () => answerFor(texts(), n())
}

export const useCanvasPage = () => useUiState<string | null>(PAGE, null)

export const focusedPin = focused

export const focusPin = (n: number | null) => setFocused(n === null ? null : { n, at: Date.now() })

export function PinChip(props: { n: number; path?: string }) {
  const [shown] = useCanvasPage()
  const doc = useDocOf(() => ROOT, CanvasDoc)
  const found = () =>
    Object.entries(doc()?.pages ?? {})
      .map(([path, page]) => ({ path, pin: page.pins.find((pin) => pin.n === props.n) }))
      .find((entry) => entry.pin)
  const path = () => found()?.path ?? props.path ?? shown()
  const pin = () => found()?.pin
  return (
    <Button
      aria-label={`Show pin ${props.n} on the canvas`}
      class={cn(
        'inline-flex h-[1.15rem] items-center rounded-full px-1.5 align-baseline font-mono text-[0.6875rem] leading-none font-semibold text-white',
        pin()?.by === 'agent' ? 'bg-teal-500' : 'bg-violet-500',
        !pin() && 'opacity-60',
      )}
      onClick={() => {
        const target = path()
        if (target) openOnCanvas(target)
        focusPin(props.n)
      }}
      size={null}
      title={
        pin()
          ? `${pin()!.by === 'agent' ? 'Agent pin' : 'Your pin'}: ${pin()!.note}`
          : `Pin ${props.n} is not on the canvas`
      }
      variant={null}
    >
      <Show when={pin()?.by === 'agent'}>↳ </Show>pin {props.n}
    </Button>
  )
}
