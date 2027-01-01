Publishes the HTML pages agents produce (diagrams, reports) under stable links that outlive the conversation and restarts, on this machine and, over Tailscale, on the user's other devices.

## Publishing

Any agent calls `publish {path, title, slug?, scope?, available?, keep?}`. `path` is an `.html` file or a folder holding pages and their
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

**Keeping it current.** For local and global pages, the page's record holds the `source` path and a `stamp` of its files' names, sizes and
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
- **global** is a folder on each machine that `scripts/artifacts-sync.ts` keeps the same on every machine where it was
  set up (see "Syncing global pages"). Only a page that **exists in** global travels; "Available in: Global" lists it here.

**References** name their target portably: `{scope: 'project', repo, slug}`, `{scope: 'local', machineId, machine, slug}` or
`{scope: 'global', slug}`. A reference whose target this machine does not have (its project is not checked out or
not pulled yet, or it is local to another machine) lists as unavailable with the reason, and its address answers 404
with the same reason.

A local target is matched by `machineId`, a random id in `<root>/.machine-id`; `machine`, the hostname, is only there to
be read, and a reference committed to a project leaves it out.

**One page per address.** Publishing, moving or sharing a page to an address another page holds, itself or through a
reference, is refused before anything is written. A page in the trash holds its addresses until its files are erased.

**Expiry and the trash** follow the one copy: only a page that exists in local expires, however many scopes reference
it, and a reference never expires or goes to the trash by itself. While the copy is in the trash its references are not
listed and their addresses answer 410; restoring it brings them all back.

**Moving** a page (the `move` action, the tab's Exists in control) copies its files to the new scope and turns its
old folder, and every reference, into a reference to the new place, so every address it had keeps working. Removing a
scope from where it is available (`available`, the tab's Available in toggles) leaves a stub there that redirects
(301) to where the page exists.

Each slug's `.artifact.json` records `title`, `pages`, `scope`, `published` and `updated` (epoch ms), `project` and
`repo`. Local pages also record `conversation`, `machine`, the project's `root` and where their source is there; a global page
keeps those in `.local.json` beside it, which never leaves the machine; a project page never records them, since its
file is committed and may be public. A record that is damaged lists its page as unavailable with the fix, and the others stay. The Artifacts tab therefore shows no conversation or machine for a
project page; its row in Done still opens the conversation. A reference records `title`, `updated` and `ref`, a redirect
`title` and `movedTo`. `<root>/.server.json` stores the port and the tailnet address, `<root>/.server.lock` says which
Ultimate serves them.

Pages published before these two locations exist where their scope says, are available only there and keep their
addresses: no migration.

## Syncing global pages

`scripts/artifacts-sync.ts` sends this machine's global pages to a private Git repository and brings in the others'. A
timer runs it every five minutes; on a machine where it was not set up it does nothing. Everything it keeps is in
`~/.ultimate/artifacts-sync/`: its own bare repository, key, `known_hosts` and `log`. It reads no Git or ssh setting of
the user's and changes none.

| Command (`node scripts/artifacts-sync.ts …`) | What it does                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------------- |
| `setup <repository> <private address>`       | Makes the folder and a key for only this repository, and prints the key to add    |
| (nothing)                                    | Syncs once                                                                        |
| `timer on`, `timer off`                      | Installs or removes the launchd agent (macOS) or systemd user timer (Linux)       |
| `keep <slug> here`, `keep <slug> there`      | Settles a conflict                                                                |
| `forget`                                     | After the repository was emptied on purpose: compare from scratch, delete nothing |

- **A page is a unit.** Each page's files are compared three ways: here, in the repository, and as last synced. Git
  never merges, and the live folder only changes by swapping a whole page.
- **Never sent:** references, redirects, the trash and `.local.json`. Commits have a fixed name, message and time zone.
- **Held back,** with the reason in the log, while the others go on: a page that names this machine
  (`~/.ultimate/machine-names`, which has to exist), holds a file over 100 MiB, or has a damaged record. A page that
  arrives with a hidden file or a link is refused.
- **A delete** counts only when the page went to the trash since the last sync, or a reference or redirect took its place. A page that is
  just gone is put back. A deleted page can be restored only where it was deleted; restoring it there brings it back
  everywhere. On the other machines it goes without a trash copy; the repository's history keeps it.
- **The log** gets a line when something happened or the outcome changed; a failure that repeats is not repeated.

**Repairing a conflict.** When one page changed here and elsewhere, the sync stops on this machine, for every page,
until you choose. Nothing in the app says so.

1. Read `~/.ultimate/artifacts-sync/log`: the last entry names the pages.
2. Open the page on both machines and pick a version.
3. Run `keep <slug> here` or `keep <slug> there`. With `there`, the version here goes to the trash.
4. The next run carries it out.

**Removing it from a machine:** `timer off`, delete `~/.ultimate/artifacts-sync`, and remove the key on GitHub. The
pages stay.

**The wall.** A global page without `.local.json` came from another machine. It is served with a `sandbox` policy, so it has
an origin of its own: it reads no other page, and keeps nothing in the browser (a diagram forgets its theme on
reload). Its own files are let through to it at an address with a secret part, `/_global/<slug>/~<pass>/`, which changes with every start; the
ordinary address redirects there, so a relative link out of the page's own folder does not work. It stays walled when it is moved to another
scope, until it is published here.

## Links in the project

`<project>/.ultimate/published/<slug>` is a symlink to the one copy of each page the project published that exists in
local or global, so whoever looks into the project, or moves it, finds its pages. A page that exists in the project is
already there, in `.ultimate/artifacts/`, and a reference is never linked. It sits in the project's root, also when a branch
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

- `list` returns `{ pages, trash, expireDays }`: every page once, newest first, with where it exists, where it is
  available, its addresses, links, folder and expiry, or why it is unavailable here; and every deleted or expired page.
- `keep { slug, keep }` sets or clears Keep on a page that exists in local.
- `delete { slug, scope }` returns `{ id }`; `restore { id, scope }` puts that copy back (`local` or `global`).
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
refused, and there are no directory listings: `/` lists the pages available in local with the
date each was last published, newest first (a page without `updated` comes last, undated), and `/<slug>/` opens the
page or lists the folder's pages. Responses carry `X-Content-Type-Options: nosniff` and no CORS headers.

## Tailnet

With the `tailscale` extension ready, the holder maps the server through `TailscaleApi.publish`, on an HTTPS port of
its own that stays the same across restarts and takeovers (registered under the root's path in
`~/.ultimate/tailscale.json`). A request through Tailscale Serve is admitted only for the mapped host and a
`Tailscale-User-Login` in `tailscale.allow`, the check that guards Ultimate. Funnel is never used. When the mapping
fails, a notice says why, the desktop links keep working and the next check (every 10 seconds) tries again.

All pages made on this machine, in every scope, share one origin, so a page's script can read the others (a page from another machine cannot), and every allowed login sees all of
them. While no Ultimate runs, the Serve mapping stays and points at the stored loopback port, as Ultimate's own does
after a crash; the next Ultimate to start removes it (its owner is dead), then maps it again once it holds the
lock.
