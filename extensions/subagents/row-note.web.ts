import type { JSX } from '@solidjs/web'
import { definePoint } from '@/sdk/solid'

export type AgentRowNoteProps = { agent: string; family: string | undefined }

export const AgentRowNote = definePoint<AgentRowNoteProps, JSX.Element>('subagents.agent-row-note')
