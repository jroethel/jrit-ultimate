import { expect, it } from 'vitest'
import type { ArtifactPage } from '../../artifacts/refs.ts'
import { artifactsOf, groupArtifacts, inScope, searchedArtifacts } from '../artifacts.web.ts'
import type { Item } from '../refs.ts'

const page = (slug: string, scope: ArtifactPage['scope'], updated?: number): ArtifactPage => ({
  slug,
  title: `Page ${slug}`,
  scope,
  available: [scope],
  addresses: { [scope]: `/${slug}/` },
  pages: ['index.html'],
  path: `/${slug}/`,
  folder: `/pages/${slug}`,
  ...(updated !== undefined && { updated }),
  project: 'my-app',
})

it('takes unread from the Done row of the same slug, orders newest first and groups by scope in a fixed order', () => {
  const row: Item = {
    id: 9,
    kind: 'artefact',
    title: 'Page b',
    slug: 'b',
    links: [],
    notes: [],
    at: 500,
    read: false,
  }
  const pages = artifactsOf(
    [page('a', 'local', 100), page('b', 'global'), page('c', 'project', 900)],
    [row],
  )
  expect(pages.map((p) => [p.slug, p.at, p.read, p.row])).toEqual([
    ['c', 900, true, undefined],
    ['b', 500, false, 9],
    ['a', 100, true, undefined],
  ])
  expect(groupArtifacts(pages, 'scope', 1000).map((group) => group.label)).toEqual([
    'Project',
    'Local',
    'Global',
  ])
  expect(inScope(pages, 'local').map((p) => p.slug)).toEqual(['a'])
  const shared = { ...pages[0], available: ['project', 'global'] as const }
  expect(
    inScope([...pages, { ...shared, available: [...shared.available] }], 'global').map(
      (p) => p.slug,
    ),
  ).toEqual(['b', 'c'])
  expect(searchedArtifacts(pages, 'PROJECT page').map((p) => p.slug)).toEqual(['c'])
})
