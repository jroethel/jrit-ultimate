import { showSurface, useUiState } from '@/sdk/solid'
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
