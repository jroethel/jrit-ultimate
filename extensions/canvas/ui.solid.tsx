/** Canvas for other extensions' browser code: open a published page on the canvas. */
import { setUiState, showSurface } from '@/sdk/solid'
import { PAGE } from './page.web.ts'

/** Shows `path` (a page's file on the pages server, such as `/my-page/index.html`) on the canvas surface. */
export function openOnCanvas(path: string) {
  setUiState(PAGE, path)
  showSurface('canvas')
}
