import { ArrowRightLeft, LoaderCircle } from '@lucide/solid'
import { createMemo, createRoot, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Checkbox } from '@/components/ui/checkbox.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Textarea } from '@/components/ui/input.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { ROOT, api, errorMessage, keepLast, prettyName, useAction, useEnabled } from '@/sdk/solid'
import type { Item } from '../inbox/refs.ts'
import { ListAction } from '../projects/refs.ts'
import { projectHref } from '../projects/ui.solid.tsx'
import type { RunningProject } from '../projects/refs.ts'
import { MoveAction } from './refs.ts'
import type { Moved } from './refs.ts'

const fieldLabel = 'font-mono text-[0.6875rem] text-muted-foreground'

const choiceOf = (project: RunningProject) => `${project.machine ?? ''}/${project.name}`

const [moving, setMoving] = createRoot(() => createSignal<Item>())

export function MoveButton(props: { item: Item }) {
  const projects = useEnabled('projects')
  return (
    <Show when={projects()}>
      <Button
        aria-label={`Move to-do #${props.item.id} to another project`}
        class="text-muted-foreground"
        onClick={() => setMoving({ ...props.item })}
        size="sm"
        variant="ghost"
      >
        <ArrowRightLeft class="size-3.5" />
        Move…
      </Button>
    </Show>
  )
}

export function MoveDialog() {
  return (
    <Dialog onOpenChange={(open) => open || setMoving()} open={!!moving()}>
      <DialogContent
        class="top-[14%] max-h-[calc(100dvh-2rem)] translate-y-0 grid-cols-[minmax(0,1fr)] gap-0 overflow-y-auto p-0 sm:max-w-[28rem]"
        data-todo-move-dialog
        showCloseButton={false}
      >
        <Show when={moving()} keyed>
          {(item) => <Move close={() => setMoving()} item={item} />}
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function Move(props: { item: Item; close: () => void }) {
  const list = useAction(ListAction, null, {
    conversation: ROOT,
    onError: keepLast,
  })
  const others = createMemo(() => (list.data() ?? []).filter((project) => !project.current))
  const [chosen, setChosen] = createSignal<string>()
  const [start, setStart] = createSignal(false)
  const [comment, setComment] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [failure, setFailure] = createSignal<string>()
  const [moved, setMoved] = createSignal<{
    result: Moved
    project: RunningProject
  }>()
  const target = () => others().find((project) => choiceOf(project) === chosen())
  const ready = () => !!target() && !target()!.offline && (!start() || !!comment().trim())

  async function move() {
    const project = target()
    if (!project || !ready() || busy()) return
    setBusy(true)
    setFailure(undefined)
    try {
      const result = await api.action(
        MoveAction,
        {
          id: props.item.id,
          project: project.name,
          ...(project.machine && { machine: project.machine }),
          ...(start() && comment().trim() && { comment: comment().trim() }),
        },
        { conversationId: ROOT },
      )
      setMoved({ result, project })
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show when={moved()} fallback={form()}>
      {(done) => <Done close={props.close} project={done().project} result={done().result} />}
    </Show>
  )

  function form() {
    return (
      <Form>
        <fieldset class="contents" disabled={busy()}>
          <div class="space-y-4 px-5 pt-5 pb-4">
            <div class="space-y-1">
              <DialogTitle class="text-[0.9375rem]">Move to-do #{props.item.id}</DialogTitle>
              <DialogDescription class="text-[0.7813rem] leading-relaxed text-pretty">
                {props.item.text}
              </DialogDescription>
            </div>
            <div class="flex flex-col gap-1">
              <span class={fieldLabel}>To project</span>
              <Show
                when={others().length}
                fallback={
                  <p class="rounded-md border border-border/70 px-2 py-3 text-center text-[0.75rem] text-muted-foreground">
                    {list.data() ? 'No other project is running.' : 'Loading projects…'}
                  </p>
                }
              >
                <SegmentedControl<string>
                  aria-label="Project"
                  bind={[() => chosen() ?? '', setChosen]}
                  class="max-h-56 flex-col items-stretch gap-0.5 overflow-y-auto p-1"
                  orientation="vertical"
                >
                  <For each={others()} keyed={choiceOf}>
                    {(project) => (
                      <SegmentedControlItem
                        aria-label={`${prettyName(project().name)}${project().machine ? ` on ${project().machine}` : ''}`}
                        class="h-auto justify-between gap-3 px-2 py-1.5"
                        disabled={project().offline}
                        value={choiceOf(project())}
                      >
                        <span class="truncate font-sans text-[0.8125rem]">
                          {prettyName(project().name)}
                        </span>
                        <span class="shrink-0 text-[0.6563rem]">
                          {project().offline ? 'offline' : (project().machine ?? 'this machine')}
                        </span>
                      </SegmentedControlItem>
                    )}
                  </For>
                </SegmentedControl>
              </Show>
            </div>
            <label class="flex cursor-pointer items-start gap-2.5">
              <Checkbox aria-label="Start it now" bind={[start, setStart]} class="mt-0.5" />
              <span class="space-y-0.5">
                <span class="block text-[0.7813rem]">Start it now</span>
                <span class="block text-[0.7188rem] leading-snug text-muted-foreground">
                  Your comment goes to that project’s @ultimate as your own message.
                </span>
              </span>
            </label>
            <Show when={start()}>
              <Textarea
                aria-label="Your comment for that project's @ultimate"
                autoResize
                autofocus
                class="max-h-40 min-h-16 text-[0.7813rem]"
                onValueChange={setComment}
                placeholder="Go ahead, and I’ll want a diagram when you’re done."
                submitShortcut="mod+enter"
                value={comment()}
              />
            </Show>
          </div>
          <footer class="space-y-2.5 border-t border-border/60 bg-muted/30 px-5 py-3">
            <Show when={failure()}>
              {(message) => (
                <p class="text-[0.75rem] break-words whitespace-pre-line text-error" role="alert">
                  {message()} The to-do stays here.
                </p>
              )}
            </Show>
            <div class="flex items-center justify-end gap-2">
              <Button onClick={() => props.close()} size="sm" type="button" variant="ghost">
                Cancel
              </Button>
              <Button
                data-agent-confirm="Moves the to-do to another project's Inbox and ticks it here."
                disabled={!ready() || busy()}
                onClick={move}
                size="sm"
                type="submit"
              >
                <Show when={busy()}>
                  <LoaderCircle aria-hidden="true" class="size-3.5 motion-safe:animate-spin" />
                </Show>
                {busy()
                  ? 'Moving…'
                  : target()
                    ? `${start() ? 'Move & start in' : 'Move to'} ${prettyName(target()!.name)}`
                    : 'Move'}
              </Button>
            </div>
          </footer>
        </fieldset>
      </Form>
    )
  }
}

function Done(props: { result: Moved; project: RunningProject; close: () => void }) {
  const title = () => prettyName(props.result.project)
  const link = () => {
    const home = projectHref(props.project, location)
    if (!home || props.result.started) return home
    return home.replace(/\?conversation=$/, `?inbox=todo:${props.result.id}`)
  }
  return (
    <div data-todo-moved>
      <div class="space-y-2 px-5 pt-5 pb-4">
        <DialogTitle class="text-[0.9375rem]">
          Moved to {title()} as #{props.result.id}
        </DialogTitle>
        <DialogDescription class="text-[0.7813rem] leading-relaxed">
          {props.result.started
            ? 'Its @ultimate has your comment and is on it. It’s ticked here, and @ultimate here knows where it went.'
            : 'It’s ticked here, and @ultimate here knows where it went.'}
        </DialogDescription>
        <Show when={props.result.startError}>
          {(error) => (
            <p class="text-[0.75rem] break-words text-error" role="alert">
              Your comment didn’t reach its @ultimate: {error()} Send it there yourself.
            </p>
          )}
        </Show>
      </div>
      <footer class="flex items-center justify-end gap-2 border-t border-border/60 bg-muted/30 px-5 py-3">
        <Button onClick={() => props.close()} size="sm" variant="ghost">
          Close
        </Button>
        <Show when={link()}>
          {(href) => (
            <Button
              onClick={() => {
                window.open(href(), '_blank', 'noopener')
                props.close()
              }}
              size="sm"
            >
              Open {title()} ↗
            </Button>
          )}
        </Show>
      </footer>
    </div>
  )
}
