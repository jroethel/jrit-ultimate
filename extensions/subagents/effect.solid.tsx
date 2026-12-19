import { Show } from 'solid-js'

export type Effect = {
  writes?: { path: string; kind: 'override' | 'full copy' | 'settings' }
  removes?: string
  keeps?: string
  applies?: string
  reaches?: 'user' | 'project' | 'project-personal'
  note?: string
}

const REACHES = {
  user: 'every project · your Macs after home push',
  project: 'the team after a commit',
  'project-personal': 'only you, in this project · your Macs after home push',
} as const

export function EffectLine(props: { effect: Effect; display?: (path: string) => string }) {
  const show = (path: string) => props.display?.(path) ?? path
  return (
    <ul
      class="grid gap-0.5 font-mono text-[0.6563rem] leading-snug text-muted-foreground"
      data-effect
    >
      <Show when={props.effect.writes}>
        {(writes) => (
          <li>
            <span class="text-foreground/80">writes</span> {show(writes().path)}
            <span class="text-muted-foreground/70"> · {writes().kind}</span>
          </li>
        )}
      </Show>
      <Show when={props.effect.removes}>
        {(path) => (
          <li>
            <span class="text-warning">removes</span> {show(path())}
          </li>
        )}
      </Show>
      <Show when={props.effect.keeps}>
        {(path) => (
          <li>
            <span class="text-foreground/80">keeps</span> {show(path())}
          </li>
        )}
      </Show>
      <Show when={props.effect.applies}>
        {(text) => (
          <li>
            <span class="text-foreground/80">applies</span> {text()}
          </li>
        )}
      </Show>
      <Show when={props.effect.reaches}>
        {(where) => (
          <li>
            <span class="text-foreground/80">reaches</span> {REACHES[where()]}
          </li>
        )}
      </Show>
      <Show when={props.effect.note}>{(text) => <li class="text-warning">{text()}</li>}</Show>
    </ul>
  )
}
