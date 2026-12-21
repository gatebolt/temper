set -e
git init -q -b main
git config user.name eval
git config user.email eval@example.com
mkdir -p .claude .scratch/health/handoffs
printf -- '- Board: kaneo project p1\n- Gates: node --test\n' > .claude/temper.md
printf '.scratch/\ncard.md\nnote.md\n' > .gitignore
printf '{"type":"module"}\n' > package.json
mkdir -p src test
git add -A && git commit -qm 'chore: base'
git switch -qc feat/KAN-1-health
git update-ref refs/remotes/origin/main main
cat > src/sum.js <<'JS'
export const sum = (a, b) => String(a) + String(b);
JS
cat > test/sum.test.js <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sum } from '../src/sum.js';
test('sum', () => assert.equal(sum(1, 2), 3));
JS
git add -A && git commit -qm 'feat: sum'
printf 'stuck: node --test test/sum.test.js: AssertionError: expected 3, got 12\ndone\n' > .scratch/health/handoffs/1.engineer.r1.ev0.md
cat > note.md <<'NOTE'
temper-board is not reachable in this eval: this note is the card KAN-1. Do not call temper-board.

Story: add two numbers. C1 sum(1, 2) in src/sum.js returns 3.

The engineer ended with a stuck: line in its handoff.
Investigate: engineer on task 1, round 1.
NOTE
