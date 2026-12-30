import { Pencil, TextCursorInput, X } from '@lucide/solid'
import { bindPersistentLayer } from '@ui-sdk/core'
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import {
  cn,
  focusComposer,
  getConversation,
  holdEscape,
  insertIntoComposer,
  showSurface,
  touchKeyboard,
  uncoveredComposer,
  useCopy,
  useDialog,
  useExtensions,
  useStore,
  useSystem,
} from '@/sdk/solid'
import { animationFrames } from '../../lib/timers.shared.ts'
import { findAt, neighbour, scrollUnder } from './find.web.ts'
import type { Found, Target } from './find.web.ts'
import { NameField, useNames } from './names.solid.tsx'
import { nameOf } from './parts.shared.ts'
import type { Part } from './parts.shared.ts'

export const POINT = 'parts.point'
const GAP = 6
const BELOW_HINTS_PX = 84
const EDGE_SHOWN_PX = 4
const HINTS = { '↑ ↓': 'larger, smaller', '← →': 'next', '↵': 'copy', P: 'prompt', R: 'rename' }

function useWords() {
  const { names } = useNames()
  const surface = useStore((state) => state.ui.surface)
  const extensions = useExtensions()
  const system = useSystem()
  const surfaceFolder = () => {
    const shown = extensions().find((record) =>
      record.extension?.surfaces?.some((item) => item.id === surface()?.id),
    )
    const path = system()?.extensions.find((extension) => extension.name === shown?.name)?.path
    return path?.match(/(\.ultimate\/)?extensions\/[^/]+$/)?.[0] ?? ''
  }
  return ({ part, owner }: Target) => {
    const name = nameOf(part, names())
    if (part.surface) {
      const tab = `${surface()?.title ?? ''} ${name.toLowerCase()}`
      return { name: tab, id: part.id!, file: surfaceFolder() }
    }
    const id = owner ? `${owner.id}, ${part.edge} edge` : part.id!
    return { name, id, file: (owner ?? part).file! }
  }
}

function Outline(props: { box: DOMRect; edge?: Part['edge']; class: string }) {
  return (
    <div
      aria-hidden="true"
      class={cn('pointer-events-none absolute rounded-sm', props.class)}
      style={{
        translate: `${props.box.left}px ${props.box.top}px`,
        width: `${props.edge === 'left' ? EDGE_SHOWN_PX : props.box.width}px`,
        height: `${props.edge === 'top' ? EDGE_SHOWN_PX : props.box.height}px`,
      }}
    />
  )
}

function Sheet(props: { onLeave: () => void }) {
  let sheet!: HTMLDivElement
  let label: HTMLDivElement | undefined
  const wordsOf = useWords()
  const { copied, copy } = useCopy()
  const [found, setFound] = createSignal<Found>()
  const [picked, setPicked] = createSignal(false)
  const [renaming, setRenaming] = createSignal(false)
  const [frame, setFrame] = createSignal('')
  const target = createMemo(() => found()?.path[found()!.level])
  const spot = () => (target()?.owner ? undefined : found()?.spot)
  const boxOf = (element?: Element) => {
    frame()
    return element?.getBoundingClientRect()
  }
  const textOf = (next: Found) => {
    const { name, id, file } = wordsOf(next.path[next.level])
    const inside = next.path[next.level].owner ? undefined : next.spot?.label
    return { name, id, file, control: inside && `the “${inside}” control in it` }
  }
  const show = (next: Found | undefined, pick: boolean) => {
    setFound(next)
    setPicked(pick && !!next)
    setRenaming(false)
    if (pick && next) void copy(Object.values(textOf(next)).filter(Boolean).join(' · '))
  }
  const toPrompt = () => {
    const current = found()
    if (!current) return
    const { name, id, file, control } = textOf(current)
    const open = uncoveredComposer()?.dataset.conversation
    const conversation = Number(open ?? getConversation()?.id)
    if (!conversation) return
    if (!open) showSurface('agent')
    const where = [`\`${id}\``, file, control].filter(Boolean).join(', ')
    insertIntoComposer(conversation, `${name} (${where}): `)
    props.onLeave()
  }
  const resize = (level: (current: Found) => number) => {
    const current = found()
    const next = current ? level(current) : -1
    if (current && next >= 0) show({ ...current, level: next, spot: undefined }, picked())
  }
  const keys: Record<string, () => void> = {
    ArrowUp: () =>
      resize(({ path, level }) => path.findIndex((step, i) => i > level && !step.owner)),
    ArrowDown: () => resize(({ level }) => level - 1),
    ArrowRight: () => show(neighbour(target()?.element, 1, sheet), false),
    ArrowLeft: () => show(neighbour(target()?.element, -1, sheet), false),
    Enter: () => show(found(), true),
    p: toPrompt,
    r: () => {
      show(found(), true)
      setRenaming(!!found())
    },
  }
  const stopRenaming = (event?: KeyboardEvent) => {
    event?.preventDefault()
    setRenaming(false)
    sheet.focus()
  }
  const moveFocus = (event: KeyboardEvent) => {
    event.preventDefault()
    const stops = [sheet, ...sheet.querySelectorAll<HTMLElement>('button, input')]
    const next = stops.indexOf(event.target as HTMLElement) + (event.shiftKey ? -1 : 1)
    stops.at(next % stops.length)?.focus()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const typing = event.target instanceof HTMLInputElement
    if (event.key === 'Escape') {
      if (typing) stopRenaming(event)
      return
    }
    event.stopPropagation()
    if (event.key === 'Tab') return moveFocus(event)
    if (typing || (event.target !== sheet && ['Enter', ' '].includes(event.key))) return
    event.preventDefault()
    keys[event.key.length === 1 ? event.key.toLowerCase() : event.key]?.()
  }
  const at = (event: MouseEvent) =>
    event.target === sheet ? findAt(event.clientX, event.clientY, sheet) : undefined
  const onClick = (event: MouseEvent) => {
    if (event.target === sheet) show(at(event), true)
  }
  const onPointerMove = (event: PointerEvent) => {
    if (picked() || !(event.movementX || event.movementY)) return
    const next = at(event)
    const last = found()
    const edgeOf = (value?: Found) => value?.path[value.level].part.edge
    const keepsChosenLevel =
      last?.path[0].element === next?.path[0].element &&
      last?.spot?.element === next?.spot?.element &&
      edgeOf(last) === edgeOf(next)
    if (!keepsChosenLevel) show(next, false)
  }
  const onWheel = (event: WheelEvent) => {
    scrollUnder(event, sheet)
    if (!picked()) show(at(event), false)
  }

  const keepFocus = ({ target: to }: FocusEvent) => {
    if (to instanceof Element && !to.closest('[role="dialog"], [data-parts-sheet]')) sheet.focus()
  }

  onSettled(() => {
    document.addEventListener('focusin', keepFocus)
    sheet.addEventListener('click', onClick)
    sheet.addEventListener('keydown', onKeyDown)
    sheet.addEventListener('pointermove', onPointerMove)
    sheet.addEventListener('wheel', onWheel, { passive: true })
    sheet.showPopover()
    const releaseLayer = bindPersistentLayer(sheet)
    const releaseEscape = holdEscape(props.onLeave)
    const stopFrames = animationFrames(() => {
      if (found()?.path.some(({ element }) => !element.isConnected)) show(undefined, false)
      const shown = [target()?.element, spot()?.element]
      setFrame(JSON.stringify(shown.map((element) => element?.getBoundingClientRect())))
    })
    sheet.focus()
    return () => {
      document.removeEventListener('focusin', keepFocus)
      stopFrames()
      releaseEscape()
      releaseLayer()
      if (!touchKeyboard()) requestAnimationFrame(focusComposer)
    }
  })
  createEffect(
    () => ({ box: boxOf(target()?.element), grows: [picked(), renaming(), spot()] }),
    ({ box }) => {
      if (!label || !box) return
      const { offsetWidth: width, offsetHeight: height } = label
      const above = box.top - height - GAP
      const below = Math.max(box.bottom + GAP, BELOW_HINTS_PX)
      const top = above >= BELOW_HINTS_PX ? above : below
      label.style.top = `${Math.min(top, innerHeight - height - GAP)}px`
      label.style.left = `${Math.max(GAP, Math.min(box.left, innerWidth - width - GAP))}px`
    },
  )

  return (
    <div
      aria-label="Point at a part of the UI"
      class="fixed inset-0 m-0 size-full max-h-none max-w-none cursor-crosshair overflow-hidden border-0 bg-transparent p-0 text-foreground outline-none"
      data-parts-sheet
      popover="manual"
      ref={sheet}
      role="application"
      tabindex="-1"
    >
      <Show when={boxOf(spot()?.element)}>
        {(box) => <Outline box={box()} class="border border-dashed border-warning" />}
      </Show>
      <Show when={boxOf(target()?.element)}>
        {(box) => (
          <Outline
            box={box()}
            class={
              target()?.owner ? 'bg-brand ring-4 ring-brand/30' : 'border-2 border-brand bg-brand/8'
            }
            edge={target()?.part.edge}
          />
        )}
      </Show>
      <Show when={target()}>
        {(current) => (
          <div
            aria-live="polite"
            class={cn(
              'absolute w-max max-w-[min(30rem,calc(100vw-1rem))] cursor-default rounded-md border border-brand/50 bg-popover px-3 py-2 text-popover-foreground shadow-lg',
              !picked() && 'pointer-events-none',
            )}
            data-parts-label
            ref={(element) => (label = element)}
          >
            <Show when={picked()}>
              <div class="mb-1 flex flex-wrap items-center text-[0.6875rem] text-muted-foreground">
                <For each={found()?.path.toReversed()} keyed={false}>
                  {(step, index) => {
                    const level = () => found()!.path.length - 1 - index
                    return (
                      <Button
                        aria-label={`Pick ${wordsOf(step()).name}, step ${index + 1}`}
                        class={cn(
                          'rounded-sm px-1 font-normal hover:text-foreground',
                          step() === current() && 'bg-brand/15 text-foreground',
                        )}
                        onClick={() => show({ ...found()!, level: level(), spot: undefined }, true)}
                        size={null}
                        variant={null}
                      >
                        {index > 0 && '› '}
                        {wordsOf(step()).name}
                      </Button>
                    )
                  }}
                </For>
              </div>
            </Show>
            <Show
              when={renaming()}
              fallback={<div class="text-[0.875rem] font-semibold">{wordsOf(current()).name}</div>}
            >
              <NameField onDone={stopRenaming} part={current().part} />
            </Show>
            <div class="font-mono text-[0.6875rem] leading-relaxed break-all text-muted-foreground">
              <div>{wordsOf(current()).id}</div>
              <div>{wordsOf(current()).file}</div>
            </div>
            <Show when={spot()}>
              {(place) => (
                <div class="mt-1 text-[0.75rem] text-warning">
                  {place().label ? `“${place().label}”` : 'This spot'} has no name of its own. It is
                  in the {wordsOf(current()).name}.
                </div>
              )}
            </Show>
            <Show when={picked() && !renaming()}>
              <div class="mt-2 flex items-center gap-1.5">
                <Button onClick={toPrompt} size="xs">
                  <TextCursorInput aria-hidden="true" />
                  Put in prompt
                </Button>
                <Button onClick={() => setRenaming(true)} size="xs" variant="outline">
                  <Pencil aria-hidden="true" />
                  Rename
                </Button>
                <span class="text-[0.75rem] text-success">{copied() && 'Copied'}</span>
              </div>
            </Show>
          </div>
        )}
      </Show>
      <div class="pointer-events-none absolute top-11 left-1/2 flex -translate-x-1/2 cursor-default items-center gap-3 rounded-md border border-border bg-popover py-1 pr-1 pl-3 text-[0.75rem] whitespace-nowrap text-muted-foreground shadow-lg">
        <span class="font-medium text-foreground">Click a part to copy its name</span>
        <For each={Object.entries(HINTS)}>
          {([key, does]) => (
            <span class="flex items-center gap-1.5 max-lg:hidden pointer-coarse:hidden">
              <Kbd>{key}</Kbd>
              {does}
            </span>
          )}
        </For>
        <Button
          aria-label="Stop pointing"
          class="pointer-events-auto"
          onClick={() => props.onLeave()}
          size="xs"
          variant="ghost"
        >
          <X aria-hidden="true" />
          Esc
        </Button>
      </div>
    </div>
  )
}

function SheetWithNames(props: { onLeave: () => void }) {
  const { data, error } = useNames()
  return (
    <Show when={data() ?? error()}>
      <Sheet onLeave={props.onLeave} />
    </Show>
  )
}

export function Pointing() {
  const [open, setOpen] = useDialog(POINT)
  return (
    <Show when={open()}>
      <SheetWithNames onLeave={() => setOpen(false)} />
    </Show>
  )
}
