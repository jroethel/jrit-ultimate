import { shortcutMap } from './actions.ts'
import { formatKeys } from './keys.ts'
import { useExternal } from './page.ts'
import { touchKeyboard } from './viewport.ts'

/** The entry of the user's shortcuts that says which keys send text: `mod+enter`, or Enter when it is absent. */
export const SEND_TEXT = 'text.send'

const sendKey = () =>
  touchKeyboard() || shortcutMap.get()[SEND_TEXT] === 'mod+enter' ? 'mod+enter' : 'enter'

/**
 * Whether this key press sends the text of its multi-line field, by the user's setting; any other Enter starts a line.
 * On a touch keyboard Enter always does, since nothing else there can.
 */
export const sendsText = (event: KeyboardEvent) =>
  event.key === 'Enter' &&
  !event.shiftKey &&
  !event.isComposing &&
  (event.metaKey || event.ctrlKey || sendKey() === 'enter')

/** The keys that send text now and the ones that start a new line, as a hint shows them. */
export const useSendHint = () => {
  const key = useExternal(sendKey, shortcutMap.subscribe)
  return {
    send: () => formatKeys(key()).join(' '),
    newLine: () => formatKeys(key() === 'enter' ? 'shift+enter' : 'enter').join(' '),
  }
}
