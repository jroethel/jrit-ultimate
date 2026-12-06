import { deadline } from '../../../lib/timers.shared.ts'
import { KEEPALIVE_BYTES } from '../sdk/ui-state.ts'

export function holdSend<T>(
  delayMs: number,
  body: string,
  post: (keepalive: boolean) => Promise<T>,
) {
  let settle!: (keepalive: boolean | undefined) => void
  const released = new Promise<boolean | undefined>((resolve) => {
    settle = resolve
  })
  let held = true
  const release = (keepalive: boolean | undefined) => {
    if (!held) return false
    held = false
    stop()
    window.removeEventListener('pagehide', leave)
    settle(keepalive)
    return true
  }
  const leave = () => release(new TextEncoder().encode(body).length <= KEEPALIVE_BYTES)
  const stop = deadline(delayMs, () => release(false))
  window.addEventListener('pagehide', leave)
  return {
    posted: released.then((keepalive) => (keepalive === undefined ? undefined : post(keepalive))),
    cancel: () => release(undefined),
  }
}
