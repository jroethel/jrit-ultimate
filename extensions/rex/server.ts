import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { ScreenAction, SendAction, SessionsAction } from './refs.ts'

export default defineExtension({ name: 'rex' })

const LINES = 300
const TAIL = 48 * 1024
const FORWARD = new RegExp(String.raw`${String.fromCharCode(27)}\[(\d*)C`, 'g')
const SESSION = /^session:[0-9a-f-]{36}$/
const KEY = /^[A-Za-z0-9[\]]+(\+[A-Za-z0-9[\]]+)*$/

function sessionOf(args: unknown) {
  const session = (args as { session?: unknown } | null)?.session
  if (typeof session !== 'string' || !SESSION.test(session))
    throw new Error('session must be a Rex session id (session:<uuid>, from rex/sessions)')
  return session
}

export const userActions = ['send']
export const pollActions = ['sessions', 'screen']
export const actions = {
  sessions: implementAction(SessionsAction, async (_args, ctx) => {
    try {
      const { stdout } = await ctx.exec('rex', ['--autostart=false', 'ls', '--json'])
      const { sessions } = JSON.parse(stdout) as {
        sessions: { session_id: string; label: string }[]
      }
      return {
        status: 'ok' as const,
        sessions: sessions.map((session) => ({ id: session.session_id, label: session.label })),
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { status: 'setup' as const, reason: 'The rex CLI is not on PATH. Install Rex.' }
      return {
        status: 'setup' as const,
        reason: `rex ls failed: ${(error as Error).message.slice(0, 300)}. Start the Rex server (rex server start).`,
      }
    }
  }),
  screen: implementAction(ScreenAction, async (args, ctx) => {
    const session = sessionOf(args)
    const call = async (method: string, input: object) => {
      const { stdout } = await ctx.exec('rex', [
        '--autostart=false',
        'api',
        'call',
        '-s',
        session,
        method,
        JSON.stringify(input),
      ])
      return JSON.parse(stdout) as Record<string, unknown>
    }
    const view = (await call('session.view', {})) as {
      active_window_id: string
      windows: { window_id: string; focused_block_id: string }[]
    }
    const block = view.windows.find((window) => window.window_id === view.active_window_id)
    if (!block) throw new Error('This Rex session has no window: open one in Rex')
    const terminal = (method: string, input: object) =>
      call('block.method', { block_id: block.focused_block_id, method, args: input })
    const whole = (await terminal('format', { format: 'vt', trim: true, max_bytes: TAIL })) as {
      content: string
      id?: number
      total?: number
    }
    let vt = whole.content
    if (whole.id !== undefined && whole.total !== undefined && whole.total > TAIL) {
      const tail = (await terminal('blob_read', {
        id: whole.id,
        offset: whole.total - TAIL,
        max_bytes: TAIL,
      })) as { data: string }
      vt = tail.data.slice(tail.data.indexOf('\n') + 1)
    }
    return {
      vt: vt
        .replace(FORWARD, (_move, count: string) => ' '.repeat(Math.min(Number(count) || 1, 500)))
        .trimEnd()
        .split(/\r?\n/)
        .slice(-LINES)
        .join('\n'),
    }
  }),
  send: implementAction(SendAction, async (args, ctx) => {
    const session = sessionOf(args)
    const { text, keys } = args as { text?: unknown; keys?: unknown }
    if (typeof text === 'string' && text.length > 0 && text.length <= 4096) {
      await ctx.exec('rex', ['--autostart=false', 'send', '-s', session, '--', text])
    } else if (
      Array.isArray(keys) &&
      keys.length > 0 &&
      keys.length <= 64 &&
      keys.every((key) => typeof key === 'string' && KEY.test(key))
    ) {
      await ctx.exec('rex', ['--autostart=false', 'send-key', '-s', session, ...(keys as string[])])
    } else throw new Error('send takes text (1 to 4096 characters) or keys (1 to 64 Rex key names)')
    return null
  }),
}
