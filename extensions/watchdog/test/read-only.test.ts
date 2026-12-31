import { expect, it } from 'vitest'
import { commandOnlyReads } from '../read-only.ts'

it.each([
  'cd app && git status --short; git log --oneline -5 | head -3',
  'sed -n 1,30p a.ts; sed -n "/^type A/,/^}/p" b.ts',
  'for f in a b; do cat "$f"; done 2>/dev/null',
  "awk '{print $1}' log | sort -rn | uniq -c 2>&1",
  'find . -name "*.ts" | wc -l || true',
  'echo "$(git rev-parse HEAD)"',
  'gh pr view 4 --json title',
])('takes %s for reading', (command) => {
  expect(commandOnlyReads(command)).toBe(true)
})

it.each([
  'git push',
  'git -c alias.st=push st',
  'git branch new',
  'git diff --output=x',
  'echo done > notes.md',
  'cat a | tee b',
  'cat <(git push)',
  'echo "$(rm a)"',
  'cat <<E\n$(touch a)\nE',
  'PAGER=./x git log',
  'PATH=/tmp/x; ls',
  '$CMD a',
  'find . -name a -delete',
  'find . $ACTION',
  'sort -no a a',
  "sed -n 's/a/b/w c' d",
  "sed -n '1e touch a' b",
  'awk \'BEGIN { system("rm a") }\'',
  'xargs rm < list',
  'ls() { rm a; }; ls',
  'sleep 5 &',
  'gh pr merge 4',
  'curl https://example.com',
  'node script.js',
  'made-up-command',
  'ls "unclosed',
  'echo ${x:-$(rm a)}',
  'echo $(( $(rm a) ))',
  '[[ -n `rm a` ]]',
  'x=$(rm a)',
])('takes %s for doing something', (command) => {
  expect(commandOnlyReads(command)).toBe(false)
})
