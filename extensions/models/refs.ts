/**
 * Models in the browser: provider login flows, which a conversation's login dialog follows, and the actions that
 * start, answer and cancel them or log out, and the event of a completed login or logout. Browser-safe.
 */
import type { AuthEvent, AuthPrompt, AuthType, ModelThinkingLevel } from '@earendil-works/pi-ai'
import { actionRef, docRef } from '../../shared/extension-api.ts'
import { defineEvent } from '../../shared/events.ts'
import type { ModelsResponse } from '../../shared/protocol.ts'

/** One login flow as the browser sees it. Answers and credentials never enter it. */
export type LoginFlow = {
  provider: string
  type: AuthType
  status: 'running' | 'complete' | 'cancel' | 'error'
  /** The prompt waiting for an answer, without its `signal`. */
  prompt?: AuthPrompt
  events: AuthEvent[]
  error?: string
}

/** The login flows by flow id, on the root conversation (logins are machine-wide); finished ones are kept for a while. */
export const LoginDoc = docRef<{ flows: Record<string, LoginFlow> }>('models.login')

/** `{ provider, type }` → `{ flowId }`: start logging in to `provider`; its flow appears in `LoginDoc` on the root. */
export const LoginAction = actionRef<{ provider: string; type: AuthType }, { flowId: string }>(
  'models',
  'login',
)
/** `{ flowId, value }` → null: answer the flow's pending prompt; an empty answer is allowed. */
export const AnswerAction = actionRef<{ flowId: string; value: string }, null>('models', 'answer')
/** `{ flowId }` → null: cancel a running login flow. */
export const CancelAction = actionRef<{ flowId: string }, null>('models', 'cancel')
/** `{ provider }` → null: remove the provider's stored credential, which Pi shares. */
export const LogoutAction = actionRef<{ provider: string }, null>('models', 'logout')
/**
 * null → `{ errors }`: fetch every provider's model catalog from pi.dev now, as `pi update --models` does, so a model
 * released after the installed Pi shows up without an npm release. `errors` maps each provider whose fetch failed to
 * its message.
 */
export const RefreshCatalogAction = actionRef<null, { errors: Record<string, string> }>(
  'models',
  'refreshCatalog',
)

/**
 * A `models.fallback` entry: the conversation's model (`provider/id`) had no login here, so its next run switched to
 * `to`: the same model on another provider, its definition's pin or the default model. Without `to` nothing could
 * replace it (or only a pay-per-token login could replace a subscription), so it kept its model and needs the user.
 */
export type Fallback = { from: string; to?: string; reason: 'same' | 'pin' | 'default' | 'none' }

/**
 * A login or logout of model provider `provider` completed through Ultimate; react to it to drop what you knew about
 * that provider's credentials (setup checks again).
 */
export const LoginChanged = defineEvent<{ provider: string }>('models.login-changed')

/**
 * The family a conversation runs as, on that conversation: the one its definition or the `branch` call named when it
 * started, or the one picked for it in the model picker; null when nothing named one. Two families can share a model, so
 * the model alone never says which. The label shows it with the model the conversation actually runs (a preview runs
 * every family on one model).
 */
export const FamilyDoc = docRef<{ name: string | null }>('models.family')
/** `{ family }` → null: record the family the calling conversation now runs as (null: none, a model picked by id). */
export const SetFamilyAction = actionRef<{ family: string | null }, null>('models', 'setFamily')

/** One model family as the Agents panel shows it. */
export type FamilyView = {
  name: string
  /** `image`: only `models.generateImages` uses its order; no agent or feature runs on it. Unset: a chat family. */
  kind?: 'image'
  color: string
  /** `provider/id`; unset for a default family that follows Pi's default model (`follows`). */
  model?: string
  thinking?: ModelThinkingLevel
  fast?: boolean
  /** The provider + model entries it runs on, best first: `model` and `thinking` are the first one's. */
  order?: { model: string; thinking?: ModelThinkingLevel }[]
  /** Other names that resolve to it: upstream's names it stands in for, and its own earlier names. */
  aliases?: string[]
  /** Set on a name another family carries in its `aliases`: that family. Read-only here; edit the family. */
  alias?: string
  /** Pi's default model and thinking, which a default family without its own runs. */
  follows?: string
  followsThinking?: ModelThinkingLevel
  builtin: boolean
  /**
   * The settings layers that set it, in the order they apply: `user` (`modelFamilies` in the user's settings, every
   * project), `recent` (the first saved families, for a project without its own), `team` (the project's
   * `.ultimate/settings.json`) and `project` (this project's own saved families). Empty: only the built-in.
   */
  setIn: ('user' | 'recent' | 'team' | 'project')[]
  /** The layer whose model applies; unset when the model is the built-in one. Its row is grouped by it. */
  modelIn?: 'user' | 'recent' | 'team' | 'project'
  /** A value from the project's settings is in effect for it: one the person's own families for the project don't set. */
  project?: true
}

/** Something that calls a model: an agent definition (`agent/<name>`) or a feature (`summaries`, `preview`). */
export type FamilyUser = {
  id: string
  kind: 'agent' | 'feature'
  label: string
  description: string
  /** The family it runs on; undefined while a model is pinned (`pinned`). */
  family?: string
  /** The family its definition names, or the feature's default. */
  natural: string
  /** A model it pins (`provider/id`, or `off`), and where: a definition file or a settings key. */
  pinned?: string
  pinnedIn?: string
  /** A feature the project's settings assign or pin, so the user's choice does not apply. */
  project?: true
  source?: 'builtin' | 'user' | 'project'
}

export type FamiliesView = {
  /** In display order: built-ins, then the user's. */
  families: FamilyView[]
  users: FamilyUser[]
  /** The saved feature assignments; the project's team settings may add more. */
  assign: Record<string, string>
  /** Whose families these are: this project's own, the first saved ones (`recent`), or the built-in ones. */
  from: 'project' | 'recent' | 'builtin'
  /** The project is a git repository with a trusted setup, so its `.ultimate/settings.json` (team) can take a family. */
  repo: boolean
  /** Settings problems: a `modelFamilies` layer that fails to parse counts as empty. */
  errors: string[]
}

/** No arguments → the image models of the catalog, as the model picker lists chat models; `available` has a login. */
export const ImageModelsAction = actionRef<null, ModelsResponse['models']>('models', 'imageModels')

/** No arguments → the families and who runs on which. */
export const FamiliesAction = actionRef<null, FamiliesView>('models', 'families')

export type SaveFamilies = {
  families: Record<
    string,
    Pick<FamilyView, 'kind' | 'model' | 'thinking' | 'color' | 'fast' | 'order' | 'aliases'>
  >
  /** Which family each feature (`summaries`, `preview`) runs on; agents keep theirs in their definitions. */
  assign: Record<string, string>
  /** Features whose user-settings pin (`summaryModel`, `instance.model`) a family replaces. */
  unpin: string[]
}
/**
 * Save this project's families; the first save is also the start for projects without their own. Conversations
 * started after it use them; open ones keep their model.
 */
export const SaveFamiliesAction = actionRef<SaveFamilies, null>('models', 'saveFamilies')
/**
 * `{ from, to }` → null: rename family `from` where it is set (user settings, this project's save); it keeps `from`
 * among its aliases, so agents and conversations that name it still find it. An alias isn't renamed: rename its family.
 */
export const RenameFamilyAction = actionRef<{ from: string; to: string }, null>(
  'models',
  'renameFamily',
)
/**
 * `{ name, from, to }` → null: move family `name`'s fields between this project's save (`project`), `modelFamilies` in
 * the user's settings (`user`, every project) and in the repo's `.ultimate/settings.json` (`team`, written, never
 * committed); the source no longer sets it. Between user and project it merges over what the target sets; a move to or
 * from team refuses when the target sets the name already.
 */
export const MoveFamilyAction = actionRef<
  { name: string; from: 'user' | 'project' | 'team'; to: 'user' | 'project' | 'team' },
  null
>('models', 'moveFamily')

type FamilyEntry = NonNullable<FamilyView['order']>[number]
export type SetFamilyOrder = {
  family: string
  order: FamilyEntry[]
  layer: 'user' | 'project'
  expect: FamilyEntry[]
}
/**
 * `{ family, order, layer, expect }` → `{ order }`: set one family's order in the user's settings (`user`, every project
 * without its own) or this project's save (`project`), and move the standing conversations that follow it, as a save
 * does. Refuses when the family's order is no longer `expect`; never starts the `recent` save other projects inherit.
 * Returns the order now in force here, which a project's own save can still override after a `user` write.
 */
export const SetFamilyOrderAction = actionRef<SetFamilyOrder, { order: FamilyEntry[] }>(
  'models',
  'setFamilyOrder',
)

/**
 * `{ model, off }` → null: switch a model off (or back on) for every family, agent and image call on all the user's
 * machines (`modelsOff` in the user's settings, synced by home push); `off` in `model-families.json` stays this host's.
 */
export const SetModelOffAction = actionRef<{ model: string; off: boolean }, null>(
  'models',
  'setModelOff',
)

/**
 * `{ model }` (`provider/id`) → null: make it the default family's model, at the recommended thinking level, and run
 * the calling conversation on that family. Get ready's Continue calls it, so the first branch starts on the choice.
 */
export const SetDefaultAction = actionRef<{ model: string }, null>('models', 'setDefault')
