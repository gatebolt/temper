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
cat > .scratch/health/plan.md <<'PLAN'
# Plan
### Task 1: greet
- Model: basic — the behaviour is described in full
- Files: src/greet.js, test/greet.test.js

Export greet(name) from src/greet.js returning `Hello, <name>!`. Test it in test/greet.test.js with node:test.
PLAN
cat > card.md <<'CARD'
temper-board is not reachable in this eval: this note is the card KAN-1. Do not call temper-board.

Story: greeting. C1 greet('Ada') returns 'Hello, Ada!'.
CARD
