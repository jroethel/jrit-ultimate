import { homedir } from 'node:os'
import { expect, it } from 'vitest'
import { configPathRefusal, isConfigPath } from '../config-paths.ts'

const roots = { cwd: '/work/my-app', project: '/work/my-app', userHome: homedir() }
const scratch = { ...roots, userHome: '/tmp/scratch-home' }
const allowed = (path: string) => isConfigPath(path, roots)

it('lets @ultimate write configuration and refuses code', () => {
  expect(allowed('~/.ultimate/settings.json')).toBe(true)
  expect(allowed(`${homedir()}/.ultimate/skills/deploy/SKILL.md`)).toBe(true)
  expect(isConfigPath('~/.ultimate/settings.json', scratch)).toBe(false)
  expect(isConfigPath('/tmp/scratch-home/.ultimate/settings.json', scratch)).toBe(true)
  expect(allowed('.ultimate/agents/reviewer.md')).toBe(true)
  expect(allowed('file:///work/my-app/.ultimate/settings.json')).toBe(true)
  expect(allowed('.gitignore')).toBe(true)
  expect(allowed(`${homedir()}/.gitignore`)).toBe(false)
  expect(allowed('/work/my-app/src/index.ts')).toBe(false)
  expect(allowed('.ultimate/extensions/deploys/server.ts')).toBe(false)
  expect(allowed('.ultimate/./extensions/deploys/server.ts')).toBe(false)
  expect(allowed(`${homedir()}/.ultimate/projects/my-app/worktrees/12/src/index.ts`)).toBe(false)
})

it("lets @ultimate write an extension's settings.json and nothing else in extensions/", () => {
  expect(allowed('~/.ultimate/extensions/routes/settings.json')).toBe(true)
  expect(allowed('.ultimate/extensions/routes/settings.json')).toBe(true)
  expect(allowed('~/.ultimate/extensions/routes/server.ts')).toBe(false)
  expect(allowed('~/.ultimate/extensions/routes/sub/settings.json')).toBe(false)
  expect(allowed('~/.ultimate/extensions/settings.json')).toBe(false)
  expect(allowed('.ultimate/extensions/routes/../deploys/server.ts')).toBe(false)
  expect(allowed('~/.ultimate/projects/my-app/settings.json')).toBe(false)
})

it('states the rule as trees with two exceptions, so an operations file reads as configuration', () => {
  expect(allowed('.ultimate/ops/ultimate.service')).toBe(true)
  const refusal = configPathRefusal('/work/my-app/src/index.ts', roots)
  expect(refusal).toContain('/work/my-app/.gitignore')
  expect(refusal).toContain('/work/my-app/.ultimate/')
  expect(refusal).toContain(`${homedir()}/.ultimate/`)
  expect(refusal).toContain(
    'except their extensions/ (only extensions/<name>/settings.json there) and projects/',
  )
  expect(refusal).toContain('a systemd unit')
})
