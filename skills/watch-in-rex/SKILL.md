---
name: watch-in-rex
description: Run an interactive step the user wants to watch or type into (a login, a sudo prompt, a deploy) in a named Rex session they attach to. Use when a command needs the user's eyes or keyboard, on this machine or on a host.
---

# Watch in Rex

[Rex](https://superlogical.com/rex) is a terminal multiplexer. A named session lets the user attach from the Rex app
and watch or type, while you read its output. A host is a host label from `rex hosts`; on a host every command below
takes `-S <host>` after `rex`.

## Before you start

Check that Rex is there, and on a host that its server answers:

```bash
command -v rex && rex version
rex -S <host> whoami   # only for a host
```

When either fails, answer that Rex is missing there and how to get it, then stop. Never install it yourself:

- macOS: the Rex app from superlogical.com/rex, which brings the `rex` CLI and updates itself;
- Linux: `curl -fsSL https://pkgs.superlogical.com/rex/install.sh | sh -s -- --user`, or the machine-setup tool
  that installs Rex on the user's hosts.

`node scripts/toolbench.ts --check` in the Ultimate clone reports whether Rex is present and its version.

## Steps

1. Start the command in a session with a name for this step:
   `rex new <name> --keep-open -- bash -lc "<cmd>"` (`rex -S <host> new …` on a host).
2. Tell the user the session name and the host, and that they attach from the Rex app's session list.
3. Wait until they say they are attached. Do not drive the step before that.
4. Read progress with `rex capture -s <name> --trim`.
5. Close the session yourself with `rex kill <name>` once you have read the result; the user never has to close it or
   ask. Kill only sessions you started; never attach to, type into or close one of theirs.

For any other command, `rex skill show` prints the vendor's guide for the installed version, and `rex <command>
--help` its options. Read them there rather than guessing.

## Known quirks

- `rex send` into an already open terminal ran nothing (seen on 0.1.0 previews): start a new session with the
  command instead.
- `rex cp` failed on some servers (seen on 0.1.0 previews): pass scripts inline in the `bash -lc` command.
- The Rex app did not show hosts added or edited with the `rex hosts` CLI (seen on 0.1.0 previews).
