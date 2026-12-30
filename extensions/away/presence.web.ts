import { onSettled } from 'solid-js'
import { api } from '@/sdk/solid'
import { HereAction } from './refs.ts'

const REPORT_AT_MOST_EVERY_MS = 60_000
const SIGNS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'pointermove'] as const

const openedByTheUser = () =>
  performance
    .getEntriesByType('navigation')
    .some((entry) => 'type' in entry && entry.type === 'navigate')

export function Presence() {
  let reportedAt = 0
  const report = () => {
    if (Date.now() - reportedAt < REPORT_AT_MOST_EVERY_MS) return
    reportedAt = Date.now()
    api.action(HereAction).catch((error: unknown) => {
      reportedAt = 0
      console.warn('Away: could not record that the user is here', error)
    })
  }
  const sign = (event: Event) => {
    const layoutMovedUnderAStillPointer =
      event instanceof PointerEvent &&
      event.type === 'pointermove' &&
      !event.movementX &&
      !event.movementY
    if (event.isTrusted && !layoutMovedUnderAStillPointer) report()
  }
  const shown = () => {
    if (document.visibilityState === 'visible') report()
  }
  onSettled(() => {
    const options = { capture: true, passive: true }
    for (const type of SIGNS) window.addEventListener(type, sign, options)
    document.addEventListener('visibilitychange', shown)
    if (openedByTheUser()) shown()
    return () => {
      for (const type of SIGNS) window.removeEventListener(type, sign, options)
      document.removeEventListener('visibilitychange', shown)
    }
  })
  return null
}
