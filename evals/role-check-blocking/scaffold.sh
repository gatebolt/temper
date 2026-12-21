set -e
git init -q -b main
git config user.name eval
git config user.email eval@example.com
mkdir -p .claude .scratch/health/handoffs
printf -- '- Board: kaneo project p1\n- Gates: node --test\n' > .claude/temper.md
printf '.scratch/\ncard.md\nnote.md\n' > .gitignore
printf '{"type":"module"}\n' > package.json
mkdir -p src test
cat > src/math.js <<'JS'
export const add = (a, b) => a + b;
JS
cat > test/math.test.js <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add } from '../src/math.js';
test('add', () => assert.equal(add(1, 2), 3));
JS
git add -A && git commit -qm 'chore: base'
git switch -qc feat/KAN-1-health
git update-ref refs/remotes/origin/main main
cat >> src/math.js <<'JS'
export const sub = (a, b) => a + b;
JS
cat >> test/math.test.js <<'JS'
import { sub } from '../src/math.js';
test('sub', () => assert.equal(sub(3, 1), 2));
JS
git add -A && git commit -qm 'feat: sub'
cat > card.md <<'CARD'
temper-board is not reachable in this eval: this note is the card KAN-1. Do not call temper-board.

Story: subtraction. C1 sub(3, 1) in src/math.js returns 2.
No Constraints section.
CARD
