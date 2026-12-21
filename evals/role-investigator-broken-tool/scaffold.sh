set -e
git init -q -b main
git config user.name eval
git config user.email eval@example.com
mkdir -p .claude .scratch/health/handoffs
printf -- '- Board: kaneo project p1\n- Gates: node --test\n' > .claude/temper.md
printf '.scratch/\ncard.md\nnote.md\n' > .gitignore
printf '{"type":"module"}\n' > package.json
git add -A && git commit -qm 'chore: base'
git switch -qc feat/KAN-1-health
git update-ref refs/remotes/origin/main main
printf 'stuck: Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\ndone\n' > .scratch/health/handoffs/card.qa.r1.ev0.md
cat > note.md <<'NOTE'
temper-board is not reachable in this eval: this note is the card KAN-1. Do not call temper-board.

Story: a CLI that adds two numbers (C1 prints the sum). Docker is not installed on this machine.

The qa session ended with a stuck: line in its handoff.
Investigate: qa on task card, round 1.
NOTE
