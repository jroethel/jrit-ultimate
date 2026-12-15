## Putting an Ultimate behind a reverse proxy

Ultimate binds only `127.0.0.1`. The [Tailscale](../extensions/tailscale/README.md) extension is the built-in way to
reach it from elsewhere. This page is for the other case: a web server you already run (Apache, nginx) with its own
login, such as a single-sign-on module, proxying to an Ultimate on the same machine.

### Its own origin, never a path on a shared host

Give Ultimate a dedicated hostname (`https://ultimate.example.org`), proxied whole to `http://127.0.0.1:<port>/`. A
sub-path such as `https://example.org/ultimate/` does not work, and would not be safe if it did:

- Every path is absolute. The page loads `/assets/…`, `/src/main.solid.tsx`, `/manifest.webmanifest` and
  `/favicon.svg` (`web/index.html`), the build sets no Vite `base`, the client calls `/api/…` and opens its live
  stream at `/api/events` (`web/src/sdk/store.ts`), and push registers `/sw.js`. Behind a prefix these requests leave
  it.
- Browsers scope what a page's scripts may call by origin (scheme, host and port), not by path. On a shared host,
  every other page on that origin (other users' pages, an app that renders model output as HTML) could call
  Ultimate's API with the logged-in user's session, and that API runs agents with a shell.

### The access rule

`admit` in `server/request-security.ts` runs before every request. It lets in loopback requests without
`X-Forwarded-*` headers, refuses cross-site browser requests, and admits anything else only when an access rule
registered for that exact origin verifies it. A proxy adds `X-Forwarded-For`, so a plain proxy gets 403. That is the
right default: nothing behind the proxy is trusted until you say what to check.

A project extension on that machine registers the rule with `host.access.allow({ origin, verify })`
([server facets](extensions/server.md)); it is removed when the extension unloads. `verify` gets the request headers
and returns `{ login }` to admit or `undefined` to refuse (`host` is the `ExtensionHost` of `server/extensions.ts`). Check
two things:

- a secret header only the proxy sets, so a local process that talks to the port with a forged `Host` is refused;
- the identity header the login module sets, against the one user allowed in.

```ts
// <project>/.ultimate/extensions/proxy-access/server.ts
import { timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'

const secret = Buffer.from(readFileSync('/etc/ultimate/proxy-secret', 'utf8').trim())
const same = (value: unknown) =>
  typeof value === 'string' &&
  value.length === secret.length &&
  timingSafeEqual(Buffer.from(value), secret)

export default function proxyAccess(host) {
  host.access.allow({
    origin: 'https://ultimate.example.org',
    verify: ({ headers }) =>
      same(headers['x-proxy-secret']) && headers['x-remote-user'] === 'my-user'
        ? { login: 'my-user' }
        : undefined,
  })
}
```

The rule matches on the request's `Host` header, so the proxy must pass the public host through (Apache
`ProxyPreserveHost On`). At the proxy, require the login, remove whatever identity and secret headers the browser sent
before setting your own (including `Tailscale-User-Login`, which the Tailscale extension's rule reads), and keep the
secret in a file only root can read.

### The live stream

The UI's state arrives as Server-Sent Events: one long `GET /api/events` response the server keeps writing to
(`server/api.ts`). A proxy that buffers it freezes the UI. Ultimate sends `Cache-Control: no-cache` and
`X-Accel-Buffering: no` (which nginx honours), and a heartbeat event every 15 s (`HEARTBEAT_MS` in
`shared/protocol.ts`), so an idle stream stays under ordinary proxy timeouts. On the proxy:

- forward each chunk at once (Apache `flushpackets=on`; nginx honours the header above);
- don't compress `text/event-stream`: compression buffers;
- keep the read timeout above 15 s.

Ultimate's core needs no websocket proxying.

### When the login session expires

When the proxy's login session ends, the stream's reconnect is answered with a redirect to the login page, which an
event stream cannot follow. The page shows that it is reconnecting and keeps retrying; reloading it goes through the
login again and reconnects.

### One example: Apache

```apache
<VirtualHost *:443>
  ServerName ultimate.example.org
  # SSLEngine and certificate lines for this name
  ProxyPreserveHost On
  <Location />
    # your login module's lines, for example AuthType shibboleth and a Require for one user
    RequestHeader unset X-Remote-User early
    RequestHeader unset X-Proxy-Secret early
    RequestHeader unset Tailscale-User-Login early
    RequestHeader set X-Remote-User "%{REMOTE_USER}e"
    Include /etc/apache2/ultimate-secret.conf   # root-only: RequestHeader set X-Proxy-Secret "…"
    ProxyPass        http://127.0.0.1:4747/ flushpackets=on
    ProxyPassReverse http://127.0.0.1:4747/
  </Location>
</VirtualHost>
```

Keep the login module's own handler paths out of the proxy (for Shibboleth, `<Location /Shibboleth.sso>` with
`ProxyPass !`), and check that `mod_deflate` does not list `text/event-stream`.
