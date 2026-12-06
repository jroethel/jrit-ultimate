import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { Undo2 } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import {
  api,
  composerDraft,
  errorMessage,
  fillComposer,
  focusComposer,
  notify,
  ROOT,
  useAction,
  useConversationId,
  useConversationSummary,
  useStore,
  writingAs,
} from '@/sdk/solid'
import { RetractAction, RetractPreviewAction } from '../lineage/refs.ts'
import { GetAction } from './refs.ts'
import { RewindDependents, RewindFiles, RewindSection, useRoots } from '../lineage/ui.solid.tsx'

async function retractInto(
  conversation: ConversationId,
  submission: number,
  source: string,
  done: () => void,
) {
  const { text } = await api.action(RetractAction, { conversation, submission })
  const typed = composerDraft(conversation).text
  writingAs(source, () => {
    fillComposer(conversation, [text, typed].filter((part) => part.trim()).join('\n\n'))
    done()
  })
  focusComposer()
}

async function retractAtOnce(entry: EntryRecord, source: string) {
  const preview = await api.action(RetractPreviewAction, {
    conversation: entry.conversationId,
    entry: entry.id,
  })
  if (preview.refused) throw new Error(preview.refused)
  if (preview.submission === undefined)
    throw new Error('This message has no submission to retract.')
  await retractInto(entry.conversationId, preview.submission, source, () => {})
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function RetractDialog(props: { entry: EntryRecord; onClose: () => void }) {
  const preview = useAction(
    RetractPreviewAction,
    () => ({ conversation: props.entry.conversationId, entry: props.entry.id }),
    { conversation: ROOT },
  )
  const [error, setError] = createSignal<string>()
  const refused = () => preview.data()?.refused

  async function go(source: string) {
    const submission = preview.data()?.submission
    if (submission === undefined) {
      setError('This message has no submission to retract.')
      return
    }
    setError(undefined)
    try {
      await retractInto(props.entry.conversationId, submission, source, props.onClose)
    } catch (failure) {
      setError(errorMessage(failure))
    }
  }

  return (
    <Dialog onOpenChange={(open) => !open && props.onClose()} open>
      <DialogContent class="gap-0 overflow-hidden p-0 sm:max-w-md" showCloseButton={false}>
        <div class="max-h-[70vh] overflow-y-auto px-5 pt-5 pb-4" data-retract-dialog>
          <DialogTitle class="text-[14px] font-medium">
            Retract message #{props.entry.conversationId}/{props.entry.id}?
          </DialogTitle>
          <DialogDescription class="mt-2 text-[13px] leading-relaxed break-words">
            <Show
              when={refused()}
              fallback={
                <>
                  The agent forgets this message and what it did after it; both stay readable,
                  folded. Files and commits stay as they are. Your text comes back into the
                  composer.
                </>
              }
            >
              <span class="text-error" data-retract-refused>
                {refused()}
              </span>
            </Show>
          </DialogDescription>
          <Show when={!preview.data() && !preview.error()}>
            <p class="mt-4 font-mono text-[11px] text-muted-foreground">Reading what changed…</p>
          </Show>
          <Show when={preview.error()}>
            <p class="mt-4 font-mono text-[12px] break-words text-error">
              {errorMessage(preview.error())}
            </p>
          </Show>
          <Show when={!refused() && preview.data()}>
            {(result) => (
              <>
                <p class="mt-3 font-mono text-[11px] text-muted-foreground">
                  {plural(result().steps, 'step')} set aside
                  {result().commits.length
                    ? ` · ${plural(result().commits.length, 'commit')} since`
                    : ''}
                </p>
                <RewindSection title="Files changed since (kept in the worktree)">
                  <Show
                    when={result().files.length > 0}
                    fallback={<p class="text-[12.5px] text-muted-foreground">No changes.</p>}
                  >
                    <RewindFiles files={result().files} />
                  </Show>
                </RewindSection>
                <Show when={result().dependents.length > 0}>
                  <RewindSection title="Built on this path">
                    <RewindDependents dependents={result().dependents} />
                    <p class="mt-1.5 text-[12px] text-muted-foreground">
                      They keep running on their own and get a marker.
                    </p>
                  </RewindSection>
                </Show>
              </>
            )}
          </Show>
          <Show when={error()}>
            <p class="mt-3 font-mono text-[12px] break-words text-error">{error()}</p>
          </Show>
        </div>
        <div class="flex justify-end gap-2 border-t border-border/70 bg-sidebar px-5 py-3">
          <Button onClick={() => props.onClose()} size="sm" variant="ghost">
            Cancel
          </Button>
          <Button
            aria-label="Confirm retract"
            disabled={!preview.data() || !!refused()}
            onClick={(_, details) => go(details.source)}
            pendingAnnouncement="Retracting…"
            size="sm"
          >
            {(state) => (state.pending ? 'Retracting…' : 'Retract')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const mine = (entry: EntryRecord, login: string | undefined) => {
  const data = entry.data
  return (
    entry.kind === 'pi.user' &&
    !!data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    (data as { login?: unknown }).login === login
  )
}

export function RetractMessageAction(props: { entry: EntryRecord }) {
  const roots = useRoots()
  const login = useStore((state) => state.login)
  const shown = useConversationId()
  const conversation = useConversationSummary(shown)
  const [open, setOpen] = createSignal(false)
  const [retracting, setRetracting] = createSignal(false)
  const settings = useAction(GetAction, null, { conversation: ROOT })
  const press = (source: string) => {
    if (settings.data()?.confirm !== false) {
      setOpen(true)
      return
    }
    if (retracting()) return
    setRetracting(true)
    retractAtOnce(props.entry, source)
      .catch((failure: unknown) =>
        notify({ level: 'error', message: `Not retracted: ${errorMessage(failure)}` }),
      )
      .finally(() => setRetracting(false))
  }
  return (
    <Show
      when={
        mine(props.entry, login()) &&
        shown() === props.entry.conversationId &&
        conversation() &&
        !conversation()?.external &&
        roots()?.includes(props.entry.conversationId) === false
      }
    >
      <Button
        aria-label={`Retract message #${props.entry.id}`}
        class="rounded p-0.5 transition-colors hover:text-foreground [&_svg]:size-3"
        data-retract-message={props.entry.id}
        onClick={(_, details) => press(details.source)}
        size={null}
        disabled={retracting()}
        title="Retract: take this message back"
        variant={null}
      >
        <Undo2 class="size-3" />
      </Button>
      <Show when={open()}>
        <RetractDialog entry={props.entry} onClose={() => setOpen(false)} />
      </Show>
    </Show>
  )
}
