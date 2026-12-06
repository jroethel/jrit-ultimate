Take back a message you just sent, as if you had never sent it: your text comes back into the composer.

## Right after a send

A row above the composer reads **Sent · Retract · 5s**, with a thin line running out, for the **Retract window**
(5 s by default). Press **Retract** or the shortcut (`Ctrl+C` by default; on macOS ⌘C still copies) and the message
leaves the agent's context: the run it started stops, what it did after the message is set aside (folded in the
transcript as **Message retracted · show**), and your text and images return to the composer. Once the row is gone the
shortcut does nothing, so a stray Ctrl+C never takes back something older.

With a **Send delay** (0 s by default), each send waits that long before it reaches the server, the composer already
cleared; the row reads **Sending… · Retract**, and Retract then just cancels the send: nothing reached the agent. Closing
or reloading the page during the delay sends the message at once. Only a person's sends from a conversation's main
composer are held and offered for retraction, not an agent's or a side chat's.

## Later

Every message of yours in a branch has a **Retract** action (↶) beside Go back. It opens a preview of what will be set
aside (steps, files changed since, conversations built on the path), like Go back's, then retracts. Roots refuse it. With **Confirm a later retract** off in the panel, ↶ retracts at once,
without the preview.

## Settings

The **Retract** panel (palette: `Retract settings…`) sets both durations, whether a later retract asks first, and
records the shortcut. They are saved for this machine in `~/.ultimate/settings.json`:

```json
{ "retract": { "sendDelayMs": 1000, "windowMs": 5000, "confirm": true } }
```

The shortcut is the command `retract.last`, kept by the `shortcuts` extension like any other command's keys.

## Actions

- `get` → `{ sendDelayMs, windowMs, confirm }`, defaults filled in (0, 5000, true).
- `set { sendDelayMs?, windowMs?, confirm? }` → all after saving; whole milliseconds, delay up to 10 s, window up to
  60 s; `confirm` true or false.

Retracting itself is lineage's `retract` and `retractPreview` actions.
