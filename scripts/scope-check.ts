import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { ModelRuntime, parseFrontmatter } from '@earendil-works/pi-coding-agent'
import { agentRoots, discoverAgents } from '../lib/agents.ts'
import {
  familySetIn,
  mergeLayers,
  readFamilies,
  readFamilyLayers,
} from '../lib/families-settings.ts'
import { BUILTIN_FAMILIES, aliasProblem } from '../lib/families.shared.ts'
import { alive, readOwner } from '../lib/lock.ts'
import type { ModelsResponse } from '../shared/protocol.ts'

type Result = { problems: string[]; notes: string[] }
const own = resolve(import.meta.dirname, '..')
const done = ({ problems, notes }: Result) =>
  [...problems, ...(problems.length ? [] : ['ok: no problems']), '', ...notes].join('\n').trim()

export async function checkProjects(options: {
  home: string
  clone?: string
  projects?: string[]
}): Promise<Result> {
  const { home, clone = own } = options
  const findings: string[] = []
  const notes: string[] = []
  const report = (check: string, project: string, text: string) =>
    (check === 'layers' ? notes : findings).push(`${check.padEnd(14)} ${project}: ${text}`)
  const short = (path: string) => path.replace(home, '~')
  const familiesFile = join(home, '.ultimate/model-families.json')
  const storedProjects = existsSync(familiesFile)
    ? Object.keys(JSON.parse(readFileSync(familiesFile, 'utf8')).projects ?? {})
    : []
  const projects = options.projects?.length
    ? options.projects
    : [...new Set([clone, ...storedProjects])].filter((path) => existsSync(path))

  const modelRuntime = await ModelRuntime.create()
  const storePath = join(home, '.pi/agent/models-store.json')
  const store = existsSync(storePath) ? JSON.parse(readFileSync(storePath, 'utf8')) : {}
  const knownModel = (ref: string) => {
    const [provider, id] = [ref.slice(0, ref.indexOf('/')), ref.slice(ref.indexOf('/') + 1)]
    return (
      !!modelRuntime.getModel(provider, id) ||
      !!store[provider]?.models?.some((model: { id: string }) => model.id === id)
    )
  }
  const read = (path: string) => parseFrontmatter(readFileSync(path, 'utf8'))
  const isOverlay = (path: string) => 'addTools' in read(path).frontmatter
  const comparable = (path: string): Record<string, unknown> => {
    const { frontmatter, body } = read(path)
    return { ...frontmatter, body: body.trim() }
  }
  const drift = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
      (key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]),
    )

  const agentNames = new Set<string>()
  const familyNames = new Set(Object.keys(BUILTIN_FAMILIES))

  for (const project of projects) {
    const name = short(project)
    const roots = await agentRoots(clone, project, home)
    const files = new Map<string, { source: string; path: string }[]>()
    for (const root of roots)
      for (const file of existsSync(root.path) ? readdirSync(root.path) : [])
        if (file.endsWith('.md'))
          files.set(file.slice(0, -3), [
            ...(files.get(file.slice(0, -3)) ?? []),
            { source: root.source, path: join(root.path, file) },
          ])

    const discovered = await discoverAgents(clone, project, home, modelRuntime).catch(
      (error: Error) => {
        report(
          'error',
          name,
          `discovery failed: ${error.message} -> fix it before trusting the rest`,
        )
        return undefined
      },
    )
    for (const error of discovered?.errors ?? [])
      report('error', name, `${short(error.path)}: ${error.error} -> open it in Settings to fix it`)
    const layers = await readFamilyLayers(home, project)
    for (const error of layers.errors)
      report('family-error', name, `${short(error)} -> fix it in Settings > Models`)
    const merged = mergeLayers(layers).families
    const families = new Set(Object.keys(merged))
    for (const family of families) familyNames.add(family)

    for (const [agent, stack] of files) {
      agentNames.add(agent)
      const kinds = stack.map((file) => ({
        ...file,
        overlay: file.source !== 'builtin' && isOverlay(file.path),
      }))
      const lastFull = kinds.findLastIndex((file) => !file.overlay)
      if (kinds.length > 1) {
        const winner = kinds[lastFull]
        const over = kinds.slice(lastFull + 1).map((file) => `${file.source} override`)
        report(
          'layers',
          name,
          `${agent}: ${kinds.map((file) => `${file.source}${file.overlay ? ' override' : ''}`).join(' > ')}; applies: ${winner ? short(winner.path) : 'nothing'}${over.length ? ` + ${over.join(' + ')}` : ''}`,
        )
      }
      for (const hidden of kinds.slice(0, lastFull).filter((file) => file.overlay))
        report(
          'shadowed',
          name,
          `${short(hidden.path)} has no effect: ${short(kinds[lastFull].path)} replaces it -> delete it or move its changes up`,
        )
      const builtin = kinds.findLast((file) => file.source === 'builtin')
      for (const copy of kinds.filter((file) => file.source !== 'builtin' && !file.overlay))
        if (builtin) {
          const changed = drift(comparable(copy.path), comparable(builtin.path))
          report(
            'frozen-copy',
            name,
            `${short(copy.path)} is a full copy of the built-in ${agent}${changed.length ? `; differs in ${changed.join(', ')}` : ', identical'} -> keep only your changes as an override, or delete it`,
          )
        }
      for (const file of kinds.filter((each) => each.source === 'project')) {
        let tracked = true
        try {
          execFileSync('git', ['-C', project, 'ls-files', '--error-unmatch', file.path], {
            stdio: 'ignore',
          })
        } catch {
          tracked = false
        }
        if (!tracked)
          report(
            'untracked',
            name,
            `${short(file.path)} is not committed -> commit it, or move it to user`,
          )
      }
    }

    for (const layer of [layers.user, layers.base, layers.project])
      for (const alias of new Set(
        Object.values(layer.families).flatMap((spec) => spec.aliases ?? []),
      )) {
        const problem = aliasProblem({ ...merged, ...layer.families }, alias)
        if (problem) report('alias', name, problem)
      }
    for (const [family, spec] of Object.entries(merged))
      for (const entry of spec.order ?? [])
        if (!knownModel(entry.model))
          report(
            'family-model',
            name,
            `${family} runs on ${entry.model}, which no provider lists -> fix it in Settings > Models`,
          )
    for (const definition of discovered?.definitions ?? [])
      if (definition.family && !families.has(definition.family))
        report(
          'family-missing',
          name,
          `${definition.name} names family ${definition.family}, which doesn't exist -> fix the name`,
        )

    const layerOf = {
      user: layers.user,
      recent: layers.base,
      project: layers.base,
      team: layers.project,
    }
    for (const family of families) {
      const setIn = familySetIn(layers, family)
      if (!setIn.length) continue
      const row = setIn.at(-1)!
      const model = setIn.findLast(
        (layer) => layerOf[layer].families[family]?.model || layerOf[layer].families[family]?.order,
      )
      const rowGroup = (layer: string) =>
        layer === 'user' || layer === 'recent' ? 'user' : 'project'
      if (model && rowGroup(model) !== rowGroup(row))
        report(
          'family-row',
          name,
          `${family} sits under ${rowGroup(row)} (${row} sets ${Object.keys(layerOf[row].families[family]).join(', ')}) but its model comes from ${model} -> move the model to the layer you meant`,
        )
    }
  }

  const routesFile = join(home, '.ultimate/extensions/routes/settings.json')
  if (existsSync(routesFile)) {
    const routes = JSON.parse(readFileSync(routesFile, 'utf8'))
    for (const agent of Object.keys(routes.agents ?? {}))
      if (!agentNames.has(agent))
        report(
          'route-orphan',
          'routes',
          `${agent} matches no agent in ${projects.length} projects -> rename or delete it in ${short(routesFile)}`,
        )
    const named = [
      ...(routes.order ?? []),
      ...Object.values(routes.agents ?? {}).flatMap((route) =>
        Array.isArray((route as { families?: unknown }).families)
          ? (route as { families: string[] }).families
          : [],
      ),
    ]
    for (const family of new Set(named))
      if (!familyNames.has(family))
        report(
          'route-family',
          'routes',
          `family ${family} doesn't exist -> fix it in ${short(routesFile)}`,
        )
  }

  const gone = ['fable', 'lead', 'solid', 'impeccable', 'fast-zai', 'zai-solid'].filter(
    (family) => !familyNames.has(family),
  )
  for (const dir of [join(home, '.ultimate/skills'), join(home, '.ultimate/agents')])
    for (const entry of existsSync(dir) ? readdirSync(dir, { recursive: true }) : []) {
      if (!String(entry).endsWith('.md')) continue
      const path = join(dir, String(entry))
      const text = readFileSync(path, 'utf8')
      for (const family of gone)
        if (new RegExp(`(family: ${family}\\b|\`${family}\` family)`).test(text))
          report(
            'old-family',
            'home',
            `${short(path)} names family ${family}, which is gone -> rename it there`,
          )
    }
  return { problems: findings, notes }
}

const remoteScript = (remoteClone: string) => `set -e
H=$HOME; C="$H/${remoteClone}"
[ -d "$C/agents" ] || { echo "no Ultimate clone at $C -> pass --clone <path under home>" >&2; exit 3; }
echo "$H"
roots=""
for p in "$H"/.ultimate/projects/*/project.json; do
  [ -f "$p" ] || continue
  r=$(sed -n 's/.*"root" *: *"\\([^"]*\\)".*/\\1/p' "$p")
  [ -n "$r" ] && [ -d "$r" ] && roots="$roots$r
"
done
[ -d "$H/.ultimate-deployed" ] && roots="$roots$H/.ultimate-deployed
"
printf '%s' "$roots" | sed 's/^/P /'
echo "--TAR--"
{
  for f in .ultimate/settings.json .ultimate/model-families.json .ultimate/trust.json .ultimate/agents; do [ -e "$H/$f" ] && echo "\${H#/}/$f"; done
  echo "\${C#/}/agents"
  echo "\${C#/}/lib/families.shared.ts"
  for d in "$C"/extensions/* "$H"/.ultimate/extensions/*; do for f in api.ts agents; do [ -e "$d/$f" ] && echo "\${d#/}/$f"; done; done
  printf '%s' "$roots" | while IFS= read -r r; do
    for f in .ultimate/agents .ultimate/settings.json; do [ -e "$r/$f" ] && echo "\${r#/}/$f"; done
    for d in "$r"/.ultimate/extensions/*; do for f in api.ts agents; do [ -e "$d/$f" ] && echo "\${d#/}/$f"; done; done
  done
  true
} | tar -C / -chf - -T -`

export function readHost(target: string, remoteClone: string) {
  return execFileSync(
    'ssh',
    ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', target, 'bash -s'],
    { input: remoteScript(remoteClone), maxBuffer: 256 << 20, stdio: ['pipe', 'pipe', 'inherit'] },
  )
}

export function oldClone(
  where: string,
  shared: string | undefined,
  off: readonly string[],
): string[] {
  return [
    ...(shared?.includes('order?: FamilyEntry[]')
      ? []
      : [
          `old-clone      ${where}: too old to read families with an order (this Mac's families run on orders since 2026-12-20) -> update the host's clone first, then check again`,
        ]),
    ...(off.length && shared !== undefined && !shared.includes('allOff')
      ? [
          `old-clone      ${where}: too old to skip the models off on this host (${off.join(', ')}), so it still starts agents on them -> update the host's clone first, then check again`,
        ]
      : []),
  ]
}

export async function checkHost(options: {
  target: string
  raw: Buffer
  outgoing: string
  excluded: string[]
  remoteClone: string
  clone?: string
}): Promise<Result> {
  const { target, raw, outgoing, excluded, remoteClone } = options
  const marker = raw.indexOf('--TAR--\n')
  if (marker < 0)
    throw new Error(`${target} sent no file list -> run ssh ${target} true to check the connection`)
  const [hostHome, ...rootLines] = raw.subarray(0, marker).toString('utf8').trim().split('\n')
  const roots = rootLines.map((line) => line.slice(2))
  const tarball = raw.subarray(marker + 8)
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'scope-host-')))
  const mirror = (state: string) => {
    const root = join(work, state)
    execFileSync('mkdir', ['-p', root, ...roots.map((r) => join(root, r))])
    execFileSync('tar', ['-x', '-C', root], { input: tarball })
    const prefixed = (object: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(object).map(([key, value]) => [join(root, key), value]))
    const trust = join(root, hostHome, '.ultimate/trust.json')
    if (existsSync(trust))
      writeFileSync(trust, JSON.stringify(prefixed(JSON.parse(readFileSync(trust, 'utf8')))))
    const panel = join(root, hostHome, '.ultimate/model-families.json')
    if (existsSync(panel)) {
      const value = JSON.parse(readFileSync(panel, 'utf8'))
      if (value.projects) value.projects = prefixed(value.projects)
      writeFileSync(panel, JSON.stringify(value))
    }
    return root
  }
  const before = mirror('before')
  const after = mirror('after')
  const afterAgents = join(after, hostHome, '.ultimate/agents')
  execFileSync('mkdir', ['-p', afterAgents])
  for (const file of excluded) rmSync(join(afterAgents, file), { force: true })
  for (const file of readdirSync(outgoing).filter(
    (f) => f.endsWith('.md') && !excluded.includes(f),
  ))
    cpSync(join(outgoing, file), join(afterAgents, file))

  const hostShared = join(before, hostHome, remoteClone, 'lib/families.shared.ts')
  const hostPanel = join(before, hostHome, '.ultimate/model-families.json')
  const hostOff: string[] = existsSync(hostPanel)
    ? (JSON.parse(readFileSync(hostPanel, 'utf8')).off ?? [])
    : []
  const lines = oldClone(
    `${target}:~/${remoteClone}`,
    existsSync(hostShared) ? readFileSync(hostShared, 'utf8') : undefined,
    hostOff,
  )
  const runtime = await ModelRuntime.create()
  const resolveAgents = async (root: string, project: string) => {
    const found = await discoverAgents(
      join(root, hostHome, remoteClone),
      join(root, project),
      join(root, hostHome),
      runtime,
    )
    const agents = new Map<string, { runs: string; text: string; missing?: string }>()
    for (const d of found.definitions) {
      const r = d.runs ?? { via: 'family' as const }
      const model = d.model
        ? `${d.model.provider}/${d.model.modelId}`
        : r.model
          ? `${r.model.provider}/${r.model.modelId}`
          : 'parent model'
      const thinking = (d.model ? d.thinking : r.thinking) ?? 'parent thinking'
      agents.set(d.name, {
        runs: `${model} · ${thinking}`,
        text: `${d.model ? 'pin' : r.family} · ${model} · ${thinking}`,
        missing: d.family && !Object.hasOwn(found.families, d.family) ? d.family : undefined,
      })
    }
    return {
      agents,
      errors: new Set(found.errors.map((e) => `${e.name}: ${e.error.replaceAll(root, '')}`)),
    }
  }
  const notes: string[] = []
  for (const project of roots.length ? roots : [hostHome]) {
    const name = `${target}:${project.replace(hostHome, '~')}`
    const was = await resolveAgents(before, project)
    const will = await resolveAgents(after, project)
    for (const [agent, now] of will.agents) {
      const old = was.agents.get(agent)
      if (now.missing && old?.missing !== now.missing)
        lines.push(
          `family-missing ${name}: ${agent} names family ${now.missing}, which the host doesn't know; it would run on default -> add the family on the host first, or keep the file off it`,
        )
      if (!old) notes.push(`new            ${name}: ${agent} would run on ${now.text}`)
      else if (old.runs !== now.runs)
        lines.push(`changed        ${name}: ${agent} ${old.text} -> ${now.text}`)
    }
    for (const [agent, old] of was.agents)
      if (!will.agents.has(agent))
        lines.push(`removed        ${name}: ${agent} (${old.text}) would be gone`)
    for (const error of will.errors)
      if (!was.errors.has(error)) lines.push(`error          ${name}: ${error}`)
  }
  rmSync(work, { recursive: true, force: true })
  return { problems: lines, notes }
}

export type HostState = {
  url: string
  sha: string
  generation: number
  stale: boolean
  rows: Record<string, string>
}
export type Snapshot = {
  takenAt: string
  hosts: Record<string, HostState | { down: string }>
}

type Definitions = {
  definitions: {
    name: string
    model?: { provider: string; modelId: string }
    thinking?: string
    runs?: {
      family?: string
      model?: { provider: string; modelId: string }
      thinking?: string
    }
  }[]
  main: { model?: { provider: string; modelId: string }; thinking?: string }
}
type FamiliesView = {
  families: { name: string; model?: string; thinking?: string }[]
  users: { id: string; kind: string; family?: string; pinned?: string }[]
}

async function action<T>(url: string, extension: string, name: string): Promise<T> {
  const response = await fetch(`${url}/api/extensions/${extension}/actions/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
    body: '{}',
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await response.json()) as { result?: T; error?: string }
  if (!response.ok || !body.result)
    throw new Error(`${url} ${extension}.${name}: ${body.error ?? response.status}`)
  return body.result
}

async function systemOf(url: string) {
  const stop = new AbortController()
  const response = await fetch(`${url}/api/events`, {
    signal: AbortSignal.any([stop.signal, AbortSignal.timeout(15_000)]),
  })
  const decoder = new TextDecoder()
  let text = ''
  const reader = response.body!.getReader()
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    text += decoder.decode(chunk.value, { stream: true })
    const frame = /event: system\ndata: (.*)\n\n/.exec(text)
    if (frame) {
      stop.abort()
      return JSON.parse(frame[1]) as {
        code: { sha: string; coreStale?: boolean }
        process: { generation: number }
      }
    }
  }
  throw new Error(`${url} sent no system frame -> check that its Ultimate answers`)
}

const ref = (model?: { provider: string; modelId: string }) =>
  model && `${model.provider}/${model.modelId}`

export async function readRunning(url: string): Promise<HostState> {
  const [system, agents, families] = await Promise.all([
    systemOf(url),
    action<Definitions>(url, 'subagents', 'definitions'),
    action<FamiliesView>(url, 'models', 'families'),
  ])
  const rows: Record<string, string> = {
    'main ultimate': `${ref(agents.main.model) ?? 'none'} · ${agents.main.thinking ?? 'none'}`,
  }
  for (const d of agents.definitions) {
    const model = ref(d.model) ?? ref(d.runs?.model) ?? 'parent model'
    const thinking = (d.model ? d.thinking : d.runs?.thinking) ?? 'parent thinking'
    rows[`agent ${d.name}`] = `${model} · ${thinking}`
  }
  const byName = new Map(families.families.map((family) => [family.name, family]))
  for (const user of families.users.filter((each) => each.kind === 'feature')) {
    const family = user.family ? byName.get(user.family) : undefined
    rows[`feature ${user.id}`] =
      user.pinned ??
      `${family?.model ?? 'parent model'} · ${family?.thinking ?? 'default thinking'}`
  }
  return {
    url,
    sha: system.code.sha,
    generation: system.process.generation,
    stale: !!system.code.coreStale,
    rows,
  }
}

async function eachHost<T>(home: string, read: (url: string, project: string) => Promise<T>) {
  const projects = join(home, '.ultimate/projects')
  const hosts: Record<string, T | { down: string }> = {}
  for (const dir of readdirSync(projects).toSorted()) {
    const owner = await readOwner(join(projects, dir, 'ultimate.lock'))
    if (!owner?.port || !owner.project) continue
    hosts[owner.project.replace(home, '~')] = alive(owner.pid)
      ? await read(`http://127.0.0.1:${owner.port}`, owner.project).catch((error: Error) => ({
          down: error.message,
        }))
      : { down: `pid ${owner.pid} is gone` }
  }
  return hosts
}

export async function takeSnapshot(home: string): Promise<Snapshot> {
  return {
    takenAt: new Date().toISOString(),
    hosts: await eachHost(home, readRunning),
  }
}

async function hostModelProblems(home: string, url: string, project: string) {
  const [response, images, { families }] = await Promise.all([
    fetch(`${url}/api/models`, { signal: AbortSignal.timeout(15_000) }),
    action<ModelsResponse['models']>(url, 'models', 'imageModels'),
    readFamilies(home, project),
  ])
  if (!response.ok) throw new Error(`${url}/api/models: ${response.status}`)
  const { models } = (await response.json()) as ModelsResponse
  const available = new Map(
    [...models, ...images].map((model) => [`${model.provider}/${model.id}`, model.available]),
  )
  const users = new Map<string, string[]>()
  for (const [name, { alias, order }] of Object.entries(families))
    for (const { model } of alias ? [] : (order ?? []))
      if (!available.get(model)) users.set(model, [...(users.get(model) ?? []), name])
  return [...users].map(([model, names]) =>
    available.has(model)
      ? `has no login for ${model} (${names.join(', ')}) -> log in to its provider there`
      : `doesn't list ${model} (${names.join(', ')}) -> run Refresh model catalog (⌘K) there`,
  )
}

export async function checkRunning(home: string, projects: string[] = []): Promise<Result> {
  const problems: string[] = []
  const notes: string[] = []
  const hosts = await eachHost(home, (url, project) =>
    hostModelProblems(home, url, project).catch((error: Error) => [
      `its models are unchecked (${error.message}) -> check that its Ultimate answers, then check again`,
    ]),
  )
  for (const [name, found] of Object.entries(hosts)) {
    if (projects.length && !projects.some((path) => path.replace(home, '~') === name)) continue
    if ('down' in found)
      notes.push(`not-asked      ${name}: its models are unchecked (${found.down})`)
    else problems.push(...found.map((text) => `host-model     ${name}: ${text}`))
  }
  return { problems, notes }
}

export function compareSnapshots(before: Snapshot, after: Snapshot) {
  const changed: string[] = []
  const unread: string[] = []
  for (const project of new Set([...Object.keys(before.hosts), ...Object.keys(after.hosts)])) {
    const was = before.hosts[project]
    const now = after.hosts[project]
    const rows: string[] = []
    if (!now || 'down' in now) {
      const why = now?.down ?? 'no lock now'
      if (!was || 'down' in was) unread.push(`${project}: not running then or now (${why})`)
      else rows.push(`  host down (${why}): nothing to read -> start it, then compare again`)
    } else if (!was || 'down' in was)
      unread.push(`${project}: not running when the snapshot was taken, so nothing to compare`)
    else
      for (const key of new Set([...Object.keys(was.rows), ...Object.keys(now.rows)]))
        if (was.rows[key] !== now.rows[key])
          rows.push(`  ${key}: ${was.rows[key] ?? 'absent'} -> ${now.rows[key] ?? 'absent'}`)
    if (now && !('down' in now) && now.stale)
      rows.push(
        `  stale: runs core older than its clone at ${now.sha} -> restart it, then compare again`,
      )
    if (rows.length) {
      const at = (state: Snapshot['hosts'][string] | undefined) =>
        state && !('down' in state) ? `${state.sha} gen ${state.generation}` : 'down'
      changed.push(`${project} (${at(was)} -> ${at(now)})`, ...rows)
    }
  }
  return { changed, unread }
}

async function main() {
  const home = homedir()
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      host: { type: 'string' },
      agents: { type: 'string' },
      exclude: { type: 'string' },
      clone: { type: 'string' },
      snapshot: { type: 'string' },
      against: { type: 'string' },
    },
  })
  if (values.snapshot) {
    const snapshot = await takeSnapshot(home)
    writeFileSync(values.snapshot, JSON.stringify(snapshot, null, 2) + '\n')
    for (const [project, state] of Object.entries(snapshot.hosts))
      console.log(
        'down' in state
          ? `${project}: host down (${state.down}), not recorded`
          : `${project}: ${Object.keys(state.rows).length} rows at ${state.sha} gen ${state.generation}${state.stale ? ' (stale: restart it)' : ''}`,
      )
    return 0
  }
  if (values.against) {
    const before = JSON.parse(readFileSync(values.against, 'utf8')) as Snapshot
    const { changed, unread } = compareSnapshots(before, await takeSnapshot(home))
    console.log(
      [...(changed.length ? changed : [`ok: no changes since ${before.takenAt}`]), ...unread].join(
        '\n',
      ),
    )
    return changed.length ? 1 : 0
  }
  if (values.host !== undefined) {
    const outgoing = values.agents ?? join(home, '.ultimate/agents')
    const remoteClone = values.clone ?? 'create/jrit-ultimate'
    if (!values.host)
      throw new Error(
        '--host needs an ssh name: ultimate-scope-check --host <ssh> [--agents <dir>]',
      )
    if (!existsSync(outgoing))
      throw new Error(`${outgoing} doesn't exist -> pass --agents <dir> with the files to sync`)
    const result = await checkHost({
      target: values.host,
      raw: readHost(values.host, remoteClone),
      outgoing,
      excluded: (values.exclude ?? '').split(',').filter(Boolean),
      remoteClone,
    })
    writeSync(1, done(result) + '\n')
    return result.problems.length ? 1 : 0
  }
  const files = await checkProjects({ home, projects: positionals })
  const running = await checkRunning(home, positionals)
  const result = {
    problems: [...files.problems, ...running.problems],
    notes: [...files.notes, ...running.notes],
  }
  writeSync(1, done(result) + '\n')
  return result.problems.length ? 1 : 0
}

if (import.meta.main) process.exit(await main())
