Publishes the HTML pages agents produce (diagrams, reports) under stable links that outlive the conversation and restarts, on this machine and, over Tailscale, on the user's other devices.

## Publishing

Any agent calls `publish {path, title, slug?}`. `path` is an `.html` file or a folder holding pages and their
assets; `slug` (lowercase letters, digits, dashes) defaults from the title. The tool copies the files into
`<root>/<slug>/`, never links them, so a symlink in the source cannot reach outside the root and the source can be
deleted afterwards. It skips dotfiles, symlinks and every type it does not serve, among them JSON (Archify's receipts
name absolute local paths). Publishing the same slug again replaces the content and keeps the address; no versions are
kept. It returns the desktop link and, once mapped, the tailnet link, and emits `artifacts.published` (`slug`,
`title`, `desktop`, `tailnet?`, `conversation`).

**Nothing is ever deleted automatically.** Remove a page by deleting its folder in the root.

## Where pages live

One folder per machine: `~/.ultimate/artifacts/`, or the absolute path in `artifacts.root` in
`~/.ultimate/settings.json`. The home repo's `.gitignore` keeps it out of `home push`. `<root>/.server.json` stores
the port and the tailnet address, `<root>/.server.lock` says which Ultimate serves them.

## The server

Pages are served by a server of their own on `127.0.0.1`, never from Ultimate's origin: a page's script runs on a
different origin, so it cannot call Ultimate's API with the user's session. Its port is chosen once (the first free
one from 4790) and stored, so links never change; when the stored port is taken at start, the notice says how to
free it.

Every running Ultimate on the machine shares the one root. The first to find the root on open takes its pid-owned
SQLite lock (`lib/lock.ts`, released when the process dies) and serves; the others check every 10 seconds and the
next one takes over on the stored port when the holder stops. Nothing is lost on a crash: the files are on disk and
the next holder serves them. Until something is published the root does not exist and no server runs.

It serves `GET` and `HEAD` only, and only files inside a published slug (one holding `.artifact.json`), resolved with
`realpath` and kept inside it; dotfiles and types off its allowlist (HTML, CSS, JS, text, images, PDF, fonts) are
refused, and there are no directory listings: `/` lists published titles, `/<slug>/` opens the page or lists the
folder's pages. Responses carry `X-Content-Type-Options: nosniff` and no CORS headers.

## Tailnet

With the `tailscale` extension ready, the holder maps the server through `TailscaleApi.publish`, on an HTTPS port of
its own that stays the same across restarts and takeovers (registered under the root's path in
`~/.ultimate/tailscale.json`). A request through Tailscale Serve is admitted only for the mapped host and a
`Tailscale-User-Login` in `tailscale.allow`, the check that guards Ultimate. Funnel is never used. When the mapping
fails, a notice says why, the desktop links keep working and the next check (every 10 seconds) tries again.

All published pages share one origin, so a page's script can read the others, and every allowed login sees all of
them. While no Ultimate runs, the Serve mapping stays and points at the stored loopback port, as Ultimate's own does
after a crash; the next Ultimate to start removes it if nothing serves there, then maps it again once it holds the
lock.
