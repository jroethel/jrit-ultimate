/** The user's own names for the parts of the UI, kept under `"parts"` in `~/.ultimate/settings.json`. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** No arguments → part key → the user's name for it; a part missing here keeps the name in `parts.json`. */
export const NamesAction = actionRef<null, Record<string, string>>('parts', 'names')
/** `{ key, name }` → the names after renaming one part; an empty name, or the one in `parts.json`, drops the user's. */
export const RenameAction = actionRef<{ key: string; name: string }, Record<string, string>>(
  'parts',
  'rename',
)
