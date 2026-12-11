import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { ScreenAction, SendAction, SessionsAction } from './refs.ts'

export default defineExtension({ name: 'rex' })

const LINES = 300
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
    const { stdout } = await ctx.exec('rex', [
      '--autostart=false',
      'capture',
      '-s',
      sessionOf(args),
      '--format=vt',
      '--trim',
    ])
    return { vt: stdout.trimEnd().split('\n').slice(-LINES).join('\n') }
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
