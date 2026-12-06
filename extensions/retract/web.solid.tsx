import { Undo2 } from '@lucide/solid'
import { createMemo } from 'solid-js'
import { ComposerSend, defineWebExtension, provide, ROOT, useAction, useSystem } from '@/sdk/solid'
import { RetractMessageAction } from './dialog.solid.tsx'
import { RetractPanel } from './panel.solid.tsx'
import { GetAction } from './refs.ts'
import { RetractRow } from './row.solid.tsx'
import { retract, retractable, track } from './sends.web.ts'

function useComposerSend() {
  const system = useSystem()
  const settings = useAction(GetAction, null, {
    conversation: ROOT,
    on: () =>
      system()?.extensions.find((extension) => extension.name === 'retract')?.server?.loadedAt,
  })
  return createMemo(() => {
    const current = settings.data()
    if (!current) return undefined
    const { sendDelayMs, windowMs } = current
    return {
      delayMs: sendDelayMs,
      sent: (send: Parameters<typeof track>[0]) => track(send, sendDelayMs, windowMs),
    }
  })
}

export default defineWebExtension({
  slots: { 'composer.top': { component: RetractRow, order: -2 } },
  panels: [{ id: 'retract', title: 'Retract', icon: Undo2, tab: false, component: RetractPanel }],
  messageActions: [RetractMessageAction],
  provides: [provide(ComposerSend, useComposerSend)],
  commands: [
    {
      id: 'retract.open',
      title: 'Retract settings…',
      run: (shell) => {
        shell.showSurface('agent')
        shell.openPanel('retract')
      },
    },
    {
      id: 'retract.last',
      title: 'Retract the message just sent',
      keys: 'ctrl+c',
      when: (context) =>
        window.getSelection()?.isCollapsed !== false && retractable(context.conversationId),
      run: (context) => retract(context.conversationId),
    },
  ],
})
