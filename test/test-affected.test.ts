import { expect, it } from 'vitest'
import { extensionFolders, heavy, locks, wholeSuites } from '../scripts/test.ts'

// An edit to extensions/models/server.ts selected 199 of 337 fast tests and ran them without the lock.
it('locks a selection of a quarter of the suite or more', () => {
  expect(heavy(199, 337)).toBe(true)
  expect(heavy(85, 337)).toBe(true)
  expect(heavy(84, 337)).toBe(false)
  expect(heavy(61, 61)).toBe(true)
})

// Three e2e runs at once (lander, a branch's test:affected and its test:e2e) took the load to 44 and timed out tests that pass alone.
it('locks every e2e run, however small', async () => {
  expect(await locks('e2e', ['test/e2e/supervisor-recovery.test.ts'])).toBe(true)
})

it('runs whole suites for changes tests reach without an import, naming the path that did it', () => {
  expect(wholeSuites(['lint/ultimate.ts']).suites).toEqual(['fast', 'e2e'])
  expect(wholeSuites(['web/src/sdk/hooks.ts']).suites).toEqual(['fast', 'e2e'])
  expect(wholeSuites(['web/src/app/shell.solid.tsx']).suites).toEqual(['e2e'])
  expect(wholeSuites(['extensions/fast/server.ts', 'docs/running.md']).suites).toEqual([])
  // 4328c92's log said only "a shared layer changed"; lib/stale-refs.ts was the reason.
  expect(wholeSuites(['extensions/workspaces/lander.ts', 'lib/stale-refs.ts'])).toMatchObject({
    suites: ['fast', 'e2e'],
    path: 'lib/stale-refs.ts',
  })
})

it('selects every extension that depends on a changed one, however indirectly', () => {
  const folders = extensionFolders(['extensions/workspaces/server.ts'], process.cwd())
  expect(folders).toContain('extensions/workspaces/test/')
  expect(folders).toContain('extensions/lineage/test/')
  expect(folders).toContain('extensions/status/test/')
  expect(extensionFolders(['extensions/sounds/voiced.ts'], process.cwd())).not.toContain(
    'extensions/workspaces/test/',
  )
})

it('treats a deleted project extension folder as empty', () => {
  expect(extensionFolders(['.ultimate/extensions/gone/server.ts'], '/nonexistent')).toEqual([])
})
