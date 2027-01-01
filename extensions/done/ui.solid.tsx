/** Done for other extensions' Solid code: the mark on settings this fork adds, opening a row or a page, and points on a page. */

/** The small "jrit" tag beside a control for a setting listed in FORK.md. */
export { JritTag } from './jrit-tag.solid.tsx'
/** Returns `(id) => void`, which shows the Done tab at row `id`, clearing a filter that would hide it. */
export { useOpenDone } from './open.solid.tsx'
/** Returns `(path) => void`, which shows the page at address `path` on the Artifacts tab, clearing a filter that would hide it. */
export { useOpenArtifact } from './open.solid.tsx'
/** Buttons for a page this machine has, after Open page and Open on canvas in the Artifacts tab's reading pane. */
export { ArtifactActions } from './points.web.ts'
/** Sections of a page's reading pane in the Artifacts tab, below where it exists. */
export { ArtifactDetails } from './points.web.ts'
