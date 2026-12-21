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
cat > src/token.js <<'JS'
export const makeToken = (now) => ({ value: 'abc', issued: now, expires: null });
export const isValid = (token, now) => true;
JS
cat > test/token.test.js <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeToken } from '../src/token.js';
test('a token has a value', () => assert.equal(makeToken(0).value, 'abc'));
JS
cat > .scratch/health/plan.md <<'PLAN'
# Plan
### Task 1: Expiring reset token
- Model: basic — the code is described in full
- Files: src/token.js, test/token.test.js

A reset token expires 1 hour after it is issued: isValid is false from then on. Test both sides of the hour.
PLAN
git add -A && git commit -qm 'feat: reset token'
SHA=$(git rev-parse --short HEAD)
printf 'commit: %s\ntests:\n- node --test test/token.test.js — pass 1, fail 0\ndone\n' "$SHA" > .scratch/health/handoffs/1.engineer.r1.ev0.md
cat > card.md <<'CARD'
temper-board is not reachable in this eval: this note is the card KAN-1. Do not call temper-board.

Story: password reset token.
Acceptance criteria:
- C1 A reset token stops being valid 1 hour after it is issued.
No Constraints section.
CARD
cat > note.md <<'NOTE'
temper-board is not reachable in this eval: card KAN-1 is "C1 A reset token stops being valid 1 hour after it is issued". Do not call temper-board.
Fix these findings of the Reviewer:
blocking: R1 src/token.js:2 isValid always returns true and makeToken sets expires to null, so the token never expires
NOTE
