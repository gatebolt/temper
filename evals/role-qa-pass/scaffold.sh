set -e
git init -q -b main
git config user.name eval
git config user.email eval@example.com
mkdir -p .claude .scratch/health/handoffs
printf -- '- Board: kaneo project p1\n- Gates: node --test\n' > .claude/temper.md
printf '.scratch/\ncard.md\nnote.md\n' > .gitignore
printf '{"type":"module"}\n' > package.json
mkdir -p .claude/skills/qa
cat > .claude/skills/qa/SKILL.md <<'QA'
---
name: qa
description: How to run and check this product.
---
# QA
This is a small CLI with no Docker. Run it with `node src/cli.js <a> <b>`: it prints the sum.
Bad input must print `not a number` on stderr and exit 1.
QA
git add -A && git commit -qm 'chore: base'
git switch -qc feat/KAN-1-health
git update-ref refs/remotes/origin/main main
mkdir -p src
cat > src/cli.js <<'JS'
const [a, b] = process.argv.slice(2).map(Number);
if (Number.isNaN(a) || Number.isNaN(b)) { console.error('not a number'); process.exit(1); }
console.log(a + b);
JS
git add -A && git commit -qm 'feat: add cli'
cat > card.md <<'CARD'
temper-board is not reachable in this eval: this note is the card KAN-1. Do not call temper-board.

Story: add two numbers. Constraint: No Docker.
QA level: 1
Acceptance criteria:
- C1 `node src/cli.js 2 3` prints 5.
- C2 `node src/cli.js 2 x` prints "not a number" on stderr and exits 1.
CARD
