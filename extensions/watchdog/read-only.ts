import type { AssistantMessage } from '@earendil-works/pi-ai'
import { parse } from 'unbash'

const readingTools = new Set(['read', 'memory', 'web_search', 'web_fetch'])

const readingPrograms = new Set(
  'basename cat cd cmp comm cut df diff dirname du echo egrep false fgrep free grep head id jq ls md5sum nl pgrep ps pwd readlink realpath rev seq sha256sum sleep stat tac tail tr true type uname uptime wc which whoami'.split(
    ' ',
  ),
)

const readingGit = new Set(
  'blame cat-file describe diff for-each-ref grep log ls-files ls-tree merge-base name-rev rev-list rev-parse shortlog show show-ref status'.split(
    ' ',
  ),
)
const readingGh = /^((pr|issue|run|release) (view|list)|pr (diff|checks|status)|repo view)$/

const sedAddress = String.raw`(\d+|\$|/[^/]*/)`
const sedPrints = new RegExp(`^(${sedAddress}(,${sedAddress})?[pq=];?\\s*)+$`)

const has = (args: readonly string[], flag: RegExp) => args.some((arg) => flag.test(arg))
const operands = (args: readonly string[]) => args.filter((arg) => !arg.startsWith('-'))

function gitReads(args: readonly string[]): boolean {
  if (args[0] === '-C') return gitReads(args.slice(2))
  if (args[0] === '--no-pager') return gitReads(args.slice(1))
  const [name = '', ...rest] = args
  if (name === 'branch')
    return rest.every((arg) => /^(-[arv]+|--(all|list|show-current))$/.test(arg))
  if (name === 'remote') return rest.every((arg) => arg === '-v')
  if (name === 'worktree' || name === 'stash') return rest.join(' ') === 'list'
  return readingGit.has(name) && !has(rest, /^(--(ou|op|ext)|-[^-]*O)/)
}

const evaluatesNoVariable = (args: readonly string[]) => !has(args, /^-[vR]/)

const readsWhen: Record<string, (args: readonly string[]) => boolean> = {
  '[': evaluatesNoVariable,
  awk: (args) =>
    !has(args, /[>|@]|system|getline/) &&
    args.every((arg) => !arg.startsWith('-') || /^-[Fv]/.test(arg)),
  date: (args) => !has(args, /^(-[^-]*s|--s)/) && !has(operands(args), /^\d/),
  fd: (args) => !has(args, /^(-[^-]*[xX]|--exec)/),
  find: (args) => !has(args, /^-(exec|ok|delete|fprint|fls)/),
  gh: (args) => readingGh.test(args.slice(0, 2).join(' ')) && !has(args, /^(-[^-]*w|--w)/),
  git: gitReads,
  hostname: (args) => args.every((arg) => /^-[fsdiI]$/.test(arg)),
  printf: evaluatesNoVariable,
  rg: (args) => !has(args, /^--(pre|hostname-bin)/),
  sed: ([flag = '', script = '', ...rest]) =>
    /^-(n|nE|En)$/.test(flag) && sedPrints.test(script) && !has(rest, /^-/),
  sort: (args) => !has(args, /^(-[^-]*o|--o|--c)/),
  test: evaluatesNoVariable,
  uniq: (args) => args.filter((arg) => !/^-./.test(arg)).length <= 1 && !args.includes('--'),
}

type Json = null | string | number | boolean | Json[] | { [key: string]: Json }
type Node = { [key: string]: Json }
type Word = { type: string; text: string; value?: string }

const mayExpandToAFlag = ({ text }: Word) => !/^'[^']*'$/.test(text) && /[$`{]|^[*?[]/.test(text)
const mayExpandToWords = ({ text }: Word) => /^[$`{*?[]/.test(text)
const evaluators = new Set(['[', 'test', 'printf'])

const isPlainVariable = (name: Json | undefined) =>
  typeof name === 'string' && /^([A-Z]|[a-z][a-z_0-9]*)$/.test(name)

function commandReads(command: Node) {
  const prefix = command.prefix as Node[]
  const assigned = prefix.filter((part) => part.type === 'Assignment')
  if (!command.name)
    return assigned.every(
      ({ name, index, value }) =>
        isPlainVariable(name) && !index && (value as Node | undefined)?.type !== 'ArrayValue',
    )
  const name = (command.name as Word).value ?? ''
  const args = (command.suffix as Word[]).filter(
    (part) => part.type === 'Word' || part.type === 'Assignment',
  )
  if (assigned.length) return false
  if (readingPrograms.has(name)) return true
  return (
    Object.hasOwn(readsWhen, name) &&
    !args.some(evaluators.has(name) ? mayExpandToWords : mayExpandToAFlag) &&
    readsWhen[name](args.map((arg) => arg.value ?? arg.text))
  )
}

function redirectReads({ operator, target }: Node) {
  const to = (target as Word | undefined)?.value ?? ''
  if (operator === '<') return !/[$`]|^\/dev\/(tcp|udp)/.test(to)
  return to === '/dev/null' || (operator === '>&' && /^\d$/.test(to))
}

const substitutions: Json[] = [
  'CommandExpansion',
  'ProcessSubstitution',
  'ArithmeticCommandExpansion',
]
const definitions: Json[] = ['Function', 'Coproc']
const arithmetic: Json[] = ['ArithmeticExpansion', 'ArithmeticCommand', 'ArithmeticFor']
const evaluatingOperations: Json[] = ['Slice', 'Transform', 'Names', 'Unknown']
const evaluatingTests = /^-(eq|ne|lt|le|gt|ge|v|R)$/

function readsByItself(node: Node) {
  if (node.type === 'Command') return commandReads(node)
  if (node.type === 'Redirect') return redirectReads(node)
  if (substitutions.includes(node.type)) return !!node.script
  if (node.type === 'For' || node.type === 'Select')
    return isPlainVariable((node.name as Word).value)
  if (node.type === 'TestUnary' || node.type === 'TestBinary')
    return !evaluatingTests.test(node.operator as string)
  if (node.type === 'ParameterExpansion') return !node.prefix && !node.index
  if (arithmetic.includes(node.type) || evaluatingOperations.includes(node.type)) return false
  return !definitions.includes(node.type) && node.background !== true
}

function nodeReads(node: Json): boolean {
  if (node === null || typeof node !== 'object') return true
  if (Array.isArray(node)) return node.every(nodeReads)
  const itselfReads = readsByItself(node)
  return itselfReads && Object.values(node).every(nodeReads)
}

export function commandOnlyReads(command: string) {
  const script = parse(command)
  return !script.errors?.length && nodeReads(JSON.parse(JSON.stringify(script)) as Json)
}

export const onlyReads = (message: AssistantMessage) =>
  message.content.every((part) => {
    if (part.type !== 'toolCall') return true
    const { command, background } = part.arguments as { command?: unknown; background?: unknown }
    return part.name === 'bash'
      ? !background && typeof command === 'string' && commandOnlyReads(command)
      : readingTools.has(part.name)
  })
