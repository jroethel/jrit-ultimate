import { createSignal } from 'solid-js'
import { cn, useExtensionUiState } from '@/sdk/solid'

export const MIN_WIDTH = 176
export const MAX_WIDTH = 720

export function useColumnWidth(id: () => string) {
  const [widths, setWidths] = useExtensionUiState<Record<string, number>>('widths', {})
  const [dragging, setDragging] = createSignal<number>()
  const width = () => dragging() ?? widths()[id()]
  const clamp = (next: number) => Math.round(Math.min(Math.max(next, MIN_WIDTH), MAX_WIDTH))

  const start = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    const from = handle.parentElement?.getBoundingClientRect().width ?? MIN_WIDTH
    const startX = event.clientX
    let live: number | undefined
    handle.setPointerCapture(event.pointerId)
    const move = (next: PointerEvent) => {
      live = clamp(from + next.clientX - startX)
      setDragging(live)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      if (live !== undefined) {
        const key = id()
        const saved = live
        setWidths((all) => ({ ...all, [key]: saved }))
      }
      setDragging(undefined)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  const reset = () => {
    const key = id()
    setWidths(({ [key]: _gone, ...rest }) => rest)
  }

  return {
    style: () => {
      const px = width()
      return px === undefined ? undefined : { width: `${px}px`, 'max-width': 'none', flex: 'none' }
    },
    dragging: () => dragging() !== undefined,
    start,
    reset,
  }
}

export const columnClass =
  'relative flex max-w-80 min-w-44 flex-1 basis-0 snap-start flex-col pointer-coarse:w-[80vw]! pointer-coarse:max-w-none! pointer-coarse:flex-none!'

export function ColumnEdge(props: { label: string; width: ReturnType<typeof useColumnWidth> }) {
  return (
    <div
      aria-hidden="true"
      class={cn(
        'absolute inset-y-0 -right-2 z-10 w-2.5 cursor-col-resize after:absolute after:inset-y-0 after:left-1/2 after:w-px after:bg-brand/60 after:opacity-0 after:transition-opacity hover:after:opacity-100 pointer-coarse:hidden',
        props.width.dragging() && 'after:opacity-100',
      )}
      data-resize={props.label}
      onDblClick={() => props.width.reset()}
      onPointerDown={(event) => props.width.start(event)}
      title={`${props.label} (double-click resets)`}
    />
  )
}
