import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { events, ExtensionName } from '@/sdk/solid'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { ModelsResponse } from '../../../../shared/protocol.ts'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { store, uiState } from '../../../../web/src/sdk/client.ts'
import type { FamiliesView } from '../../../models/refs.ts'
import { refreshFamilies } from '../../../models/ui.solid.tsx'
import { DefinitionDialog } from '../../definitions.solid.tsx'
import { Agents } from '../../overview.solid.tsx'
import type { Discovery, Shown } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  sources: [] as FakeSource[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const pageFetch = answerReadsWith(harness.fetch)
  const clientStore = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch: pageFetch,
  })
  const api = createApi(clientStore, { fetch: pageFetch })
  return {
    store: clientStore,
    api,
    reads: createReads(api, clientStore),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

const families: FamiliesView = {
  families: [
    { name: 'default', color: 'sky', builtin: true, setIn: [], follows: 'faux/atlas' },
    { name: 'default-local', color: 'violet', builtin: false, setIn: ['project'] },
  ],
  users: [],
  assign: {},
  from: 'builtin',
  repo: false,
  errors: [],
}
const discovery: Discovery = {
  definitions: [],
  errors: [],
  main: {
    model: { provider: 'faux', modelId: 'atlas' },
    tools: [
      { name: 'read', description: 'Read files' },
      { name: 'bash', description: 'Run commands' },
    ],
  },
  skills: [{ name: 'read', description: 'Read carefully' }],
  scopes: { user: '/user/agents', project: '/project/agents' },
  projectSetup: 'trusted',
}
const catalog: ModelsResponse = {
  providers: [],
  models: ['atlas', 'orion'].map((id) => ({
    provider: 'faux',
    id,
    name: id,
    contextWindow: 1000,
    maxTokens: 100,
    available: true,
    reasoning: true,
    thinkingLevels: ['off', 'low', 'high'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  })),
}
const created: Shown = {
  source: 'project',
  path: '/project/agents/reviewer.md',
  files: ['project'],
  raw: '# review',
  definition: {
    name: 'reviewer',
    description: 'Review work',
    path: '/project/agents/reviewer.md',
    source: 'project',
    model: { provider: 'faux', modelId: 'orion' },
    tools: ['read', 'bash'],
    denyTools: ['bash'],
    instructions: '# review',
  },
}

beforeEach(async () => {
  harness.fetch.mockReset()
  const server = fakeSubscriptions(harness.sources)
  harness.fetch.mockImplementation(async (url, init) => {
    const path = url as string
    const subscription = server.handle(path, init)
    if (subscription) return subscription
    if (path === '/api/models') return Response.json(catalog)
    if (path.endsWith('/families')) return Response.json({ result: families })
    if (path.endsWith('/definitions')) return Response.json({ result: discovery })
    if (path.endsWith('/definition')) return Response.json({ result: created })
    return Response.json({ result: null })
  })
  store.stop()
  store.start()
  harness.sources.at(-1)!.open()
  store.setUi({ dialogs: {} })
  uiState.receive({})
  await store.refreshModels()
})

const agent = createAgent()

async function act(label: string, action: string, ...args: unknown[]) {
  const entry = agent.snapshot().find((item) => !item.offPage && item.label === label)
  expect(entry).toBeDefined()
  const result = await agent.act({ steps: [{ ref: entry!.ref, action, args }] })
  flush()
  expect(result).toMatchObject({ ok: true })
}
const writes = (action: string) =>
  harness.fetch.mock.calls.flatMap(([url, init]) =>
    typeof url === 'string' && url.endsWith(`/actions/${action}`)
      ? [
          {
            args: JSON.parse(init!.body as string).args,
            source: new Headers(init?.headers).get(SOURCE_HEADER),
          },
        ]
      : [],
  )
async function openPanel() {
  const container = renderSolid(() => (
    <ExtensionName value="subagents">
      <Agents />
      <DefinitionDialog />
    </ExtensionName>
  ))
  await settle()
  flush()
  return container
}

it('creates a definition through the agent controls, including the chosen model', async () => {
  const panel = await openPanel()
  await act('New agent definition', 'press')
  await act('Definition identifier', 'setValue', 'reviewer')
  await act('Description', 'setValue', 'Review work')
  await act('Instructions', 'setValue', '# review')
  await act('Pin a model', 'press')
  await act('Choose model for agent definition', 'setOpen', true)
  await expectDistinctAgentNames(agent)
  await act('Search catalog for agent definition', 'run', 'faux/orion')
  await act('Save agent definition', 'press')
  expect(writes('saveDefinition')).toEqual([
    {
      args: {
        name: 'reviewer',
        scope: 'project',
        create: true,
        frontmatter: { description: 'Review work', model: 'faux/orion', resident: false },
        instructions: '# review',
      },
      source: 'agent',
    },
  ])
  expect(panel.querySelector('[data-slot="dialog-title"]')?.textContent).toContain('reviewer')
})

it('edits a family through its popover, saving the chosen model as the agent', async () => {
  const panel = await openPanel()
  await act('Edit default model family', 'setOpen', true)
  await act('Add a model to default', 'press')
  await act('Choose model for the next model of default', 'setOpen', true)
  await expectDistinctAgentNames(agent)
  await act('Search catalog for the next model of default', 'run', 'faux/orion')
  await act('Save changes to default family', 'press')
  expect(writes('saveFamilies')).toEqual([
    {
      args: {
        families: {
          default: { order: [{ model: 'faux/orion' }], color: 'sky' },
          'default-local': { color: 'violet' },
        },
        assign: {},
        unpin: [],
      },
      source: 'agent',
    },
  ])
  expect(
    panel.querySelector('[aria-label="Edit default model family"]')?.getAttribute('aria-expanded'),
  ).toBe('false')
})

it('keeps the instructions draft when a layered overlay save is rejected', async () => {
  const { definition } = created
  const instructions =
    'Base prompt.\n\n## User additions\n\nUser text.\n\n## Project additions\n\nProject text.'
  const originalFetch = harness.fetch.getMockImplementation()!
  harness.fetch.mockImplementation(async (url, init) => {
    const path = url as string
    if (path.endsWith('/definition'))
      return Response.json({
        result: {
          ...created,
          files: ['builtin', 'user', 'project'],
          definition: {
            ...definition,
            name: 'layered',
            instructions,
            overlays: ['/user/agents/layered.md', '/project/agents/layered.md'],
          },
        },
      })
    if (path.endsWith('/saveDefinition'))
      return Response.json({ error: 'Inherited instructions changed' }, { status: 500 })
    return originalFetch(url, init)
  })
  const panel = await openPanel()
  events.emit('subagents:open-definition', { name: 'layered' })
  await settle()
  flush()
  const draft = instructions.replace('Base prompt.', 'Changed base.')
  await act('Instructions', 'setValue', draft)
  await act('Destination scope', 'setValue', 'user')
  const save = () => agent.snapshot().find((entry) => entry.label === 'Save agent definition')
  expect(save()).toMatchObject({ disabled: true })
  await act('Destination scope', 'setValue', 'project')
  await act('Save agent definition', 'press')
  await settle()
  flush()
  expect(writes('saveDefinition')).toMatchObject([
    { args: { instructions: draft }, source: 'agent' },
  ])
  expect(panel.textContent).toContain('Inherited instructions changed')
  expect(agent.snapshot().find((entry) => entry.label === 'Instructions')?.value).toBe(draft)
})

it('shows a denied tool as unchecked and preserves the denial until it is rechecked', async () => {
  await openPanel()
  events.emit('subagents:open-definition', { name: 'reviewer' })
  await settle()
  flush()
  await act('Description', 'setValue', 'Review work more')
  const control = (label: string) => agent.snapshot().find((entry) => entry.label === label)
  expect(control('Allow bash tool access')).toMatchObject({ component: 'checkbox', checked: false })
  expect(control('Allow read tool access')).toMatchObject({ component: 'checkbox', checked: true })
  await act('Save agent definition', 'press')
  expect(writes('saveDefinition')).toMatchObject([
    {
      args: {
        frontmatter: { description: 'Review work more', tools: ['read'], denyTools: ['bash'] },
      },
      source: 'agent',
    },
  ])
  await act('Allow bash tool access', 'setChecked', true)
  await act('Save agent definition', 'press')
  const rechecked = writes('saveDefinition')[1].args.frontmatter
  expect(rechecked.tools).toEqual(['read', 'bash'])
  expect(rechecked).not.toHaveProperty('denyTools')
})

function serve(answers: Record<string, unknown>) {
  const originalFetch = harness.fetch.getMockImplementation()!
  harness.fetch.mockImplementation(async (url, init) => {
    const action = Object.keys(answers).find((name) => (url as string).endsWith(`/${name}`))
    return action ? Response.json({ result: answers[action] }) : originalFetch(url, init)
  })
}
const sectionOf = (panel: HTMLElement, label: string) =>
  panel.querySelector(`[aria-label="${label} families"]`)!.closest('[data-slot="collapsible"]')!

it('groups families by where they are set and tags each agent with its scope', async () => {
  const worker = {
    name: 'worker',
    description: 'Build',
    source: 'builtin' as const,
    path: '/ultimate/agents/worker.md',
    overlays: ['/user/agents/worker.md'],
    layers: [
      { source: 'builtin' as const, path: '/ultimate/agents/worker.md', role: 'applies' as const },
      { source: 'user' as const, path: '/user/agents/worker.md', role: 'override' as const },
    ],
    runs: { family: 'review', via: 'family' as const },
  }
  serve({
    families: {
      ...families,
      families: [
        { name: 'default', color: 'sky', builtin: true, setIn: [] },
        {
          name: 'review',
          color: 'violet',
          builtin: true,
          setIn: ['user', 'recent'],
          modelIn: 'user',
        },
        { name: 'lab', color: 'rose', builtin: false, setIn: ['user', 'team'], modelIn: 'team' },
        { name: 'tiny', color: 'emerald', builtin: true, setIn: ['project'] },
      ],
    },
    definitions: {
      ...discovery,
      definitions: [
        worker,
        {
          ...worker,
          name: 'scout',
          overlays: undefined,
          layers: undefined,
          runs: { family: 'lab', via: 'family' },
        },
      ],
    },
  })
  const panel = await openPanel()
  await refreshFamilies()
  flush()
  const section = (label: string) => sectionOf(panel, label).textContent
  expect(section('Built-in')).toContain('Ultimate')
  expect(section('Built-in')).toContain('Tiny')
  expect(section('User')).toContain('Review')
  expect(section('User')).toContain('set in your settings, then recent')
  expect(section('This project')).toContain('Lab')
  expect(section('This project')).toContain('T')
  const row = (name: string) =>
    panel.querySelector(`[aria-label="Configure ${name} agent definition"]`)!.textContent
  expect(row('worker')).toContain('built-in')
  expect(row('worker')).toContain('user override')
  expect(row('scout')).not.toContain('override')
  await act('User families', 'setOpen', false)
  expect(section('User')).not.toContain('Review')
  expect(uiState.get('ext.subagents.scope.user')).toBe(false)
})

it.each([
  ['trusted', false],
  ['undecided', true],
] as const)(
  'says a built-in agent saves in every project only when it goes to the user folder (project %s)',
  async (projectSetup, everyProject) => {
    serve({
      definitions: { ...discovery, projectSetup },
      definition: {
        source: 'builtin',
        path: '/ultimate/agents/worker.md',
        files: ['builtin'],
        raw: '# build',
        definition: {
          name: 'worker',
          description: 'Build',
          path: '/ultimate/agents/worker.md',
          source: 'builtin',
          instructions: '# build',
        },
      },
    })
    const panel = await openPanel()
    events.emit('subagents:open-definition', { name: 'worker' })
    await settle()
    flush()
    expect(panel.textContent?.includes('reaches every project')).toBe(everyProject)
    expect(panel.textContent).toContain(
      everyProject ? '/user/agents/worker.md' : '/project/agents/worker.md',
    )
  },
)

it('clones an agent into a new, unsaved definition whose name the user picks', async () => {
  const originalFetch = harness.fetch.getMockImplementation()!
  harness.fetch.mockImplementation(async (url, init) => {
    if ((url as string).endsWith('/definitions'))
      return Response.json({
        result: {
          ...discovery,
          definitions: [{ ...created.definition, resident: true, runs: undefined }],
        },
      })
    return originalFetch(url, init)
  })
  await openPanel()
  const panel = document.body
  await act('Clone agent reviewer', 'press')
  expect(writes('saveDefinition')).toEqual([])
  await act('Definition identifier', 'setValue', 'second-opinion')
  expect(panel.textContent).toContain('Choose where it lives')
  expect(
    agent.snapshot().find((item) => !item.offPage && item.label === 'Save agent definition'),
  ).toMatchObject({ disabled: true })
  await act('Destination scope', 'setValue', 'user')
  expect(panel.textContent).toContain("a full copy: later changes to reviewer won't reach it")
  await act('Save agent definition', 'press')
  expect(writes('saveDefinition')).toEqual([
    {
      args: expect.objectContaining({
        name: 'second-opinion',
        scope: 'user',
        create: true,
        instructions: '# review',
        frontmatter: expect.objectContaining({ description: 'Review work', resident: false }),
      }),
      source: 'agent',
    },
  ])
})

it('shows what an override changes over the definition under it', async () => {
  const base = { ...created.definition!, name: 'overlaid', source: 'builtin' as const }
  const originalFetch = harness.fetch.getMockImplementation()!
  harness.fetch.mockImplementation(async (url, init) =>
    (url as string).endsWith('/definition')
      ? Response.json({
          result: {
            ...created,
            source: 'builtin',
            files: ['builtin', 'user'],
            base,
            definition: {
              ...base,
              model: undefined,
              family: 'lead',
              tools: ['read', 'bash', 'web'],
              instructions: '# review\n\n## User additions\n\nAsk first.',
              overlays: ['/user/agents/overlaid.md'],
            },
          } satisfies Shown,
        })
      : originalFetch(url, init),
  )
  const panel = await openPanel()
  events.emit('subagents:open-definition', { name: 'overlaid' })
  await settle()
  flush()
  const section = (label: string) => panel.querySelector(`[aria-label="${label}"]`)?.textContent
  expect(agent.snapshot().find((entry) => entry.label === 'Prompt view')?.value).toBe('changes')
  const settings = section('Settings it changes')
  expect(settings).toContain('What the user override changes · over built-in overlaid')
  expect(settings).toContain('faux/orion→lead family')
  expect(settings).toContain('+ web')
  expect(settings).not.toContain('description')
  const instructions = section('Instructions it changes')
  expect(instructions).toContain('1 inherited line')
  expect(instructions).toContain('Ask first.')
  expect(instructions).not.toContain('# review')
})
