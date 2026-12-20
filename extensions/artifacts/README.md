Publishes the HTML pages agents produce (diagrams, reports) under stable links that outlive the conversation and restarts, on this machine and, over Tailscale, on the user's other devices.

## Publishing

Any agent calls `publish {path, title, slug?}`. `path` is an `.html` file or a folder holding pages and their
assets; `slug` (lowercase letters, digits, dashes) defaults from the title. The tool copies the files into
`<root>/<slug>/`, never links them, so a symlink in the source cannot reach outside the root and the source can be
deleted afterwards. It skips dotfiles, symlinks and every type it does not serve, among them JSON (Archify's receipts
name absolute local paths). Publishing the same slug again replaces the content and keeps the address; no versions are
kept.

**Markdown.** A `.md` (or `.markdown`) file, given directly or inside the folder, is rendered to a `.html` page of the
same name when it is published (GFM: tables, task lists, footnotes). Raw HTML in it is dropped, links and images are
sanitized as in the transcript, and the page forbids scripts; relative links to sibling `.md` files point at their
pages. Front matter shows folded above the text. Each block (paragraph, heading, list item, table row, code block) carries `data-source-line`, its line
in the `.md` file, for tools that annotate the page. The page follows the reader's light or dark scheme.

**Keeping it current.** For local and global pages, `.artifact.json` records the `source` path and a `stamp` of its files' names, sizes and
modification times. On the machine that published it, `list` stamps the source again and reports `onDisk`
(`same`, `changed`, `missing`); the Artifacts tab marks a changed page and its Refresh button calls `refresh {path}`,
which publishes it again from the source. No agent is involved. It returns the desktop link and, once mapped, the tailnet link, and emits `artifacts.published` (`slug`,
`title`, `desktop`, `tailnet?`, `conversation`).

**Nothing is ever deleted automatically.** Remove a page by deleting its folder in the root.

## Where a page exists, and where it is available

A page has two locations:

- **Exists in** (`scope`): the one scope holding its files. `publish` takes `scope`, `project` by default.
- **Available in** (`available`): every scope that lists and serves it, by default all three. Every scope but the
  one it exists in holds only a **reference**: a slug folder whose `.artifact.json` carries `ref` and no files, so
  there is never a second copy to go stale.

| Scope     | Folder                                                    | Address                   |
| --------- | --------------------------------------------------------- | ------------------------- |
| `project` | `<checkout>/.ultimate/artifacts/` of the publishing agent | `/_project/<key>/<slug>/` |
| `local`   | `~/.ultimate/artifacts/` (or `artifacts.root`)            | `/<slug>/`                |
| `global`  | `~/.ultimate/artifacts-global/`                           | `/_global/<slug>/`        |

A page has an address in each scope it is available in, and each serves the one copy. The Artifacts tab shows one
card per page, with where it exists and where else it is available; each scope chip lists every page available there.

- **project** files are committed by `publish` (and by a move or availability change from the tab) on the checkout's
  current branch, only the page's own `.ultimate/artifacts/<slug>/` path, never pushed: they land with the branch and
  are lost if it is discarded. A detached HEAD or a folder outside Git is refused with an error naming the fix, before
  anything is written. Format and lint skip `.ultimate/artifacts/`. Never publish private content to a public repo's
  project scope: such a project sets `artifacts.defaultScope` (`project`, `local` or `global`) and
  `artifacts.defaultAvailable` (a list of them) in its `.ultimate/settings.json`; `~/.ultimate/settings.json` may set
  them too, and the project's value wins. `<key>` is the project folder's name and a hash of its path.
  `<root>/.projects.json` registers each project root, its `origin` (`repo`, as `github.com/owner/name`, or
  `local/<key>` without one) and the checkouts that published there, so their pages are served while their Ultimate
  is stopped; a project's pages are served only while it is trusted.
- **local** stays on this machine. The home repo's `.gitignore` keeps it out of `home push`.
- **global** is meant to be its own private repo that every machine syncs on a timer (as portmgr's lease is); the
  plan is `~/.ultimate/artifacts-global` as a clone of a private repo, pulled, committed and pushed by the Ultimate
  holding the pages lock. Until that is built this extension only reads and writes the folder.

**References** name their target portably: `{scope: 'project', repo, slug}`, `{scope: 'local', machine, slug}` or
`{scope: 'global', slug}`. A reference whose target this machine does not have (its project is not checked out or
not pulled yet, or it is local to another machine) lists as unavailable with the reason, and its address answers 404
with the same reason.

**Moving** a page (the `move` action, the tab's Exists in control) copies its files to the new scope and turns its
old folder, and every reference, into a reference to the new place, so every address it had keeps working. Removing a
scope from where it is available (`available`, the tab's Available in toggles) leaves a stub there that redirects
(301) to where the page exists.

Each slug's `.artifact.json` records `title`, `pages`, `scope`, `published` and `updated` (epoch ms), `project`,
`repo`, `conversation` and `machine`; a reference records `title` and `ref`, a redirect `title` and `movedTo`.
`<root>/.server.json` stores the port and the tailnet address, `<root>/.server.lock` says which Ultimate serves them.

Pages published before these two locations exist where their scope says, are available only there and keep their
addresses: no migration.

## Actions

- `list` returns `{ pages }`: every page once, newest first, with where it exists, where it is available, its
  addresses, links and folder, or why it is unavailable here.
- `refresh { path }` publishes the page at `path` again from its recorded source, on the machine that published it.
- `move { path, to }` stores the page at `path` in `to` and returns `{ path }`, its new address.
- `available { path, in }` makes the page at `path` available in exactly the scopes `in`.

## The server

Pages are served by a server of their own on `127.0.0.1`, never from Ultimate's origin: a page's script runs on a
different origin, so it cannot call Ultimate's API with the user's session. Its port is chosen once (the first free
one from 4790) and stored, so links never change; when the stored port is taken at start, the notice says how to
free it.

Every running Ultimate on the machine shares the one root. The first to find the root on open takes its pid-owned
SQLite lock (`lib/lock.ts`, released when the process dies) and serves; the others check every 10 seconds and the
next one takes over on the stored port when the holder stops. Nothing is lost on a crash: the files are on disk and
the next holder serves them. Until something is published the root does not exist and no server runs.

It serves `GET` and `HEAD` only, and only files inside a published slug (one holding `.artifact.json`, or the copy a
reference there points at), resolved with
`realpath` and kept inside it; dotfiles and types off its allowlist (HTML, CSS, JS, text, images, PDF, fonts) are
refused, and there are no directory listings: `/` lists published titles, `/<slug>/` opens the page or lists the
folder's pages. Responses carry `X-Content-Type-Options: nosniff` and no CORS headers.

## Tailnet

With the `tailscale` extension ready, the holder maps the server through `TailscaleApi.publish`, on an HTTPS port of
its own that stays the same across restarts and takeovers (registered under the root's path in
`~/.ultimate/tailscale.json`). A request through Tailscale Serve is admitted only for the mapped host and a
`Tailscale-User-Login` in `tailscale.allow`, the check that guards Ultimate. Funnel is never used. When the mapping
fails, a notice says why, the desktop links keep working and the next check (every 10 seconds) tries again.

All published pages, in every scope, share one origin, so a page's script can read the others, and every allowed login sees all of
them. While no Ultimate runs, the Serve mapping stays and points at the stored loopback port, as Ultimate's own does
after a crash; the next Ultimate to start removes it (its owner is dead), then maps it again once it holds the
lock.
