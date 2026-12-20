import type { JSX } from '@solidjs/web'
import { definePoint } from '@/sdk/solid'

export type AgentRowNoteProps = { agent: string; family: string | undefined }

export const AgentRowNote = definePoint<AgentRowNoteProps, JSX.Element>('subagents.agent-row-note')

export type AgentFamiliesProps = { agent: string; family: string | undefined }

export const AgentFamilies = definePoint<AgentFamiliesProps, JSX.Element>(
  'subagents.agent-families',
)

export const AgentsTop = definePoint<object, JSX.Element>('subagents.agents-top')
