# What upstream added

The last ten times this fork took in upstream's work, newest first. The fork's own features are not listed.

**Try these first**

- **Quote a message into any chat:** the Quote button beside Copy, under a message. (Dec 23)
- **Mention another conversation:** type `#` in the prompt box. (Dec 21)
- **Zoom the System timeline:** drag across it. (Dec 21)
- **Step through a card's images:** open one in the Inbox, then press the left and right arrow keys. (Dec 28)

The Dec 23, Dec 24 and Dec 27 updates were checked in a test copy of the app, the Dec 28 one only in part. The others were written from the code and its history. Commit counts leave out merge commits.

## Dec 28: small fixes for cards, phones and the Back button

**What you'll notice**

- **Images on a card:** in the Inbox, the left and right arrow keys step through all images of a card. Before, each opened alone.
- **Previews on a card:** keys you press inside an option's preview, such as Enter on Copy code, no longer change your answer.
- **Phone panels:** scrolling a wide table or code block sideways no longer closes the panel it is in, and neither does pinching.
- **Back button:** going back to a page returns the cursor to the message box. Upstream's notes say Chrome 159 could reload the page instead.

These come from the code and its tests; none was tried by hand.

**What works differently for agents**

- Stopping a subagent also stops the commands it left running in the background.
- Looking something up with a misspelled option now fails and lists the valid ones, instead of ignoring it.
- An automation that watches how full a conversation is can fire again as soon as the level drops below its line, not 10 points below.
- Closing a branch no longer waits for its working copy to be removed. A copy with uncommitted changes stays.

**Under the hood**

- Searching the history no longer holds up the rest of the app, and the sidebar does less repeated work.
- A working copy whose removal was cut short by a crash is rebuilt.

**Kept our own way:** the short description and "More detail" on question cards, the full answer beside a card, and the usage and start times agents can look up.

_Merge f502dc09a, 47 commits_

## Dec 27: nothing new on screen, security updates

**What you'll notice:** nothing new to find.

**What works differently for agents:** nothing.

**Under the hood**

- Newer versions of the packages that build the app, talk to the network and read web pages close 14 known security problems.
- The README now points people who use Pi Roam to a version of Ultimate made for it, on upstream's `roam` branch.

**Kept our own way:** when a Claude plan runs into its usage limit, the error still says when the limit resets.

_Merge d26b8bb97, 2 commits_

## Dec 25: nothing new on screen, shorter to-do updates for @ultimate

**What you'll notice:** nothing new to find.

**What works differently for agents**

- @ultimate gets its whole to-do list once per context, then only what changed. This fork already worked that way with its own code; it now uses upstream's.
- Every agent is told to put all you need into the card, message or final answer itself, because you may never see text it wrote along the way.
- When @ultimate looks into a thread you started, it reads only what was said there, not the whole conversation the thread came from.

**Kept our own way:** when a conversation is closed, its failed runs also leave the Inbox.

_Merge 1c085a515, 3 commits_

## Dec 24: nothing new on screen, cheaper long conversations

**What you'll notice:** nothing new to find.

**What works differently for agents**

- On Opus 5.6 and Sonnet 5.6 through Claude Code, a change to an agent's instructions mid-conversation no longer makes the model re-read everything at full price.
- Two landings on the same checkout now wait for each other. Before, one could leave its files behind in the other's commit.
- Agents building a new experience show you a rough version early, before long research. A bug check that never reached the bug now stays open instead of counting as cleared.

**Under the hood:** Pi, the engine underneath, moved to 1.11.0. The one-time converter for data from before v2 is gone; such a project is refused with instructions.

**Kept our own way:** the fork's shorter tool instructions for agents, its Telemetry tab, and its safer reading of the file that records which projects you trust.

_Merge 30db7d603, 7 commits_

## Dec 23: quotes, live thinking and a tidier Inbox

**What you'll notice**

- **Quote:** a button beside Copy under every message with text. Paste into any prompt box, also in another project, and it becomes a small chip; once sent, it shows as a card. The quote names its project and computer, so mind where you paste it.
- **Live thinking:** while an agent works, up to five lines of its latest thinking roll by under "Working". Switch it off in Settings → Compact transcript → Live work summary.
- **Inbox history:** answered questions, completed to-dos and dismissed items fold up below the open ones. Click a heading to open it.
- **Closing a thread:** the X on the Thread panel only hides it. A running answer carries on, and the thread stays in the sidebar.
- **Project names:** `project:my-app` in a message becomes a chip that opens that project, or says why it can't.
- **Compact now:** the bar offering it appears only in @ultimate's conversation. Other conversations compact by themselves.

![Live thinking lines under "Working", older lines dimmed above the newest](thinking.png)

**What works differently for agents**

- Several messages that arrive while an agent is busy now reach it together, not one per turn.
- Opus 5.6 and Sonnet 5.6 turns show their price. They were recorded as $0.00 before; old entries stay that way.
- Upstream's default for design work is now Opus 5.6.

**Under the hood:** your reading position survives a visit to another site, and leaving the page is faster on slow phones. Tailscale works when Ultimate starts at login on a Mac.

**Kept our own way:** the fork's image model family stays beside upstream's families, and the Compact now bar can still be set in Settings → Agent Harness.

_Merge 983e767d3, 27 commits_

## Dec 22: one voice for everything that speaks

**What you'll notice**

- **One chosen voice:** Read aloud and the Narrator (under **sounds** in the bottom bar) use the same voice. Pick it in Read aloud's speech settings. OpenAI and Gemini voices are now separate extensions you can switch off.
- **Opening an outside link:** the dialog's title and close button sit on one line again.

**What works differently for agents**

- When you answer a card in a branch that was closed and reopened, the agent that started the branch now hears about it. Before, the work could stall there.
- Asking an agent about a video gets a quick first look by default; it watches closely when asked.
- An agent that asks about another project gets an error when that isn't possible, instead of data from this one.

**Under the hood:** commands with huge output no longer pile up in memory, and extensions that depend on each other reload together.

_Merge 9601ff162, 19 commits_

## Dec 21: point at conversations, zoom the timeline, attach videos

**What you'll notice**

- **`#` in the prompt box** opens a list of conversations; pick one to mention it. ⌘-click (Ctrl-click elsewhere) on a sidebar row does the same.
- **System tab:** drag across the agent timeline to zoom it and the event list to that stretch. Clear the "zoomed" chip to go back to live.
- **Videos up to 256 MB** can be attached, with progress and cancel. Other files stay at 8 MB.

**What works differently for agents**

- Watching videos became an extension of its own, called `video`. ShowMe, which records walkthroughs, switches it on.
- Closing a thread together with its branch no longer reports the branch as failed.

**Under the hood:** other extensions can now hand finished work to the lander, the agent that merges it.

_Merge 26f2a4576, 13 commits_

## Dec 20: see who told whom, and what changed

**What you'll notice**

- **Messages between agents** stand on their own line in the conversation, with a one-line preview. Click to read the whole message.
- **Diff tab** (right panel of a branch): files are grouped into Code, Tests and Markdown, each with its own count.
- **Speed, bottom left:** tokens per second now moves while a reply is written, with a small graph beside it.
- **Links to places:** an agent can put a link in its answer that opens the right screen or setting.
- **Steadier titles:** a conversation keeps its title unless its subject really changes.
- **Small fixes:** the Inbox list stays put when a tab is empty, the usage tip closes when you move away, the project picker no longer raises the phone keyboard, and removing a project's setup asks first.

**What works differently for agents**

- Error messages say what to do next, so agents recover by themselves more often.
- Your secrets are blanked out of answers from MCP servers (outside tools).
- @ultimate's prompt cache also stays warm after it asks you something.

**Under the hood:** extensions use one import name, `@ultimate/`, for shared code. Processes left over from a crash are cleaned up on Linux.

**Kept our own way:** upstream's place links and the fork's Open tab had the same internal name. Both are here; the Open tab was renamed inside and looks the same. @ultimate may still edit an extension's settings file, which upstream forbids.

_Merge 62ecb8788, 39 commits_

## Dec 19: watch subagents work, start a thread from a to-do

**What you'll notice**

- **Subagent cards:** a subagent's card shows its work live, then shrinks to one line with result, time and cost.
- **Inbox to-dos** have a button that has @ultimate work on them in a thread.
- **Compact now** became a bar above the prompt box. Since Dec 23 it shows only for @ultimate.
- **The model shown** is the one really running, also when it no longer matches its family.
- **Commit counts** on sidebar branches count only the branch's own work.
- **First start:** without a login you get a Connect a provider button instead of a dead end.

**What works differently for agents**

- Every agent can watch a video you attach (today through the `video` extension), using a ChatGPT login or an OpenAI key.
- Agents are refused when they try to stop processes found by a search. One had stopped Ultimate itself that way.
- A brief for a new feature carries your own words as its goal.
- Browser checks no longer borrow your Google Chrome; they need Chromium installed.

**Under the hood:** the first message in a thread reuses more of the cached conversation, so it costs less. The sidebar does less work with many branches.

**Kept our own way:** the chip that shows a family beside the different model it is running, and extra care when the file of trusted projects is read half-written.

_Merge c77f8919a, 56 commits_

## Dec 17: bugs proven on video before they are fixed

**What you'll notice**

- **Verdict cards** in a branch: a tester agent records whether you could really hit a bug, and shows before and after side by side once it is fixed. This is part of ShowMe.
- **Switching projects** no longer flashes raw internal entries.
- **Narrow windows:** the "Branched" line hides a title that would be cut to a few letters.

**What works differently for agents:** a visible bug goes to the tester first, and one it can't reproduce gets no extra code.

**Under the hood:** old browser recordings are cleaned up when a new one starts.

_Merge f4d6a2c94, 10 commits_
