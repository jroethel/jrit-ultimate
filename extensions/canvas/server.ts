import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineDoc, defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Tx } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { parseConversationId } from '../../lib/ids.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { UserInputEvent } from '../../shared/events.ts'
import type { ArtifactPage, TrashedPage } from '../artifacts/api.ts'
import { picker } from './picker.shared.ts'
import { anchorOf, framed, noteOf, pageOf, pinsText, typeOf } from './pins.shared.ts'
import { CanvasDoc, DraftAction, EditAction, PageAction, PinAction, SendAction } from './refs.ts'
import type { CanvasState, Pin, SentPins } from './refs.ts'

export default defineExtension({ name: 'canvas' })

export const Canvas = defineDoc<CanvasState>({
  kind: CanvasDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ next: 1, pages: {} }),
})
export const docs = [Canvas]

const MAX_HTML = 8 * 1024 * 1024

async function pageAt(tx: Tx, path: string) {
  const state = await tx.doc(Canvas, ROOT_CONVERSATION_ID)
  state.pages[path] ??= { pins: [] }
  return { pins: state.pages[path].pins, number: () => state.next++, page: state.pages[path] }
}

async function published(host: ExtensionHost, path: string, signal: AbortSignal) {
  const { pages, trash } = (await host.invoke('artifacts', 'list', null, signal)) as {
    pages: ArtifactPage[]
    trash: TrashedPage[]
  }
  const page = pages
    .filter((candidate) => path.startsWith(candidate.path))
    .toSorted((a, b) => b.path.length - a.path.length)[0]
  const gone = page ? undefined : trash.find((candidate) => path.startsWith(candidate.path))
  if (gone)
    throw new Error(
      `${gone.title} ${gone.gone.why === 'expired' ? 'expired' : 'was deleted'} on ${new Date(gone.gone.at).toLocaleDateString('en', { day: 'numeric', month: 'long' })}. ${gone.gone.until > Date.now() ? 'Restore it from the Trash on the Artifacts tab.' : 'Publish it again to bring it back.'}`,
    )
  if (!page)
    throw new Error(
      `No published page at ${path}; open one from the Artifacts tab, or publish it first.`,
    )
  if (!page.desktop)
    throw new Error('The pages server has no address yet; try again once it has started.')
  return page
}

const script = (scheme: 'dark' | 'light') => `(${picker.toString()})(${JSON.stringify(scheme)})`

export const actions = {
  page: implementAction(PageAction, async (args, { host, signal }) => {
    const path = pageOf(args)
    const scheme = (args as { scheme?: unknown }).scheme === 'light' ? 'light' : 'dark'
    const page = await published(host, path, signal)
    const file = path.endsWith('/') ? `${path}${page.pages[0] ?? ''}` : path
    const url = new URL(file, page.desktop)
    const response = await fetch(url, { signal })
    if (!response.ok)
      throw new Error(`The pages server answered ${response.status} for ${file}; is it published?`)
    const html = await response.text()
    if (html.length > MAX_HTML)
      throw new Error(
        `${file} is ${Math.round(html.length / 1e6)} MB; the canvas frames pages up to 8 MB.`,
      )
    return { html: framed(html, url.href, script(scheme)), title: page.title }
  }),
  draft: implementAction(DraftAction, (args, { host }) => {
    const path = pageOf(args)
    const anchor = anchorOf((args as { anchor?: unknown }).anchor)
    const note = noteOf((args as { note?: unknown }).note, true)
    const type = typeOf((args as { type?: unknown }).type)
    return host.harness().commit(async (tx) => {
      const page = await pageAt(tx, path)
      const n = page.number()
      page.pins.push({
        n,
        by: 'you',
        type,
        anchor,
        note,
        at: Date.now(),
      })
      return { n }
    }, context)
  }),
  edit: implementAction(EditAction, (args, { host }) => {
    const path = pageOf(args)
    const { n, note, type, remove } = args as Record<string, unknown>
    return host.harness().commit(async (tx) => {
      const page = await pageAt(tx, path)
      const pin = page.pins.find((found) => found.n === n && !found.sent && found.by === 'you')
      if (!pin) throw new Error(`No queued pin ${String(n)} on ${path}; sent pins stay as sent.`)
      if (remove === true) page.page.pins = page.pins.filter((found) => found !== pin)
      if (note !== undefined) pin.note = noteOf(note, true)
      if (type !== undefined) pin.type = typeOf(type)
      return null
    }, context)
  }),
  send: implementAction(SendAction, async (args, { host, device, writer }) => {
    const path = pageOf(args)
    const { conversation: raw, note: rawNote } = args as {
      conversation?: unknown
      note?: unknown
    }
    if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1)
      throw new Error('send takes { path, conversation, note? } with a conversation id')
    const id = parseConversationId(raw)
    const note = rawNote === undefined ? undefined : noteOf(rawNote, true) || undefined
    const page = await published(host, path, AbortSignal.timeout(10_000))
    const drafts = await host.harness().commit(async (tx) => {
      const pins = (await pageAt(tx, path)).pins.filter((pin) => pin.by === 'you' && !pin.sent)
      if (!pins.length) throw new Error('Nothing is queued on this page; pin a spot first.')
      if (pins.some((pin) => !pin.note.trim()))
        throw new Error(
          `Write a note on ${pins
            .filter((pin) => !pin.note.trim())
            .map((pin) => `pin ${pin.n}`)
            .join(', ')} before processing, or remove it.`,
        )
      for (const pin of pins) pin.sent = Date.now()
      return pins.map((pin): Pin => ({ ...pin, anchor: { ...pin.anchor } }))
    }, context)
    const conversation = await host.harness().conversation(id, context)
    if (!conversation) throw new Error(`No conversation #${id}`)
    const sent: SentPins = {
      path,
      title: page.title,
      ...(note && { note }),
      pins: drafts,
    }
    const content = pinsText(sent, page.source)
    const submission = await conversation.submit(
      {
        type: 'input',
        content,
        whenBusy: 'followUp',
        entry: { kind: 'pi.user', data: { ...writer, canvas: sent } },
      },
      context,
    )
    const status = await submission.status(context)
    await host.harness().commit(
      (tx) =>
        host.emit(tx, UserInputEvent, {
          conversation: id,
          kind: status.status === 'queued' ? 'steer' : 'prompt',
          ...(status.entry === undefined ? { submission: submission.id } : { entry: status.entry }),
          length: content.length,
          ...device,
        }),
      context,
    )
    return { count: drafts.length }
  }),
  pin: implementAction(PinAction, (args, { host }) => {
    const path = pageOf(args)
    const { selector, quote, label, note } = args as Record<string, unknown>
    const anchor = anchorOf({
      kind: quote ? 'text' : 'element',
      selector,
      quote,
      label,
    })
    if (!anchor.selector && !anchor.quote && !anchor.label)
      throw new Error('pin needs where: a selector, a quote of text on the page, or a label.')
    return host.harness().commit(async (tx) => {
      const page = await pageAt(tx, path)
      const n = page.number()
      page.pins.push({
        n,
        by: 'agent',
        anchor,
        note: noteOf(note, false),
        at: Date.now(),
        sent: Date.now(),
      })
      return { n }
    }, context)
  }),
}
