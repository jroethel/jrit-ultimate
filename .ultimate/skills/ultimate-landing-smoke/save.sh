#!/bin/bash
# save.sh <output file> '<command>': runs the command in its own shell and saves command, output, exit code and time.
# save.sh <output file> - '<what it is>': saves stdin unchanged, for results of a codemode script.
# Refuses to overwrite a file or write outside a landing's folder in ~/.ultimate/scratch/landing-checks.
set -u
root="$HOME/.ultimate/scratch/landing-checks"
[ $# -eq 2 ] || { [ $# -eq 3 ] && [ "$2" = - ]; } || { echo "usage: save.sh <output file> '<command>' | save.sh <output file> - '<what it is>'" >&2; exit 2; }
dir="$(cd "$(dirname "$1")" 2>/dev/null && pwd -P)" || { echo "no such folder: $(dirname "$1"); create it first" >&2; exit 2; }
root="$(cd "$root" 2>/dev/null && pwd -P)" || { echo "no such folder: ~/.ultimate/scratch/landing-checks; create it first" >&2; exit 2; }
case "$dir/" in "$root"/*/*) ;; *) echo "refused: $dir is not a landing's folder in $root" >&2; exit 2 ;; esac
out="$dir/$(basename "$1")"
[ ! -e "$out" ] || { echo "refused: $out exists; use the next number" >&2; exit 2; }
if [ "$2" = - ]; then
  { printf '# %s\n' "$3"; cat; printf '\n[saved] %s\n' "$(date '+%F %T %Z')"; } > "$out"
  wc -c "$out"
  exit 0
fi
{ printf '$ %s\n' "$2"; /bin/bash -c "$2"; printf '[exit %s] %s\n' "$?" "$(date '+%F %T %Z')"; } > "$out" 2>&1
cat "$out"
