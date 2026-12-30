import data from './parts.json' with { type: 'json' }

export type Part = {
  key: string
  name: string
  id?: string
  selector?: string
  file?: string
  surface?: boolean
  edge?: 'left' | 'top'
  of?: string[]
}

export type Names = Record<string, string>

export const parts: readonly Part[] = data as Part[]
export const partOf = (key: string) => parts.find((part) => part.key === key)

export const selectorOf = (part: Part) =>
  part.selector ?? (isLabel(part) ? `[data-ui="${part.id}"]` : part.id!)
const isLabel = (part: Part) => /^[a-z][\w-]*$/.test(part.id ?? '')

export const nameOf = (part: Part, names: Names) => names[part.key] ?? part.name

export const usableNames = (value: unknown): Names =>
  Object.fromEntries(
    Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string' && !!entry[1].trim(),
    ),
  )
