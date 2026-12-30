# Styling and `data-ui` theming hooks

Part of the [extension guide](../../extensions/README.md).

- Use the Solid kit first: `@/components/ui/<name>.solid.tsx` (button, checkbox, collapsible, command, dialog,
  dropdown-menu, kbd, popover, switch, tooltip). It wraps ui-sdk with Ultimate's theme. Read the `solid-ui` skill
  before adding a control the kit doesn't have. Use `@lucide/solid` for icons.
- Style with Tailwind utilities and the theme tokens: `bg-background`, `bg-card`, `bg-muted`, `bg-terminal`,
  `text-foreground`, `text-muted-foreground`, `border-border`, `text-brand` (the one accent), `text-success`,
  `text-warning`, `text-error`, `text-diff-add`, `text-diff-del`. Opacity modifiers work: `bg-error/10`. They follow
  the light and dark themes; never hard-code colours.
- A text link that takes the user somewhere (a site, a conversation, a file, a place in the app) uses `text-link`, or
  `variant="link"` on a Button; one drawn as a chip adds `no-underline`. Filled and outlined buttons, icons, whole rows
  and controls that act in place are not links.
- No new CSS files, no inline style objects for colours.
- A theme extension (a CSS file imported from its `web.solid.tsx`) targets the app through stable `data-ui` hooks, never
  Tailwind classes: `titlebar`, `surface-tabs`, `wordmark`, `ultimate-button`, `sidebar-row`, `sidebar-section-header`,
  `conversation-header`, `conversation`, `empty-state`, `transcript` (the entries' column), `transcript-steps` (an
  opened step list), `transcript-meta` (the transcript's small dividers, folds and summary lines), `work-collapse`,
  `live-work` with its `live-work-inlay` and `live-work-status`, `tool`, `card`, `message-card` (with `data-sender`) and
  its `message-card-body`, `offscreen-questions`, `composer` and its `composer-top`, `prompt-box` with its
  `prompt-hairline` and `prompt-heard`, `reference-picker`, `file-chip`, `file-chip-image`, `palette` and `status-line`;
  selected rows and tabs carry `data-selected`, the sidebar's status dots `data-status` (`working`, `waiting`, `paused`,
  `done`, `failed` or `idle`) and the final answer `data-final`. Keep these when changing that markup.
- Fonts come from two variables: set `--font-sans` (the interface) and `--font-mono` (code, the review diff and
  meta) on `:root` to change every font.
- Dense and quiet: 12–14 px, monospace (`font-mono`) for meta such as paths, counts, ids, and durations; proportional
  for prose. Subtle borders (`border-border/70`), little motion.
