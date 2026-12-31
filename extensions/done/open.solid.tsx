import { showSurface, useUiState } from '@/sdk/solid'
import { ARTIFACTS, ART_SCOPE, ART_SELECTED, ART_UNREAD } from './artifacts.web.ts'
import type { ScopeFilter } from './artifacts.web.ts'
import { FILTER, SELECTED, SURFACE, UNREAD } from './items.web.ts'
import type { Filter, Selection } from './items.web.ts'

export function useOpenDone() {
  const [, setSelected] = useUiState<Selection>(SELECTED, null)
  const [, setFilter] = useUiState<Filter>(FILTER, 'all')
  const [, setUnreadOnly] = useUiState<boolean>(UNREAD, false)
  return (id: number) => {
    setFilter('all')
    setUnreadOnly(false)
    setSelected({ id, open: true })
    showSurface(SURFACE)
  }
}

export function useOpenArtifact() {
  const [, setSelected] = useUiState<{ key: string; open: boolean } | null>(ART_SELECTED, null)
  const [, setScope] = useUiState<ScopeFilter>(ART_SCOPE, 'all')
  const [, setUnreadOnly] = useUiState<boolean>(ART_UNREAD, false)
  return (path: string) => {
    setScope('all')
    setUnreadOnly(false)
    setSelected({ key: path, open: true })
    showSurface(ARTIFACTS)
  }
}
