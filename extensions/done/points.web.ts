import type { JSX } from '@solidjs/web'
import { definePoint } from '../../web/src/sdk/types.ts'
import type { ArtifactPage } from '../artifacts/refs.ts'

export const ArtifactActions = definePoint<{ page: ArtifactPage }, JSX.Element>(
  'done.artifact-actions',
)
export const ArtifactDetails = definePoint<{ page: ArtifactPage; now: number }, JSX.Element>(
  'done.artifact-details',
)
