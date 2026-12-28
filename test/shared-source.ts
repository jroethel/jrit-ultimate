import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'
import { copySource } from './source-copy.ts'
import { testTempPrefix } from './sweep-temp.ts'

declare module 'vitest' {
  interface ProvidedContext {
    /** One source copy for every server of the run that changes none of its files. */
    sharedSource?: string
  }
}

/** Copy the source once per run, outside any hook's time limit; a watch session's copy would go stale. */
export default async function copyOnce(project: TestProject) {
  if (project.vitest.config.watch) return undefined
  const folder = await realpath(await mkdtemp(join(tmpdir(), `${testTempPrefix}${process.pid}-`)))
  const root = join(folder, 'source')
  await copySource(root)
  project.provide('sharedSource', root)
  return () => rm(folder, { recursive: true, force: true })
}
