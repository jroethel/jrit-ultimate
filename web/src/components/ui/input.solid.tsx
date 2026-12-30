import { Eye, EyeOff } from '@lucide/solid'
import { Input as InputRoot } from '@ui-sdk/solid/input'
import { Textarea as TextareaRoot } from '@ui-sdk/solid/textarea'
import {
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
} from '@ui-sdk/solid/password-input'
import { cn } from 'cn'
import { omit } from 'solid-js'
import type { ComponentProps } from 'solid-js'
import { sendsText, writingAs } from '../../sdk/hooks.ts'

const field =
  'h-7 w-full min-w-0 rounded-md border border-input bg-background px-2 font-mono text-[0.75rem] outline-none placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 aria-invalid:border-error data-disabled:opacity-60'

type InputProps = ComponentProps<typeof InputRoot> & { class?: string }

function Input(props: InputProps) {
  const rest = omit(props, 'class', 'onValueChange')
  return (
    <InputRoot
      autocomplete="off"
      spellcheck={false}
      {...rest}
      class={cn(field, props.class)}
      onValueChange={(value, details) => {
        const change = props.onValueChange
        writingAs(details.source, () => change?.(value, details))
      }}
    />
  )
}

type FieldKey = KeyboardEvent & { currentTarget: HTMLTextAreaElement }
type TextareaProps = Omit<
  ComponentProps<typeof TextareaRoot>,
  'onSubmit' | 'submitShortcut' | 'onKeyDown'
> & { class?: string; submits?: boolean; onKeyDown?: (event: FieldKey) => void }

const pressSubmit = (form: HTMLFormElement | null) =>
  form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.click()

function Textarea(props: TextareaProps) {
  const rest = omit(props, 'class', 'onValueChange', 'submits', 'onKeyDown')
  return (
    <TextareaRoot
      {...rest}
      onKeyDown={(event) => {
        props.onKeyDown?.(event)
        if (!props.submits || event.defaultPrevented || !sendsText(event)) return
        event.preventDefault()
        pressSubmit(event.currentTarget.form)
      }}
      class={cn(
        field,
        'h-auto resize-y py-2 font-sans text-[0.8125rem] leading-relaxed',
        props.class,
      )}
      onValueChange={(value, details) => {
        const change = props.onValueChange
        writingAs(details.source, () => change?.(value, details))
      }}
    />
  )
}

type SecretInputProps = Omit<ComponentProps<typeof PasswordInput>, 'children'> & {
  'aria-label': string
  placeholder?: string
  class?: string
  ref?: (element: HTMLInputElement) => void
  onKeyDown?: (event: KeyboardEvent) => void
}

function SecretInput(props: SecretInputProps) {
  const rest = omit(
    props,
    'aria-label',
    'placeholder',
    'class',
    'ref',
    'onKeyDown',
    'onValueChange',
  )
  return (
    <PasswordInput
      autoComplete="one-time-code"
      {...rest}
      onValueChange={(value, details) => {
        const change = props.onValueChange
        writingAs(details.source, () => change?.(value, details))
      }}
    >
      <span class={cn('flex min-w-0 flex-1 items-center gap-1', props.class)}>
        <PasswordInputControl
          aria-label={props['aria-label']}
          class={field}
          data-1p-ignore
          data-bwignore
          data-lpignore="true"
          onKeyDown={props.onKeyDown}
          placeholder={props.placeholder}
          ref={props.ref}
          spellcheck={false}
        />
        <PasswordInputToggle
          aria-label={`Show ${props['aria-label']}`}
          class="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {(state) => (state.visible ? <EyeOff class="size-3.5" /> : <Eye class="size-3.5" />)}
        </PasswordInputToggle>
      </span>
    </PasswordInput>
  )
}

export { Input, SecretInput, Textarea }
