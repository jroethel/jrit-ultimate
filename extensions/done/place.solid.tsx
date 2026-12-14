import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import { ROOT, keepLast, useAction, useEnabled } from '@/sdk/solid'
import { ListAction } from '../projects/refs.ts'
import type { RunningProject } from '../projects/refs.ts'
import { projectHref } from '../projects/ui.solid.tsx'

export type Place = {
  state: 'here' | 'online' | 'offline' | 'loading'
  href?: string
  down: string
  name?: string
}
export type Projects = readonly RunningProject[] | 'loading' | 'off'
type Where = { project?: string; machine?: string }

const host = (name: string | undefined) => name?.toLowerCase().split('.')[0]

export function placeOf(group: Where, projects: Projects, hostname: string | undefined): Place {
  const down = group.machine ?? group.project ?? ''
  if (!group.project)
    return {
      state: 'here',
      down,
      name:
        typeof projects === 'string'
          ? undefined
          : projects.find((project) => project.current)?.name,
    }
  if (projects === 'loading') return { state: 'loading', down }
  if (projects === 'off') return { state: 'offline', down }
  const local = !group.machine || host(group.machine) === host(hostname)
  const there = projects.filter((project) =>
    local ? !project.machine : host(project.machine) === host(group.machine),
  )
  const found = there.find((project) => project.name === group.project)
  if (!found || found.offline)
    return {
      state: 'offline',
      down: local || there.some((project) => !project.offline) ? group.project : down,
    }
  return { state: 'online', href: projectHref(found, location), down }
}

export const meta = 'font-mono text-[0.6563rem] leading-4 text-muted-foreground'
export const link =
  'inline h-auto rounded-sm font-mono text-[0.6563rem] leading-4 font-normal text-foreground underline decoration-muted-foreground/60 underline-offset-2 hover:decoration-foreground focus-visible:ring-1 focus-visible:ring-ring'

function Listed(props: { children: (projects: () => Projects) => JSX.Element }) {
  const list = useAction(ListAction, null, { conversation: ROOT, onError: keepLast })
  return <>{props.children(() => list.data() ?? (list.error() ? 'off' : 'loading'))}</>
}

export function WithProjects(props: {
  remote: boolean
  children: (projects: () => Projects) => JSX.Element
}) {
  const enabled = useEnabled('projects')
  return (
    <Show when={props.remote && enabled()} fallback={props.children(() => 'off')}>
      <Listed>{props.children}</Listed>
    </Show>
  )
}
