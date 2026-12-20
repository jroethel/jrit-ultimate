import { Crosshair } from '@lucide/solid'
import { Show } from 'solid-js'
import { defineWebExtension } from '@/sdk/solid'
import type { InlineCodeRenderer } from '@/sdk/solid'
import { SentPinsCard } from './card.solid.tsx'
import { PinChip } from './state.solid.tsx'
import { CanvasSurface } from './surface.solid.tsx'

const PIN = /^pin (\d{1,4})$/

const PinCode: InlineCodeRenderer = (props) => (
  <Show when={!props.inLink && PIN.exec(props.code)} fallback={props.core}>
    {(match) => <PinChip n={Number(match()[1])} />}
  </Show>
)

export default defineWebExtension({
  surfaces: [
    {
      id: 'canvas',
      title: 'Canvas',
      icon: Crosshair,
      description: 'A published page beside the conversation: point at a spot and talk about it',
      order: 13,
      component: CanvasSurface,
    },
  ],
  commands: [
    {
      id: 'canvas.open',
      title: 'Open Canvas',
      run: (context) => context.showSurface('canvas'),
    },
  ],
  entries: { 'pi.user': SentPinsCard },
  inlineCode: PinCode,
})
