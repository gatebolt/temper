#!/usr/bin/env bash
# Smoke check for /temper:auto on its Linux VM: preflight, one real card session reaching Kaneo, one land.
#
# Run from any folder, in the shell that will start claude, with both exported first:
#   read -rs TEMPER_KANEO_TOKEN && export TEMPER_KANEO_TOKEN TEMPER_KANEO_URL=http://<kaneo host>:<port>
#   bash <plugin>/.scratch/kanban-driven-workflow/smoke-check.sh
#
# Optional: TEMPER_SMOKE_PROJECT=<project id> picks the project the card session reads; by default, the first
# project of the first workspace the token sees.
#
# Needs claude, node 22.21+ and git on PATH. Uses one short `claude -p --model haiku --max-turns 3` session,
# with the loop's own argv, settings and CLAUDE_ENV_FILE. The land runs the real landCard and temper-gates
# against a throwaway bare repo; its board is a small in-memory stand-in (landCard only reads and moves the
# one card), so the land writes nothing to Kaneo. Writes only under a fresh temp folder, and removes it.
# Never prints or writes the token: every output line goes through `redact`, and it is never an argument.
set -euo pipefail

PLUGIN=$(cd "$(dirname "$0")/../.." && pwd)
PASSES=0
FAILS=0

redact() {
  awk 'BEGIN { t = ENVIRON["TEMPER_KANEO_TOKEN"] }
       { if (t != "") { while ((i = index($0, t)) > 0) $0 = substr($0, 1, i - 1) "***" substr($0, i + length(t)) } print }'
}
say() { printf '%s\n' "$*" | redact; }
result() { # result PASS|FAIL <name> <detail>
  if [ "$1" = PASS ]; then PASSES=$((PASSES + 1)); else FAILS=$((FAILS + 1)); fi
  say "$1  $2 — $3"
}

if [ -z "${TEMPER_KANEO_URL:-}" ] || [ -z "${TEMPER_KANEO_TOKEN:-}" ]; then
  say "Export TEMPER_KANEO_URL and TEMPER_KANEO_TOKEN first (see the top of this script). Nothing ran."
  exit 2
fi
say "== temper smoke check, $(date -u +%Y-%m-%dT%H:%M:%SZ), $(uname -srm), node $(node --version), claude $(claude --version 2>/dev/null | head -1 || echo missing)"

W=$(mktemp -d "${TMPDIR:-/tmp}/temper-smoke-XXXXXX")
W=$(cd "$W" && pwd -P)
cleanup() { rm -rf "$W"; }
trap cleanup EXIT
# The card session reads a real project, so a pass means Kaneo answered the token with data. It's
# TEMPER_SMOKE_PROJECT (a project id), else the first project of the first workspace the token sees.
# This lookup runs outside the card session; nothing here writes to Kaneo.
PROJECT=${TEMPER_SMOKE_PROJECT:-}
if [ -z "$PROJECT" ]; then
  PROJECT=$(node "$PLUGIN/bin/temper-board" workspaces 2>/dev/null | node -e '
    const ws = JSON.parse(require("fs").readFileSync(0, "utf8")); if (Array.isArray(ws) && ws[0]?.id) console.log(ws[0].id)' 2>/dev/null || true)
  [ -n "$PROJECT" ] && PROJECT=$(node "$PLUGIN/bin/temper-board" projects --workspace "$PROJECT" 2>/dev/null | node -e '
    const ps = JSON.parse(require("fs").readFileSync(0, "utf8")); if (Array.isArray(ps) && ps[0]?.id) console.log(ps[0].id)' 2>/dev/null || true)
fi
export GIT_AUTHOR_NAME=smoke GIT_AUTHOR_EMAIL=smoke@example.invalid GIT_COMMITTER_NAME=smoke GIT_COMMITTER_EMAIL=smoke@example.invalid

# 1. The preflight /temper:auto runs before the grill.
for check in platform node creds; do
  if out=$(node "$PLUGIN/bin/temper-preflight" "$check" 2>&1); then result PASS "preflight $check" "$(printf %s "$out" | redact | head -1)"
  else result FAIL "preflight $check" "$(printf %s "$out" | redact | head -1)"; fi
done

# A bare repo and its --no-hardlinks loop clone, as /temper:auto leaves them, with a Gates: line of `true`.
git init -q --bare -b main "$W/app.git"
git init -q -b main "$W/seed"
mkdir -p "$W/seed/.claude"
printf '.claude/worktrees/\n' > "$W/seed/.gitignore"
printf -- '- Gates: true\n' > "$W/seed/.claude/temper.md"
git -C "$W/seed" add -A
git -C "$W/seed" commit -q -m init
git -C "$W/seed" push -q "$W/app.git" main
git clone -q --no-hardlinks "$W/app.git" "$W/loop"

# 2. A real card session reads a real project through temper-board, with the token kept to it (CLAUDE_ENV_FILE).
if [ -z "$PROJECT" ]; then
  result FAIL "card session: temper-board reads project cards with the token" "no project visible to this token: set TEMPER_SMOKE_PROJECT"
  PROJECT=none
fi
node "$PLUGIN/bin/temper-settings" --loop-folder "$W/loop" --origin "$W/app.git" --project "$PROJECT" \
  --kaneo-url "$TEMPER_KANEO_URL" --out "$W/run/settings.json" --compose-project "temper-$PROJECT-card" >/dev/null
say "-- card session (claude -p, haiku, --max-turns 3); this can take a minute"
# The marker is printed through printf, so the command's own text never matches it.
set +e
(cd "$W/loop" && PATH="$PLUGIN/bin:$PATH" TEMPER_ORIGIN="$W/app.git" TEMPER_KANEO_PROJECT="$PROJECT" TEMPER_CARD=SMK-1 \
  CLAUDE_ENV_FILE="$W/run/settings.env.sh" claude -p \
  "Run exactly this Bash command once, unchanged, then reply DONE and nothing else: temper-board cards --project $PROJECT >$W/board.out 2>$W/board.err; printf 'PROBE_%s=exit %s %s\\n' KANEO \"\$?\" \"\$(head -c 300 $W/board.err | tr '\\n' ' ')\"" \
  --settings "$W/run/settings.json" --setting-sources user --strict-mcp-config --permission-mode bypassPermissions \
  --output-format stream-json --verbose --plugin-dir "$PLUGIN" --model haiku --max-turns 3 > "$W/card.jsonl" 2>"$W/card.err")
say "claude exit: $?"
N=$(grep -o 'PROBE_KANEO=[^"\\]*' "$W/card.jsonl" | head -1 | sed 's/^PROBE_KANEO=//')
set -e
# Passes only when temper-board exited 0 and printed the project's cards as a JSON list. Any error fails:
# no token, a refused token (401), no connection, or a missing project.
CARDS=$(node -e '
  try { const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(Array.isArray(c) ? c.length : "") } catch {}' "$W/board.out" 2>/dev/null || true)
if [ "$PROJECT" != none ]; then
  case "${N:-}" in
    'exit 0'*) if [ -n "$CARDS" ]; then result PASS "card session: temper-board reads project cards with the token" "$CARDS cards in $PROJECT"
               else result FAIL "card session: temper-board reads project cards with the token" "exit 0 but no card list"; fi ;;
    *) result FAIL "card session: temper-board reads project cards with the token" "${N:-no probe output}"
       head -5 "$W/card.err" | redact ;;
  esac
fi

# 3. A land merges a card branch with one commit into the bare repo's main.
git -C "$W/loop" checkout -q -b feat/smk-1-smoke
printf 'smoke\n' > "$W/loop/smoke.txt"
git -C "$W/loop" add smoke.txt
git -C "$W/loop" commit -q -m 'add smoke'
git -C "$W/loop" checkout -q main
BEFORE=$(git --git-dir "$W/app.git" rev-parse main)
set +e
LAND=$(cd "$W" && SMOKE_LOOP="$W/loop" SMOKE_ORIGIN="$W/app.git" SMOKE_HOME="$W/home" SMOKE_PLUGIN="$PLUGIN" node --input-type=module -e '
const { landCard } = await import(`${process.env.SMOKE_PLUGIN}/lib/land.mjs`);
let card = { id: "c1", number: 1, ticket: "SMK-1", title: "Add smoke", column: "Testing", labels: ["ready-to-land"], description: "## Review record\n\n- smoke", parentId: null };
const board = {
  getCard: async () => ({ ...card }), listCards: async () => [{ ...card }],
  updateCard: async (id, fields) => { card = { ...card, ...fields }; },
  moveCard: async (id, column) => { card = { ...card, column }; },
  unlabel: async (id, name) => { card = { ...card, labels: card.labels.filter((l) => l !== name) }; },
};
const r = await landCard({ card, board, loopFolder: process.env.SMOKE_LOOP, originPath: process.env.SMOKE_ORIGIN, projectId: "smoke",
  home: process.env.SMOKE_HOME, events: (l) => console.error(l) });
console.log(JSON.stringify({ ...r, column: card.column }));
' 2>"$W/land.err")
set -e
AFTER=$(git --git-dir "$W/app.git" rev-parse main)
if [ "$AFTER" != "$BEFORE" ] && [ "$(git --git-dir "$W/app.git" rev-parse "$AFTER^")" = "$BEFORE" ] \
   && git --git-dir "$W/app.git" cat-file -e "$AFTER:smoke.txt" 2>/dev/null; then
  result PASS "land: main in the bare repo moved to include the card's commit" "$LAND"
else
  result FAIL "land: main in the bare repo moved to include the card's commit" "${LAND:-no result}"
  redact < "$W/land.err" | tail -5
fi
if out=$(git --git-dir "$W/app.git" fsck --no-dangling --no-progress 2>&1); then result PASS "land: git fsck of the bare repo is clean" "ok"
else result FAIL "land: git fsck of the bare repo is clean" "$(printf %s "$out" | head -3 | tr '\n' ' ')"; fi

say "== $PASSES passed, $FAILS failed"
[ "$FAILS" -eq 0 ]
