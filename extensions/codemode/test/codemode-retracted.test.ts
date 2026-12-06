import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import type { JsonValue } from '@earendil-works/chord/json'
import { expect, it } from 'vitest'
import { actions } from '../server.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { context, prepareHarness } from '../../../server/harness.ts'
import { temp, createTestExtensionHost } from '../../../test/helpers.ts'

it('marks entries a retract set aside and leaves them out of search, keeping what the retract kept', async () => {
  const home = await temp('ultimate-codemode-retracted-')
  const prepared = await prepareHarness({
    ultimateRoot: home,
    userHome: home,
    home,
    faux: fauxProvider(),
  })
  const opened = await prepared.open(false)
  const host = createTestExtensionHost({
    home,
    get chapter() {
      return prepared.chapter
    },
    harness: () => opened.harness,
    conversations: () => [],
    uiState: async () => ({}),
  })
  const ctx = { host, signal: new AbortController().signal } as ActionContext
  const read = (op: string, args: JsonValue[]) =>
    actions.read({ op, args }, ctx) as Promise<{ id: number; retracted?: true }[]>
  try {
    const conversation = await opened.harness.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    )
    const user = (content: string) => ({
      kind: 'pi.user',
      input: true as const,
      model: [{ role: 'user' as const, content, timestamp: 1 }],
    })
    const ids = await conversation.commit(async (tx) => {
      const before = await tx.appendEntry(conversation.id, user('needle before'))
      const retracted = await tx.appendEntry(conversation.id, user('needle retracted'))
      const kept = await tx.appendEntry(conversation.id, user('needle kept'))
      const rewound = await tx.appendEntry(conversation.id, {
        kind: 'lineage.rewound',
        data: { at: before.id, setAside: before.id, retracted: retracted.id, kept: [kept.id] },
      })
      const after = await tx.appendEntry(conversation.id, user('needle after'))
      return {
        before: before.id,
        retracted: retracted.id,
        kept: kept.id,
        rewound: rewound.id,
        after: after.id,
      }
    }, context)
    for (const full of [false, true]) {
      const listed = await read('entries', [conversation.id, { full }])
      expect(listed.filter((entry) => entry.retracted).map((entry) => entry.id)).toEqual([
        ids.retracted,
      ])
    }
    const paged = await read('entries', [conversation.id, { before: ids.kept }])
    expect(paged.map((entry) => [entry.id, entry.retracted])).toEqual([
      [ids.retracted, true],
      [ids.before, undefined],
    ])
    const hits = await read('search', ['needle', { conversationId: conversation.id }])
    expect(hits.map((hit) => hit.id)).toEqual([ids.after, ids.kept, ids.before])
  } finally {
    await opened.close()
  }
})
