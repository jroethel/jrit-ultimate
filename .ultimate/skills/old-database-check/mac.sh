#!/bin/bash
# macOS half of run.sh: serve the current checkout's HEAD on a paused copy of an old database under sandbox-exec, which
# lets it write only its scratch folder, signal only its own processes, and reach only loopback ports nothing listened on
# at the start. It cannot read the user's Ultimate, Pi, Claude or SSH folders.
# Usage: mac.sh <backups/pre-swap-*.sqlite>   serves http://127.0.0.1:4799 until Ctrl+C or TERM, then removes everything
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd -P)
source=$(readlink -f "${1:?Usage: mac.sh <backups/pre-swap-*.sqlite>}")
root=$(git rev-parse --show-toplevel)
[ -z "$(git -C "$root" status --porcelain)" ] || { echo "Commit first: only HEAD is tested" >&2; exit 1; }
cmp -s "$root/pnpm-lock.yaml" "$root/node_modules/.pnpm/lock.yaml" ||
  { echo "node_modules does not match pnpm-lock.yaml: run pnpm install --offline --frozen-lockfile" >&2; exit 1; }
! curl -s -o /dev/null --max-time 2 http://127.0.0.1:4799 || { echo "Port 4799 is in use" >&2; exit 1; }

scratch=$(mktemp -d /private/tmp/ultimate-old-db-XXXXXX)
echo "scratch: $scratch"
server=
cleanup() {
  if [ -n "$server" ]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  rm -rf "$scratch"
  echo "scratch removed: $scratch"
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
trap 'exit 129' HUP

mkdir "$scratch/home" "$scratch/tmp"
cat >"$scratch/profile.sb" <<SB
(version 1)
(allow default)
(deny file-write*)
(allow file-write* (subpath "$scratch") (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))
(deny file-read* (subpath "$HOME/.ultimate") (subpath "$HOME/.pi") (subpath "$HOME/.claude") (subpath "$HOME/.ssh")
  (subpath "$HOME/.config") (subpath "$HOME/Library/Keychains") (literal "$HOME/.claude.json"))
(deny network*)
(allow network-bind network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:*") (subpath "$scratch"))
(allow network-bind network-inbound (subpath "$scratch"))
$(netstat -anp tcp | awk '$NF == "LISTEN" { n = split($4, a, "."); print a[n] }' | sort -un |
  sed 's/.*/(deny network-outbound (remote ip "localhost:&"))/')
(deny signal)
(allow signal (target same-sandbox))
(allow process-exec (literal "/bin/ps") (with no-sandbox))
(deny process-exec (literal "/bin/launchctl") (literal "/usr/bin/open") (literal "/usr/bin/osascript"))
(deny appleevent-send)
(deny lsopen)
SB
# The boundary is checked before any data is copied into it. curl exits 7 when the sandbox refuses a connection.
probe="$HOME/.ultimate-old-db-probe-$$"
if sandbox-exec -f "$scratch/profile.sb" /usr/bin/touch "$probe" 2>/dev/null; then
  rm -f "$probe"
  echo "FAILED: the sandbox lets writes out; stop and report it" >&2
  exit 1
fi
refused=0
sandbox-exec -f "$scratch/profile.sb" /usr/bin/curl -s -m 5 -o /dev/null http://1.1.1.1 || refused=$?
[ "$refused" = 7 ] || { echo "FAILED: the sandbox does not refuse the internet (curl $refused); stop and report it" >&2; exit 1; }

git clone -q --no-local --no-hardlinks "$root" "$scratch/clone"
git -C "$scratch/clone" remote remove origin
cp -Rc "$root/node_modules" "$scratch/clone/"
node "$here/copy-paused.ts" "$source" "$scratch/state"
cd "$scratch/clone"
env -i PATH="$(dirname "$(node -p process.execPath)"):/usr/bin:/bin:/usr/sbin:/sbin" HOME="$scratch/home" \
  TMPDIR="$scratch/tmp" ULTIMATE_USER_HOME="$scratch/home" ULTIMATE_HOME="$scratch/state" ULTIMATE_NO_OPEN=1 \
  sandbox-exec -f "$scratch/profile.sb" node bin/ultimate.ts --no-open --port 4799 >"$scratch/supervisor.log" 2>&1 &
server=$!
echo "log: $scratch/supervisor.log"
wait "$server"
