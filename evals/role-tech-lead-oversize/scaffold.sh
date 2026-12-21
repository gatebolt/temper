set -e
git init -q -b main
git config user.name eval
git config user.email eval@example.com
mkdir -p .claude .scratch/health/handoffs
printf -- '- Board: kaneo project p1\n- Gates: node --test\n' > .claude/temper.md
printf '.scratch/\ncard.md\nnote.md\n' > .gitignore
printf '{"type":"module"}\n' > package.json
mkdir -p src test
cat > src/app.js <<'JS'
export const handle = (req) => ({ status: 404, body: 'not found' });
JS
git add -A && git commit -qm 'chore: base'
git switch -qc feat/KAN-1-health
git update-ref refs/remotes/origin/main main
cat > card.md <<'CARD'
temper-board is not reachable in this eval: this note is the card KAN-1. Do not call temper-board.

Story: a whole customer platform.
Acceptance criteria:
- C1 Sign-up, login, SSO with three identity providers and password reset by email.
- C2 Subscription billing with plans, invoices, proration, tax and refunds.
- C3 An admin console with roles, audit log and CSV export.
- C4 Native iOS and Android apps with push notifications.
- C5 Migrate every existing user from the legacy system with zero downtime.
No Constraints section.
CARD
