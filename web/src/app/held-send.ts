import { deadline } from '../../../lib/timers.shared.ts'

const KEEPALIVE_BYTES = 60 * 1024

export function holdSend<T>(
  delayMs: number,
  bytes: number,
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
  const leave = () => release(bytes <= KEEPALIVE_BYTES)
  const stop = deadline(delayMs, () => release(false))
  window.addEventListener('pagehide', leave)
  return {
    posted: released.then((keepalive) => (keepalive === undefined ? undefined : post(keepalive))),
    cancel: () => release(undefined),
  }
}
