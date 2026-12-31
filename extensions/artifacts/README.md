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

**Brand.** A Markdown file whose first line is `brand: elucid-flow`, or whose front matter has that key, gets that brand
pack's look: its type, colours and tables, and a contents list from the headings (a strip of tabs on a phone). `brand: none`
or no line is the plain look. Each file in a folder decides for itself.

- **Where packs are found:** the `craft-build` skill's order, first match wins: `brand-packs/` in the publishing agent's
  working directory, `~/.config/jrit/brand-packs/`, the team folder named in `~/.config/jrit/inventory-pointer.md`, then
  `~/.ultimate/skills/craft-build/brand-packs/`. The publish answer names the pack's folder.
- **What a pack needs:** `pack.md`, the brand book it names (its Google Fonts link gives the type) and
  `kit/<folder name>.css` with the variables and classes `brands.ts` checks for.
- **A snapshot:** the stylesheet is copied into the page, so the page keeps its look when the pack changes or goes.
  Publishing or refreshing it takes the pack as it is then; a changed pack alone does not mark the page as changed.
- **Fonts** are downloaded from Google once, on a brand's first publish, and stored in `~/.ultimate/brand-fonts/`. Each page
  carries the alphabets its text uses (about 150 KB for Latin with Elucid Flow), so opening it contacts nobody and works
  offline. Delete the folder to download them again. A first publish without a connection is refused.
- **Refused, never plain:** an unknown brand, a pack without a kit stylesheet or a broken one fails the publish or
  refresh with the fix, and a page that is already live stays as it was.
- **Left out:** scripts stay blocked, so the pack's animated figures and light/dark switch do not run.

**Keeping it current.** For local and global pages, `.artifact.json` records the `source` path and a `stamp` of its files' names, sizes and
modification times. On the machine that published it, `list` stamps the source again and reports `onDisk`
(`same`, `changed`, `missing`); the Artifacts tab marks a changed page and its Refresh button calls `refresh {path}`,
which publishes it again from the source. No agent is involved. It returns the desktop link and, once mapped, the tailnet link, and emits `artifacts.published` (`slug`,
`title`, `desktop`, `tailnet?`, `conversation`).

**Deleting.** `delete` (the Artifacts tab's Delete) moves a local or global page to `<its root>/.trash/<slug>.<when>.<why>/`
with one rename, so a crash leaves the page either published or restorable. `restore` puts it back and restarts its
days. After 30 days in the trash the files are removed and only `.artifact.json` stays, for the address: a deleted or
expired page answers 410 with what happened, when, and where its source was. The source file is never touched. A
project page is deleted in its repository.

**Expiry.** A local page moves to the trash 30 days after it was last published or restored; publishing it again
restarts the days. `artifacts.expireDays` in `~/.ultimate/settings.json` changes the number, or `"never"`. **Keep**
(the `keep` action, or `keep: true` on `publish`) exempts a page: an empty file `<root>/.kept/<slug>`, outside the
page's folder, so publishing again leaves it. Global and project pages never expire. The Ultimate serving the pages
looks once an hour and moves what is due in a durable task; a failure is a notice.

## Scopes: where pages live

`publish` takes `scope`, `local` by default:

| Scope     | Folder                                                    | Address                   |
| --------- | --------------------------------------------------------- | ------------------------- |
| `local`   | `~/.ultimate/artifacts/` (or `artifacts.root`)            | `/<slug>/`                |
| `global`  | `~/.ultimate/artifacts-global/`                           | `/_global/<slug>/`        |
| `project` | `<checkout>/.ultimate/artifacts/` of the publishing agent | `/_project/<key>/<slug>/` |

- **local** stays on this machine. The home repo's `.gitignore` keeps it out of `home push`.
- **global** is meant to be its own private repo that every machine syncs on a timer (as portmgr's lease is). This
  extension only reads and writes the folder; the sync is set up outside Ultimate.
- **project** pages are copied into the publishing agent's own checkout for its branch to commit, so they land and
  travel with the repo. Until the branch lands, the page is served from that checkout; discarding the branch loses
  it. Format and lint skip `.ultimate/artifacts/`. Never publish private content to a public repo's project scope.
  `<key>` is the project folder's name and a hash of its path. `<root>/.projects.json` registers each project root
  and the checkouts that published there, so their pages are served while their Ultimate is stopped; a project's
  pages are served only while it is trusted.

Each slug's `.artifact.json` records `title`, `pages`, `scope`, `published` and `updated` (epoch ms) and `project`.
Local and global pages also record `conversation` and `machine`; a project page never does, since its file is committed
and may be public. The Artifacts tab therefore shows no conversation or machine for a project page; its row in Done
still opens the conversation. `<root>/.server.json` stores the port and the tailnet address, `<root>/.server.lock`
says which Ultimate serves them.

**Moving** a page between local and global (the `move` action, the Artifacts tab's Move button) copies it and leaves
a stub at its old address that redirects (301) to the new one, so old links keep working. A project page moves only
by publishing it again from a branch.

## Links in the project

`<project>/.ultimate/published/<slug>` is a symlink to the folder of each local and global page the project published, so
whoever looks into the project, or moves it, finds its pages. It sits in the project's root, also when a branch
publishes from its worktree. `links.ts` makes the links match the pages at start, after a publish, delete, restore or
move, and every 10 seconds, which picks up what another Ultimate expired.

- **Whose page:** `.artifact.json` records the project's `root`. A page without one belongs to the project with
  its folder name. A page whose root no longer exists belongs to the project that already links it, since a moved
  project takes its links along; a project elsewhere with the same folder name never gets it.
- **Never touched:** a real file or folder, or a symlink to anywhere but this slug in the pages folders. When one is in
  a page's place, a notice names it; the page itself is live.
- **Pages left on another machine:** a link whose page was never on this machine stays, dangling, and names what is
  missing.
- **Out of git:** a `.gitignore` in the folder ignores everything in it, itself included. The folder appears with the
  first page. Ultimate's file watcher skips it (`vite.config.ts`).
- **Previews** make no links, since one can run on the real project.

## Actions

- `list` returns `{ pages, trash, expireDays }`: every page in every scope, newest first, with its scope, address,
  links, folder and expiry; and every deleted or expired page.
- `keep { slug, keep }` sets or clears Keep on a local page.
- `delete { slug, scope }` returns `{ id }`; `restore { id, scope }` puts that copy back (`local` or `global`).
- `refresh { path }` publishes the page at `path` again from its recorded source, on the machine that published it.
- `move { slug, from, to }` (`local` or `global`) returns `{ path }`, the page's new address.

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
refused, and there are no directory listings: `/` lists published titles with the
date each was last published, newest first (a page without `updated` comes last, undated), and `/<slug>/` opens the
page or lists the folder's pages. Responses carry `X-Content-Type-Options: nosniff` and no CORS headers.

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
