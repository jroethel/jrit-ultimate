Talk about a published page from the Artifacts tab: start a side chat about it, or send it with a message to any agent in any running project.

## What the user does

An open page has two buttons beside **Open on canvas** (through done's `ArtifactActions` point):

- **Side chat** asks for a first message and starts a thread of @ultimate about the page, shown beside @ultimate's chat.
  It starts without that chat's history (threads' `about`), so it is cheap; it can look the history up.
- **Send to…** asks for a project, an agent and a message. The projects are Projects' list, on every connected machine;
  a machine that does not answer shows as offline, and a stopped project is not listed. The agents are the standing
  ones and the open branches there. The message arrives as the user's own: an idle agent starts at once, a busy one
  reads it after its current run. The answer stays in that conversation.

Below the page, **Side chats and messages** (`ArtifactDetails`) lists what was started and sent from this project, and
opens each. A page that is not on this machine has neither button.

## The reference

The message ends with a reference as plain text (`reference.shared.ts`), so an Ultimate without this extension still
shows it: the project it was sent from (when that is another one), the page's title, address and machine, link, files (only for an agent on the same machine), project, and
when it was last updated. Never the page's content: the agent opens the page and reads its current version. An agent
on another machine needs the tailnet link; without one the send is refused.

Both sides draw it as a card. On the page's own machine the card opens the page on the Artifacts tab and says when it
was updated since, deleted, expired or is not at that address any more; elsewhere it links to the page. A page that
was moved and then taken out of its old place keeps a working link (it redirects), but its earlier messages leave its
list.

## Repositories that others can read

Before sending, the dialog says whether the agent's repository is public, private, open to an organisation, not on
GitHub, or could not be checked. The target's `workspaces/repo` action answers from its own GitHub login; when that has
no visibility, this machine asks GitHub itself. "Could not be checked" counts as public. For a page of another project,
public, organisation and unchecked repositories show a warning, and the reference tells the agent not to copy the page
into the repository. That is an instruction, not a lock.

## Who sent it

`send` refuses calls whose source is an agent, as `todo-move/move` does, so `tools.action` cannot send as the user. The
source is a label a request carries, not a permission: a program on the machine can claim `person`, here as on every
Ultimate endpoint.

## Actions

- `recipients { path, project?, machine? }` → `{ recipients, reach, warn }`.
- `reference { path }` → `{ title, text }`, for a side chat in this project.
- `send { path, conversation, text, project?, machine? }`: only from a person's page. Refused for an ended or unknown
  conversation, and when the project does not answer; nothing is recorded then. Returns `{ unlisted }` with the reason
  when the message went out but could not be recorded. A project that stops answering during the send may have the
  message, and the error says so.
- `started { path, thread, text }` records a side chat.

`artifact-chat.sent` on conversation 1 holds the newest 500 side chats and messages, with the first 200 characters of
what the user wrote.
