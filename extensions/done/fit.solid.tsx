import { ChevronDown } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { For, Show, createSignal, flush, onSettled } from 'solid-js'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { cn } from '@/sdk/solid'

export const chip = 'gap-1 rounded-md border border-border/70 px-2 whitespace-nowrap'

export function Fit(props: { children: JSX.Element; narrow: JSX.Element }) {
  const [fits, setFits] = createSignal(true)
  let box!: HTMLDivElement
  let wide!: HTMLDivElement
  onSettled(() => {
    const measure = () => {
      const next = wide.getBoundingClientRect().width <= box.getBoundingClientRect().width + 0.5
      if (next === fits()) return
      const focusLeavesWithTheOldControls = box.contains(document.activeElement)
      setFits(next)
      if (!focusLeavesWithTheOldControls) return
      flush()
      const shown = next ? wide : box.lastElementChild!
      const control =
        shown.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
        shown.querySelector<HTMLElement>('button')
      control?.focus()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    observer.observe(wide)
    return () => observer.disconnect()
  })
  return (
    <div
      class="grid min-w-0 grid-cols-[minmax(0,max-content)] items-center"
      data-fit={fits() ? 'wide' : 'narrow'}
      ref={box}
    >
      <div
        class={cn('[grid-area:1/1]', !fits() && 'invisible h-0 overflow-hidden')}
        data-agent-hidden={fits() ? undefined : ''}
      >
        <div class="flex w-max items-center gap-2" ref={wide}>
          {props.children}
        </div>
      </div>
      <Show when={!fits()}>
        <div class="-m-0.5 flex min-w-0 items-center gap-2 overflow-x-auto p-0.5 [grid-area:1/1] [scrollbar-width:none]">
          {props.narrow}
        </div>
      </Show>
    </div>
  )
}

type Option<T extends string> = { value: T; word: string; count?: number; title?: string }
type Choice<T extends string> = {
  label: string
  options: readonly Option<T>[]
  value: T
  onChange: (value: T) => void
}

function Count(props: { of: number | undefined; class?: string }) {
  return (
    <span class={cn('text-[0.6563rem] text-muted-foreground/80', props.class)}>
      {props.of || ''}
    </span>
  )
}

export function ChoiceMenu<T extends string>(props: Choice<T>) {
  const active = () => props.options.find((option) => option.value === props.value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${props.label}: ${active()?.word}`}
        class={cn(
          chip,
          'flex h-6 min-w-0 items-center bg-accent font-mono text-[0.6875rem] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring',
        )}
        title={`${props.label}: ${active()?.word}`}
      >
        <span class="truncate">{active()?.word}</span>
        <Count of={active()?.count} />
        <ChevronDown aria-hidden="true" class="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" class="font-mono">
        <DropdownMenuRadioGroup
          aria-label={props.label}
          bind={[() => props.value, (value) => props.onChange(value as T)]}
        >
          <For each={props.options} keyed={(option) => option.value}>
            {(option) => (
              <DropdownMenuRadioItem
                class="text-[0.75rem]"
                closeOnSelect
                title={option().title}
                value={option().value}
              >
                {option().word}
                <Count class="ml-auto pl-4" of={option().count} />
              </DropdownMenuRadioItem>
            )}
          </For>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function FilterChips<T extends string>(props: Choice<T>) {
  return (
    <Fit narrow={<ChoiceMenu {...props} />}>
      <SegmentedControl
        aria-label={props.label}
        bind={[() => props.value, (value) => value && props.onChange(value)]}
        class="gap-1 border-0 p-0"
      >
        <For each={props.options} keyed={(option) => option.value}>
          {(option) => (
            <SegmentedControlItem
              class={cn(chip, 'data-checked:border-transparent')}
              title={option().title}
              value={option().value}
            >
              {option().word}
              <Count of={option().count} />
            </SegmentedControlItem>
          )}
        </For>
      </SegmentedControl>
    </Fit>
  )
}
