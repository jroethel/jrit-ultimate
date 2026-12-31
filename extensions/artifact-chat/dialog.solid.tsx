import type { ConversationId } from '@earendil-works/pi-durable'
import {
  ChevronDown,
  CircleQuestionMark,
  FolderGit2,
  Globe,
  Lock,
  MessagesSquare,
  Send,
  TriangleAlert,
  Users,
} from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { createMemo, createRoot, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Textarea } from '@/components/ui/input.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import {
  ROOT,
  api,
  cn,
  errorMessage,
  keepLast,
  prettyName,
  showSurface,
  switchConversation,
  useAction,
  useEnabled,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import { parseConversationId } from '../../lib/ids.shared.ts'
import type { ArtifactPage } from '../artifacts/refs.ts'
import { ListAction } from '../projects/refs.ts'
import type { RunningProject } from '../projects/refs.ts'
import { projectHref } from '../projects/ui.solid.tsx'
import { StandingAction } from '../subagents/refs.ts'
import { StartAction } from '../threads/refs.ts'
import { useShowThread } from '../threads/ui.solid.tsx'
import { RecipientsAction, ReferenceAction, SendAction, StartedAction } from './refs.ts'
import type { Place, Reach, Recipient, Recipients } from './refs.ts'

type Page = Pick<ArtifactPage, 'path' | 'title'>
type Talk = { page: Page; mode: 'side-chat' | 'send' }

const label = 'font-mono text-[0.6875rem] text-muted-foreground'
const [talk, setTalk] = createRoot(() => createSignal<Talk>())

const keyOf = (project: RunningProject) => `${project.machine ?? ''}/${project.name}`
const placeOf = (project: RunningProject | undefined): Place =>
  !project || project.current
    ? {}
    : { project: project.name, ...(project.machine && { machine: project.machine }) }
const placeName = (place: Place) =>
  `${prettyName(place.project ?? '')}${place.machine ? ` on ${place.machine}` : ''}`

export function TalkButtons(props: { page: ArtifactPage }) {
  const threads = useEnabled('threads')
  const start = (mode: Talk['mode']) =>
    setTalk({ page: { path: props.page.path, title: props.page.title }, mode })
  return (
    <>
      <Show when={threads()}>
        <Button
          aria-label={`Start a side chat about ${props.page.title}`}
          onClick={() => start('side-chat')}
          size="sm"
          title="Talk about this page with @ultimate in a new thread that starts without your chat's history"
          variant="outline"
        >
          <MessagesSquare class="size-3.5" />
          Side chat
        </Button>
      </Show>
      <Button
        aria-label={`Send ${props.page.title} to an agent`}
        onClick={() => start('send')}
        size="sm"
        title="Send this page with a message to any of your agents"
        variant="outline"
      >
        <Send class="size-3.5" />
        Send to…
      </Button>
    </>
  )
}

export function TalkDialog() {
  return (
    <Dialog onOpenChange={(open) => open || setTalk()} open={!!talk()}>
      <DialogContent
        class="top-[10%] max-h-[calc(100dvh-2rem)] translate-y-0 grid-cols-[minmax(0,1fr)] gap-0 overflow-y-auto p-0 sm:max-w-[30rem]"
        data-artifact-chat={talk()?.mode}
        showCloseButton={false}
      >
        <Show when={talk()} keyed>
          {(open) =>
            open.mode === 'side-chat' ? (
              <SideChat close={() => setTalk()} page={open.page} />
            ) : (
              <SendTo close={() => setTalk()} page={open.page} />
            )
          }
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function createRun() {
  const [busy, setBusy] = createSignal(false)
  const [failure, setFailure] = createSignal<string>()
  const run = async (work: () => Promise<void>) => {
    if (busy()) return
    setBusy(true)
    setFailure(undefined)
    try {
      await work()
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  return { busy, failure, run }
}

const reaches: Record<Reach, { icon: typeof Globe; words: string }> = {
  public: { icon: Globe, words: 'Public repo: anyone can read what is committed there' },
  internal: { icon: Users, words: 'Repo open to the whole organisation' },
  unknown: { icon: CircleQuestionMark, words: 'Couldn’t check whether this repo is public' },
  private: { icon: Lock, words: 'Private repo' },
  none: { icon: FolderGit2, words: 'No GitHub repo' },
}

function RepoLine(props: { to: Recipients }) {
  const reach = () => reaches[props.to.reach]
  return (
    <div
      class={cn(
        'flex items-start gap-2 text-[0.75rem] leading-snug',
        props.to.warn ? 'rounded-md border border-warning/40 px-2.5 py-2' : 'text-muted-foreground',
      )}
      data-artifact-reach={props.to.reach}
      data-warn={props.to.warn ? '' : undefined}
    >
      <Dynamic
        aria-hidden="true"
        class={cn('mt-0.5 size-3.5 shrink-0', props.to.warn && 'text-warning')}
        component={props.to.warn ? TriangleAlert : reach().icon}
      />
      <span class="min-w-0">
        <span class={cn(props.to.warn && 'font-medium')}>{reach().words}.</span>
        <Show when={props.to.warn}>
          {' '}
          This page comes from another project. The agent is told not to copy it into the repo, but
          nothing stops it.
        </Show>
      </span>
    </div>
  )
}

function Words(props: {
  bind: [() => string, (text: string) => void]
  name: string
  hint: string
}) {
  return (
    <Textarea
      aria-label={props.name}
      autoResize
      autofocus
      class="max-h-48 min-h-20 text-[0.8125rem]"
      onValueChange={(text) => props.bind[1](text)}
      placeholder={props.hint}
      submits
      value={props.bind[0]()}
    />
  )
}

function Failure(props: { message?: string }) {
  return (
    <Show when={props.message}>
      {(message) => (
        <p class="text-[0.75rem] break-words whitespace-pre-line text-error" role="alert">
          {message()}
        </p>
      )}
    </Show>
  )
}

function SideChat(props: { page: Page; close: () => void }) {
  const show = useShowThread()
  const [text, setText] = createSignal('')
  const here = useAction(RecipientsAction, () => ({ path: props.page.path }), {
    conversation: ROOT,
    onError: keepLast,
  })
  const { busy, failure, run } = createRun()
  const start = () => {
    const who = writerNow()
    const { page, close } = props
    const words = text().trim()
    return run(async () => {
      const [source, about] = await Promise.all([
        api.action(StandingAction, { name: 'ultimate' }),
        api.action(ReferenceAction, { path: page.path }),
      ])
      const { id } = await writingAs(who, () =>
        api.action(StartAction, { source, text: words, about }),
      )
      writingAs(who, () => show(source, id))
      await api
        .action(StartedAction, { path: page.path, thread: id, text: words })
        .catch((error: unknown) => {
          throw new Error(
            `The side chat started, but the page won't list it: ${errorMessage(error)}`,
          )
        })
      close()
    })
  }
  return (
    <Form>
      <fieldset class="contents" disabled={busy()}>
        <div class="space-y-4 px-5 pt-5 pb-4">
          <div class="space-y-1">
            <DialogTitle class="text-[0.9375rem]">Side chat about this page</DialogTitle>
            <DialogDescription class="text-[0.7813rem] leading-relaxed text-pretty">
              <span class="text-foreground">{props.page.title}</span>. @ultimate opens the page and
              answers in a new thread. It starts without what you two discussed, and looks that up
              if it needs to.
            </DialogDescription>
          </div>
          <Words
            bind={[text, setText]}
            hint="What do you want to know or change?"
            name="Your first message about the page"
          />
          <Show when={here.data()?.warn && here.data()}>{(to) => <RepoLine to={to()} />}</Show>
        </div>
        <footer class="space-y-2.5 border-t border-border/60 bg-muted/30 px-5 py-3">
          <Failure message={failure()} />
          <div class="flex items-center justify-end gap-2">
            <Button onClick={() => props.close()} size="sm" type="button" variant="ghost">
              Cancel
            </Button>
            <Button disabled={!text().trim() || busy()} onClick={start} size="sm" type="submit">
              {busy() ? 'Starting…' : 'Start side chat'}
            </Button>
          </div>
        </footer>
      </fieldset>
    </Form>
  )
}

function ProjectPicker(props: {
  projects: readonly RunningProject[]
  chosen: RunningProject | undefined
  choose: (key: string) => void
}) {
  return (
    <DropdownMenu onAction={(value) => props.choose(value)}>
      <DropdownMenuTrigger
        aria-label="Project to send to"
        class="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-border/70 px-2.5 text-left text-[0.8125rem] hover:bg-accent/60 pointer-coarse:h-10"
      >
        <span class="min-w-0 flex-1 truncate">
          {props.chosen ? prettyName(props.chosen.name) : 'This project'}
        </span>
        <span class={cn(label, 'shrink-0')}>
          {!props.chosen || props.chosen.current
            ? 'this project'
            : (props.chosen.machine ?? 'this machine')}
        </span>
        <ChevronDown aria-hidden="true" class="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" class="max-h-[50vh] w-[min(27.5rem,85vw)] overflow-y-auto">
        <For each={props.projects} keyed={keyOf}>
          {(project) => (
            <DropdownMenuItem disabled={project().offline} value={keyOf(project())}>
              <span class="min-w-0 flex-1 truncate">{prettyName(project().name)}</span>
              <span class={cn(label, 'shrink-0')}>
                {project().offline
                  ? `${project().machine} is offline`
                  : project().current
                    ? 'this project'
                    : (project().machine ?? 'this machine')}
              </span>
            </DropdownMenuItem>
          )}
        </For>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SendTo(props: { page: Page; close: () => void }) {
  const [sent, setSent] = createSignal<SentTo>()
  const projects = useEnabled('projects')
  return (
    <Show
      when={sent()}
      fallback={
        <Show
          when={projects()}
          fallback={<SendForm close={props.close} page={props.page} projects={[]} sent={setSent} />}
        >
          <WithProjects close={props.close} page={props.page} sent={setSent} />
        </Show>
      }
    >
      {(done) => <Done close={props.close} sent={done()} />}
    </Show>
  )
}

type SentTo = { to: Recipient; project?: RunningProject; unlisted?: string }
type SendProps = {
  page: Page
  close: () => void
  sent: (sent: SentTo) => void
}

function WithProjects(props: SendProps) {
  const list = useAction(ListAction, null, { conversation: ROOT, onError: keepLast })
  return (
    <SendForm
      close={props.close}
      page={props.page}
      projects={list.data() ?? []}
      sent={props.sent}
    />
  )
}

function SendForm(props: SendProps & { projects: readonly RunningProject[] }) {
  const [text, setText] = createSignal('')
  const [key, setKey] = createSignal<string>()
  const [picked, setPicked] = createSignal<number>()
  const project = createMemo(() =>
    props.projects.find((item) => (key() === undefined ? item.current : keyOf(item) === key())),
  )
  const place = createMemo(() => placeOf(project()), {
    equals: (a, b) => a.project === b.project && a.machine === b.machine,
  })
  const there = useAction(RecipientsAction, () => ({ path: props.page.path, ...place() }), {
    conversation: ROOT,
    onError: keepLast,
  })
  const recipients = () => (there.error() ? [] : (there.data()?.recipients ?? []))
  const to = () => recipients().find((item) => item.id === picked()) ?? recipients()[0]
  const { busy, failure, run } = createRun()
  const send = () => {
    const who = writerNow()
    const target = to()
    if (!target) return undefined
    const { page, sent } = props
    const goes = project()
    const args = {
      path: page.path,
      conversation: target.id,
      text: text().trim(),
      ...placeOf(goes),
    }
    return run(async () => {
      const { unlisted } = await writingAs(who, () => api.action(SendAction, args))
      sent({ to: { ...target }, unlisted, ...(goes && { project: { ...goes } }) })
    })
  }
  return (
    <Form>
      <fieldset class="contents" disabled={busy()}>
        <div class="space-y-4 px-5 pt-5 pb-4">
          <div class="space-y-1">
            <DialogTitle class="text-[0.9375rem]">Send this page to an agent</DialogTitle>
            <DialogDescription class="text-[0.7813rem] leading-relaxed text-pretty">
              <span class="text-foreground">{props.page.title}</span>. It arrives as your own
              message with a link to the page: an idle agent starts at once, a busy one reads it
              after its current run.
            </DialogDescription>
          </div>
          <Show when={props.projects.length > 1}>
            <div class="flex flex-col gap-1">
              <span class={label}>Project</span>
              <ProjectPicker
                choose={(next) => {
                  setKey(next)
                  setPicked()
                }}
                chosen={project()}
                projects={props.projects}
              />
            </div>
          </Show>
          <div class="flex flex-col gap-1">
            <span class={label}>To</span>
            <Show
              when={recipients().length}
              fallback={
                <p
                  class={cn(
                    'rounded-md border border-border/70 px-2.5 py-3 text-[0.75rem] break-words',
                    there.error() ? 'text-error' : 'text-muted-foreground',
                  )}
                >
                  {there.error()
                    ? errorMessage(there.error())
                    : there.data()
                      ? 'No open agent there.'
                      : 'Asking who is there…'}
                </p>
              }
            >
              <SegmentedControl<string>
                aria-label="Agent to send to"
                bind={[() => String(to()?.id ?? ''), (id) => setPicked(Number(id))]}
                class="max-h-48 flex-col items-stretch gap-0.5 overflow-y-auto p-1"
                orientation="vertical"
              >
                <For each={recipients()} keyed={(item) => item.id}>
                  {(item) => (
                    <SegmentedControlItem
                      aria-label={`${item().title} #${item().id}`}
                      class="h-auto justify-between gap-3 px-2 py-1.5 pointer-coarse:py-2.5"
                      value={String(item().id)}
                    >
                      <span class="min-w-0 truncate font-sans text-[0.8125rem]">
                        {item().title}
                      </span>
                      <span class="shrink-0 text-[0.6563rem]">
                        {item().kind === 'branch' ? `branch #${item().id}` : `#${item().id}`}
                        {item().busy ? ' · working' : ''}
                      </span>
                    </SegmentedControlItem>
                  )}
                </For>
              </SegmentedControl>
            </Show>
          </div>
          <Words
            bind={[text, setText]}
            hint="What should it do with the page?"
            name="Your message with the page"
          />
          <Show when={!there.error() && there.data()}>{(found) => <RepoLine to={found()} />}</Show>
        </div>
        <footer class="space-y-2.5 border-t border-border/60 bg-muted/30 px-5 py-3">
          <Failure message={failure()} />
          <div class="flex items-center justify-end gap-2">
            <Button onClick={() => props.close()} size="sm" type="button" variant="ghost">
              Cancel
            </Button>
            <Button
              class="min-w-0"
              data-agent-confirm="Sends the page to an agent as the user's own message."
              disabled={!to() || !text().trim() || busy()}
              onClick={send}
              size="sm"
              type="submit"
            >
              <span class="truncate">{busy() ? 'Sending…' : `Send to ${to()?.title ?? '…'}`}</span>
            </Button>
          </div>
        </footer>
      </fieldset>
    </Form>
  )
}

export function conversationHref(id: ConversationId, project: RunningProject | undefined) {
  const home = project && projectHref(project, location)
  return home && `${home}${id}`
}

export function openHere(id: number) {
  showSurface('agent')
  switchConversation(parseConversationId(id))
}

function Done(props: { sent: SentTo; close: () => void }) {
  const to = () => props.sent.to
  const elsewhere = () =>
    props.sent.project && !props.sent.project.current ? props.sent.project : undefined
  const href = () => conversationHref(to().id, elsewhere())
  return (
    <div data-artifact-sent>
      <div class="space-y-2 px-5 pt-5 pb-4">
        <DialogTitle class="text-[0.9375rem]">Sent to {to().title}</DialogTitle>
        <DialogDescription class="text-[0.7813rem] leading-relaxed">
          <Show when={elsewhere()} fallback="Its answer shows in its own conversation.">
            {(project) => <>Its answer stays in {placeName(placeOf(project()))}.</>}
          </Show>
          <Show when={!props.sent.unlisted}>
            {' '}
            The page lists this message, so you can find it again.
          </Show>
        </DialogDescription>
        <Show when={props.sent.unlisted}>
          {(why) => (
            <p class="text-[0.75rem] break-words text-warning" role="alert">
              It went out, so don’t send it again. Only the page’s list misses it: {why()}
            </p>
          )}
        </Show>
      </div>
      <footer class="flex items-center justify-end gap-2 border-t border-border/60 bg-muted/30 px-5 py-3">
        <Button onClick={() => props.close()} size="sm" variant="ghost">
          Close
        </Button>
        <Show when={!elsewhere() || href()}>
          <Button
            onClick={() => {
              const link = href()
              if (link) window.open(link, '_blank', 'noopener')
              else openHere(to().id)
              props.close()
            }}
            size="sm"
          >
            {elsewhere() ? 'Open it there ↗' : 'Open conversation'}
          </Button>
        </Show>
      </footer>
    </div>
  )
}
