import { createSignal } from 'solid-js'
import { cn, useUiState } from '@/sdk/solid'

export type Side = 'left' | 'right'
export const RAIL_SIDE = 'ext.done.railSide'

type Pane = { key: string; initial: number; min: number; room: number }

export const LIST: Pane = {
  key: 'ext.done.listWidth',
  initial: 384,
  min: 240,
  room: 360,
}
export const READING: Pane = {
  key: 'ext.done.paneWidth',
  initial: 640,
  min: 360,
  room: 280,
}
export const RAIL: Pane = {
  key: 'ext.done.railWidth',
  initial: 256,
  min: 200,
  room: 320,
}

export function useRailSide() {
  const [stored, setSide] = useUiState<Side>(RAIL_SIDE, 'right')
  return [(): Side => (stored() === 'left' ? 'left' : 'right'), setSide] as const
}

export function createWidth(pane: Pane, edge: () => Side) {
  const [saved, save] = useUiState<number>(pane.key, pane.initial)
  const [dragging, setDragging] = createSignal<number>()
  const width = () => Math.max(pane.min, dragging() ?? saved())

  const start = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    const max = Math.max(
      pane.min,
      (handle.parentElement?.parentElement?.clientWidth ?? 0) - pane.room,
    )
    const clamp = (next: number) => Math.round(Math.min(Math.max(next, pane.min), max))
    const from = clamp(width())
    const startX = event.clientX
    const outwards = edge() === 'left' ? -1 : 1
    let live: number | undefined
    handle.setPointerCapture(event.pointerId)
    const move = (next: PointerEvent) => {
      live = clamp(from + (next.clientX - startX) * outwards)
      setDragging(live)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      if (live !== undefined) save(live)
      setDragging(undefined)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  return {
    style: () => ({
      width: `${width()}px`,
      'max-width': `calc(100% - ${pane.room}px)`,
    }),
    edge,
    dragging: () => dragging() !== undefined,
    start,
    reset: () => save(pane.initial),
  }
}

export function ResizeHandle(props: { label: string; width: ReturnType<typeof createWidth> }) {
  return (
    <div
      aria-hidden="true"
      class={cn(
        'absolute inset-y-0 z-10 w-2 cursor-col-resize after:absolute after:inset-y-0 after:left-1/2 after:w-px after:bg-brand/60 after:opacity-0 after:transition-opacity hover:after:opacity-100',
        props.width.edge() === 'left' ? '-left-1' : '-right-1',
        props.width.dragging() && 'after:opacity-100',
      )}
      data-resize={props.label}
      onDblClick={() => props.width.reset()}
      onPointerDown={(event) => props.width.start(event)}
      title={props.label}
    />
  )
}
