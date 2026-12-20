import { BookOpen, CircleHelp, ListTodo, Palette } from '@lucide/solid'
import type { PinType } from './refs.ts'

export const kinds: Record<PinType, { label: string; hint: string; icon: typeof CircleHelp }> = {
  question: { label: 'Question', hint: 'Ask about this', icon: CircleHelp },
  explain: { label: 'Explain', hint: 'Explain this further', icon: BookOpen },
  'follow-up': { label: 'Follow-up', hint: 'Something to do about this', icon: ListTodo },
  design: { label: 'Design', hint: 'Change how this looks or reads', icon: Palette },
}
