import { createEffect, createMemo } from 'solid-js'
import type { Accessor } from 'solid-js'
import { useUiState, writingAs } from '@/sdk/solid'
import { SELECTED, selectionAfterChange, shown } from './items.web.ts'
import type { Entry, Filter, Selection } from './items.web.ts'

export function useSelection(
  entries: Accessor<readonly Entry[]>,
  filter: Accessor<Filter>,
  loaded: Accessor<boolean>,
) {
  const [selected, setSelected] = useUiState<Selection>(SELECTED, null)
  createEffect(
    () => (loaded() ? selectionAfterChange(entries(), selected(), filter()) : undefined),
    (next) => {
      if (next) writingAs('app', () => setSelected(next))
    },
  )
  const item = createMemo(() => shown(entries(), selected(), filter()))
  return { item, selected, setSelected }
}
