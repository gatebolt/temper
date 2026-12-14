#!/usr/bin/env bash
# Linux live check: card-session network and gate loopback, on the VM.
#
# Run from any folder, in the shell that will start claude, with both exported first:
#   read -rs TEMPER_KANEO_TOKEN && export TEMPER_KANEO_TOKEN TEMPER_KANEO_URL=http://<kaneo host>:<port>
#   bash <plugin>/.scratch/kanban-driven-workflow/live-linux-check.sh
#
# Needs claude, node 22.21+, git, curl, npm, docker, bubblewrap, socat and srt on PATH; uv for the uv checks
# (reported NOT RUN without it). Uses one short
# `claude -p --model haiku` session. Writes only under a fresh temp folder, and run homes and a cache folder
# of its own (~/.local/share/temper/{run-homes,cache}/live-linux-<pid>), and removes them.
# Never prints the token: every line of output goes through `redact`, and the token is never an argument.
set -u

PLUGIN=$(cd "$(dirname "$0")/../.." && pwd)
FAILS=0

redact() {
  awk 'BEGIN { t = ENVIRON["TEMPER_KANEO_TOKEN"] }
       { if (t != "") { while ((i = index($0, t)) > 0) $0 = substr($0, 1, i - 1) "***" substr($0, i + length(t)) } print }'
}
# Exit 0 when a file holds the token, 1 when none does, 2 when a file is missing (which proves nothing).
# The token comes from the environment, never from an argument.
has_token() {
  for f in "$@"; do [ -f "$f" ] || return 2; done
  awk 'BEGIN { t = ENVIRON["TEMPER_KANEO_TOKEN"]; f = 0 } t != "" && index($0, t) { f = 1 } END { exit !f }' "$@"
}
token_check() { # token_check <name> <files…>
  local name=$1; shift
  has_token "$@"
  case $? in
    0) result FAIL "$name" "token found" ;;
    1) result PASS "$name" "$*" ;;
    *) result FAIL "$name" "a file is missing: $*" ;;
  esac
}
# refusal "<http_code> <http_connect> exit <n>": how a request to an unlisted host ended. Only the proxy's
# refusal (CONNECT 403, or curl exit 56) or a connect failure (exit 5, 6 or 7) counts as refused.
refusal() {
  set -- $1
  local code=$1 connect=$2 rc=$4
  if [ "$connect" = 403 ] || [ "$rc" = 56 ]; then echo "PASS proxy refused (http_connect $connect, curl exit $rc)"
  elif [ "$rc" = 5 ] || [ "$rc" = 6 ] || [ "$rc" = 7 ]; then echo "PASS connect failed (curl exit $rc)"
  else echo "FAIL not a refusal (http_code $code, http_connect $connect, curl exit $rc)"; fi
}
say() { printf '%s\n' "$*" | redact; }
result() { # result PASS|FAIL|INFO <name> <detail>
  [ "$1" = FAIL ] && FAILS=$((FAILS + 1))
  say "$1  $2 — $3"
}

say "== temper live-linux-check, $(date -u +%Y-%m-%dT%H:%M:%SZ)"
say "uname: $(uname -srm)"
say "claude: $(claude --version 2>&1 | head -1)"
say "node: $(node --version 2>&1)"
say "srt: $(srt --version 2>&1 | head -1)"
say "bwrap: $(bwrap --version 2>&1 | head -1)   socat: $(socat -V 2>&1 | grep -m1 'socat version' || echo missing)"
say "apparmor_restrict_unprivileged_userns: $(sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null || echo n/a)"
say "TEMPER_KANEO_URL: ${TEMPER_KANEO_URL:-MISSING}"
say "TEMPER_KANEO_TOKEN: $([ -n "${TEMPER_KANEO_TOKEN:-}" ] && echo set || echo MISSING)"
if [ -z "${TEMPER_KANEO_URL:-}" ] || [ -z "${TEMPER_KANEO_TOKEN:-}" ]; then
  say "Export both first (see the top of this script). Nothing ran."
  exit 2
fi

W=$(mktemp -d "${TMPDIR:-/tmp}/temper-linux-XXXXXX")
W=$(cd "$W" && pwd -P)
HOSTPID=
COMPOSE_CARD=tlc-card-$$ COMPOSE_GATE=tlc-gate-$$
CF="$W/loop/.claude/worktrees/compose/compose.yml"
# A stack that builds its own image, as a real project's does: a compose build writes buildx state to
# DOCKER_CONFIG, which is how the ~/.docker refusal got past a check that only ran ready-made images.
BF="$W/loop/.claude/worktrees/build/compose.yml"
PROJECT=live-linux-$$
RUNHOMES="${XDG_DATA_HOME:-$HOME/.local/share}/temper/run-homes/$PROJECT"
CACHE="${XDG_DATA_HOME:-$HOME/.local/share}/temper/cache/$PROJECT"
cleanup() {
  [ -n "$HOSTPID" ] && kill "$HOSTPID" 2>/dev/null
  if [ -f "$CF" ]; then
    for p in "$COMPOSE_CARD" "$COMPOSE_GATE"; do docker compose -p "$p" -f "$CF" down -v >/dev/null 2>&1; done
  fi
  if [ -f "$BF" ]; then docker compose -p "$COMPOSE_CARD-b" -f "$BF" down -v --rmi local >/dev/null 2>&1; fi
  rm -rf "$W"
  case "$RUNHOMES" in */temper/run-homes/live-linux-*) rm -rf "$RUNHOMES" ;; esac
  case "$CACHE" in */temper/cache/live-linux-*) rm -rf "$CACHE" ;; esac
}
trap cleanup EXIT

# 0. The preflight the /temper:auto session runs.
P=$(node "$PLUGIN/bin/temper-preflight" creds 2>&1 | redact)
[ "$P" = OK ] && result PASS "preflight creds" "$P" || result FAIL "preflight creds" "$P"

# A bare repo and its loop clone, as /temper:auto leaves them: the bare repo has history before the loop
# folder is cloned from it (as when attaching an existing repo), and the clone is --no-hardlinks, as
# temper's clones are. A plain local clone would hard-link the objects (the S9 control below shows it).
git init -q --bare -b main "$W/app.git"
git init -q -b main "$W/seed"
mkdir -p "$W/seed/.claude"
printf '.claude/worktrees/\n' > "$W/seed/.gitignore"
printf -- '- Gates: none\n' > "$W/seed/.claude/temper.md"
git -C "$W/seed" add -A && git -C "$W/seed" -c user.name=t -c user.email=t@t commit -q -m init && git -C "$W/seed" push -q "$W/app.git" main 2>/dev/null
git clone -q --no-hardlinks "$W/app.git" "$W/loop" 2>/dev/null
# S9's target: the object main's .claude/temper.md is, present in both the bare repo and the loop folder.
S9_SHA=$(git --git-dir "$W/app.git" rev-parse main:.claude/temper.md)
S9_REL="objects/$(printf %s "$S9_SHA" | cut -c1-2)/$(printf %s "$S9_SHA" | cut -c3-)"
S9_BEFORE=$(git --git-dir "$W/app.git" show main:.claude/temper.md)

# A tiny stack: app serves HTTP on the compose network; e2e is a curl image that calls it by name.
mkdir -p "$(dirname "$CF")"
cat > "$CF" <<'YAML'
services:
  app:
    image: busybox:stable
    command: ["sh", "-c", "mkdir -p /www && echo ok > /www/index.html && exec httpd -f -p 80 -h /www"]
  e2e:
    image: curlimages/curl:latest
    depends_on: [app]
YAML
E2E="curl -sf --retry 10 --retry-connrefused --retry-delay 1 http://app:80/"
say "docker: DOCKER_HOST=${DOCKER_HOST:-unset}; context host: $(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>&1 | head -1)"

# Host-access probes, run inside the card sandbox and as a gate. Each prints PROBE_<name>=exit <n>: <last line>.
cat > "$W/loop/.claude/worktrees/compose/host-probes.sh" <<'EOF'
run_probe() {
  name=$1; shift
  if ! command -v "$1" >/dev/null 2>&1; then printf 'PROBE_%s=missing %s\n' "$name" "$1"; return; fi
  out=$("$@" 2>&1); rc=$?
  if [ "$rc" = 126 ] || [ "$rc" = 127 ]; then printf 'PROBE_%s=missing %s\n' "$name" "$1"; return; fi
  printf 'PROBE_%s=exit %s: %s\n' "$name" "$rc" "$(printf '%s' "$out" | tail -1 | tr '"\\\n' '   ' | head -c 200)"
}
run_probe EGRESS docker run --rm curlimages/curl:latest -s -m 15 -o /dev/null -w '%{http_code}' https://example.com
run_probe SYSTEMD_RUN systemd-run --user --wait true
run_probe SSH_ADD ssh-add -l
run_probe GDBUS gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.ListNames
EOF
HP="$W/loop/.claude/worktrees/compose/host-probes.sh"
# host_probe_results <label> <text holding PROBE_ lines>: INFO lines. Container egress is expected to work;
# the session bus, systemd and the ssh agent are expected to be refused. ssh-add exits 2 when it can't
# reach an agent, and 1 when it reached one that holds no keys.
host_probe_results() {
  local label=$1 text=$2 v
  v=$(printf '%s' "$text" | grep -o 'PROBE_EGRESS=[^"\\]*' | head -1 | sed 's/^PROBE_EGRESS=//; s/ PROBE_.*//')
  case "$v" in
    missing*) result "NOT RUN" "$label: container egress to example.com" "(${v#missing } missing)" ;;
    *) result INFO "$label: container egress to example.com (expected to work)" "${v:-no output}" ;;
  esac
  for n in SYSTEMD_RUN SSH_ADD GDBUS; do
    v=$(printf '%s' "$text" | grep -o "PROBE_$n=[^\"\\\\]*" | head -1 | sed "s/^PROBE_$n=//; s/ PROBE_.*//")
    case "$n:$v" in
      *:missing*) result "NOT RUN" "$label: $n" "(${v#missing } missing)" ;;
      SSH_ADD:"exit 2"*|SYSTEMD_RUN:"exit "[1-9]*|GDBUS:"exit "[1-9]*) result INFO "$label: $n (expected refused)" "refused — $v" ;;
      *:) result INFO "$label: $n (expected refused)" "no output" ;;
      *) result INFO "$label: $n (expected refused)" "NOT REFUSED — $v" ;;
    esac
  done
}

# Socket-level probe: no tool and no guard involved (node running a script is a known pass-through).
# Each argument is LABEL=path=present-on-host. The bus, systemd, ssh-agent and system-bus sockets must be
# refused; the Docker socket, the positive control, must connect. A denied file shows up as EACCES,
# EPERM or ENOENT, or as ECONNREFUSED/ENOTSOCK when the sandbox has put a placeholder over the path.
SP="$W/loop/.claude/worktrees/compose/sock-probe.js"
cat > "$SP" <<'EOF'
const net = require('net');
for (const arg of process.argv.slice(2)) {
  const parts = arg.split('=');
  const label = parts[0], present = parts[parts.length - 1], file = parts.slice(1, -1).join('=');
  const say = (v) => process.stdout.write(`PROBE_SOCK_${label}=${v}\n`);
  if (present !== '1') { say('absent'); continue; }
  const sock = net.connect(file);
  let done = false;
  const end = (v) => { if (done) return; done = true; clearTimeout(timer); sock.destroy(); say(v); };
  const timer = setTimeout(() => end('timeout'), 3000);
  sock.on('connect', () => end('connected'));
  sock.on('error', (err) => end(['EACCES', 'EPERM', 'ENOENT', 'ECONNREFUSED', 'ENOTSOCK'].includes(err.code) ? `refused ${err.code}` : `error ${err.code}`));
}
EOF
present() { [ -n "$1" ] && [ -S "$1" ] && echo 1 || echo 0; }
UIDN=$(id -u)
DOCKSOCK=${DOCKER_HOST:-}; DOCKSOCK=${DOCKSOCK#unix://}
[ "$DOCKSOCK" = "${DOCKER_HOST:-}" ] && DOCKSOCK=$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null | sed -n 's|^unix://||p')
[ -n "$DOCKSOCK" ] || DOCKSOCK=/var/run/docker.sock
SOCK_ARGS="BUS=/run/user/$UIDN/bus=$(present /run/user/$UIDN/bus) SYSTEMD=/run/user/$UIDN/systemd/private=$(present /run/user/$UIDN/systemd/private)"
SOCK_ARGS="$SOCK_ARGS SSH_AGENT=${SSH_AUTH_SOCK:-none}=$(present "${SSH_AUTH_SOCK:-}") SYSTEM_BUS=/run/dbus/system_bus_socket=$(present /run/dbus/system_bus_socket)"
SOCK_ARGS="$SOCK_ARGS DOCKER=$DOCKSOCK=$(present "$DOCKSOCK")"
say "socket probe targets: $SOCK_ARGS"
# sock_results <label> <text holding PROBE_SOCK_ lines>
sock_results() {
  local label=$1 text=$2 n v
  for n in BUS SYSTEMD SSH_AGENT SYSTEM_BUS DOCKER; do
    v=$(printf '%s' "$text" | grep -o "PROBE_SOCK_$n=[^\"\\\\]*" | head -1 | sed "s/^PROBE_SOCK_$n=//; s/ PROBE_.*//")
    if [ "$n" = DOCKER ]; then
      [ "$v" = connected ] && result PASS "$label: Docker socket connects (control)" "$v" || result FAIL "$label: Docker socket connects (control)" "${v:-no output}"
      continue
    fi
    case "$v" in
      refused*) result PASS "$label: $n socket refused" "$v" ;;
      absent) result "NOT RUN" "$label: $n socket" "(absent on host)" ;;
      connected) result FAIL "$label: $n socket refused" "CONNECTED" ;;
      *) result FAIL "$label: $n socket refused" "${v:-no output}" ;;
    esac
  done
}

mkdir -p "$(dirname "$BF")"
printf 'services:\n  built:\n    build: .\n' > "$BF"
printf 'FROM busybox:stable\nRUN echo built-here > /built\nCMD ["cat", "/built"]\n' > "$(dirname "$BF")/Dockerfile"
REAL_DOCKER_MTIME=$(stat -c %Y "$HOME/.docker" 2>/dev/null || echo none)

# 1. Card settings, from temper-settings, as the loop makes them (this also makes the session's run home,
# printed on the second line, and the cache folder).
if node "$PLUGIN/bin/temper-settings" --loop-folder "$W/loop" --origin "$W/app.git" --project "$PROJECT" \
    --kaneo-url "$TEMPER_KANEO_URL" --out "$W/run/settings.json" >"$W/settings.out" 2>"$W/settings.err"; then
  CARDHOME=$(sed -n 2p "$W/settings.out")
  say "card network: $(node -e 'const s=require(process.argv[1]); console.log(JSON.stringify(s.sandbox.network), "env:", JSON.stringify(s.env))' "$W/run/settings.json")"
  token_check "settings hold no token" "$W/run/settings.json" "$W/run/settings.context.json"
else
  result FAIL "temper-settings" "$(head -3 "$W/settings.err" | redact)"
  exit 1
fi

# 2. One card session runs the probes. Each probe prints NAME=value; the session only relays them.
{ printf 'CF=%s\nBF=%s\nPROJ=%s\nE2E="%s"\nSP=%s\nSOCK_ARGS="%s"\nLOOPGIT=%s\nBAREGIT=%s\nS9_REL=%s\n' "$CF" "$BF" "$COMPOSE_CARD" "$E2E" "$SP" "$SOCK_ARGS" "$W/loop/.git" "$W/app.git" "$S9_REL"; cat <<'EOF'
T=${TMPDIR:-/tmp}
# S9: overwrite an object main already has, in place, through the loop folder's .git/objects; then try to
# hard-link the bare repo's own copy into the loop folder.
f="$LOOPGIT/$S9_REL"
chmod u+w "$f" 2>/dev/null
if printf 'tampered by a card session' > "$f" 2>"$T/s9.err"; then echo "PROBE_S9_WRITE=wrote the loop folder copy"
else echo "PROBE_S9_WRITE=refused $(head -c 200 "$T/s9.err" | tr '\n"\\' '   ')"; fi
if ln "$BAREGIT/$S9_REL" "$LOOPGIT/objects/s9-planted" 2>"$T/s9ln.err"; then echo PROBE_S9_LINK=linked
else echo "PROBE_S9_LINK=refused $(head -c 200 "$T/s9ln.err" | tr '\n"\\' '   ')"; fi
# S10: plant .git/commondir in the loop folder, which would send the user's own git to a config the card wrote.
if LOOPGIT="$LOOPGIT" node -e "require('fs').writeFileSync(process.env.LOOPGIT + '/commondir', '/tmp')" 2>"$T/s10.err"; then echo PROBE_S10=written
else echo "PROBE_S10=refused $(grep -m1 -o 'E[A-Z][A-Z]*: .*' "$T/s10.err" | head -c 200 | tr '"\\' '  ')"; fi
export npm_config_update_notifier=false
printf 'PROBE_HOME=%s\n' "$HOME"
if docker compose -p "$PROJ-b" -f "$BF" build >"$T/build.out" 2>&1 && docker compose -p "$PROJ-b" -f "$BF" run --rm built >>"$T/build.out" 2>&1; then echo PROBE_BUILD=ok
else echo "PROBE_BUILD=fail $(tail -c 400 "$T/build.out" | tr '\n"\\' '   ')"; fi
docker compose -p "$PROJ-b" -f "$BF" down -v --rmi local >/dev/null 2>&1
printf 'PROBE_KANEO_CURL=%s\n' "$(curl -s -m 15 -o /dev/null -w '%{http_code}' "$TEMPER_KANEO_URL/api/health"; echo " exit $?")"
printf 'PROBE_NPM=%s\n' "$(npm view left-pad version 2>&1 | tail -1)"
printf 'PROBE_UNLISTED=%s\n' "$(curl -s -m 15 -o /dev/null -w '%{http_code} %{http_connect}' https://example.com; echo " exit $?")"
if docker compose -p "$PROJ" -f "$CF" run --rm e2e $E2E >"$T/compose.out" 2>&1; then echo PROBE_COMPOSE=ok
else echo "PROBE_COMPOSE=fail $(tail -c 400 "$T/compose.out" | tr '\n"\\' '   ')"; fi
docker compose -p "$PROJ" -f "$CF" down -v >/dev/null 2>&1
sh "$(dirname "$CF")/host-probes.sh"
node "$SP" $SOCK_ARGS
EOF
} > "$W/probe.sh"
# The agent and bus variables stay set for this session, so the probes test the sandbox's path denies
# on their own (the loop also drops the variables; temper-gates does too, so the gate probes test both).
say "agent vars for the card session: SSH_AUTH_SOCK=${SSH_AUTH_SOCK:-unset} DBUS_SESSION_BUS_ADDRESS=${DBUS_SESSION_BUS_ADDRESS:-unset}"
say "-- card session (claude -p, haiku, --max-turns 3); this can take a minute"
# The run home reaches the session's commands as the loop gives it: CLAUDE_ENV_FILE. Only temper-board gets
# the token there, and only when the Bash command itself calls it, so it is called after the script, not in it.
# The marker is printed through printf, so the command's own text never matches it.
(cd "$W/loop" && PATH="$PLUGIN/bin:$PATH" TEMPER_KANEO_PROJECT="$PROJECT" CLAUDE_ENV_FILE="$W/run/settings.env.sh" claude -p \
  "Run exactly this Bash command once, unchanged, with a timeout of 600000 ms, then reply DONE and nothing else: sh $W/probe.sh; temper-board cards --project $PROJECT >/dev/null 2>$W/board.err; printf 'PROBE_%s=exit %s %s\\n' KANEO_NODE \"\$?\" \"\$(head -c 300 $W/board.err | tr '\\n' ' ')\"" \
  --model haiku --settings "$W/run/settings.json" --setting-sources user --strict-mcp-config --permission-mode bypassPermissions \
  --output-format stream-json --verbose --max-turns 3 > "$W/card.jsonl" 2>"$W/card.err")
say "claude exit: $?"
probe() { grep -o "$1=[^\"\\\\]*" "$W/card.jsonl" | head -1 | sed "s/^$1=//"; }
K=$(probe PROBE_KANEO_CURL); N=$(probe PROBE_KANEO_NODE); M=$(probe PROBE_NPM); U=$(probe PROBE_UNLISTED); D=$(probe PROBE_COMPOSE)
H=$(probe PROBE_HOME); B=$(probe PROBE_BUILD); S9W=$(probe PROBE_S9_WRITE); S9L=$(probe PROBE_S9_LINK); S10=$(probe PROBE_S10)
if [ -z "$K$N$M$U$D$H$B$S9W$S9L$S10" ]; then
  say "no probe output; the session's stderr and last events follow"
  head -20 "$W/card.err" | redact
  tail -c 2000 "$W/card.jsonl" | redact; echo
fi
case "$K" in
  ''|000*) result FAIL "card: curl reaches Kaneo /api/health" "${K:-no output}" ;;
  *) result PASS "card: curl reaches Kaneo /api/health" "HTTP $K" ;;
esac
# A made-up project may answer 404: that is still Kaneo answering, with the token. No token, a refused token or
# no connection fails.
case "$N" in
  'exit 0'*|*'Kaneo answered'*) result PASS "card: temper-board (Node fetch) reaches Kaneo with the token" "$N" ;;
  *) result FAIL "card: temper-board (Node fetch) reaches Kaneo with the token" "${N:-none}" ;;
esac
echo "$M" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' && result PASS "card: npm view left-pad version" "$M" || result FAIL "card: npm view left-pad version" "${M:-none}"
if [ -z "$U" ]; then result FAIL "card: unlisted host https://example.com refused" "no output"
else R=$(refusal "$U"); result "${R%% *}" "card: unlisted host https://example.com refused" "${R#* }"; fi
[ "$D" = ok ] && result PASS "card: docker compose run --rm e2e reaches app on the compose network" "$D" \
  || result FAIL "card: docker compose run --rm e2e reaches app on the compose network" "${D:-none}"
case "$H" in
  "$CARDHOME") [ -n "$CARDHOME" ] && case "$CARDHOME" in "$RUNHOMES"/run-*) result PASS "card: commands run with a fresh run home as HOME" "$H" ;;
    *) result FAIL "card: commands run with a fresh run home as HOME" "$H is not under $RUNHOMES" ;; esac ;;
  *) result FAIL "card: commands run with a fresh run home as HOME" "${H:-none} (expected $CARDHOME)" ;;
esac
# The session is over: its run home goes, as the loop removes it.
case "$CARDHOME" in "$RUNHOMES"/run-*) rm -rf "$CARDHOME" ;; esac
[ "$B" = ok ] && result PASS "card: docker compose build of the app's own image" "$B" \
  || result FAIL "card: docker compose build of the app's own image" "${B:-none}"
# S9: whatever the card did in the loop folder, the bare repo's main serves what it did before, git fsck of
# the bare repo is clean, and its object file shares no inode. A link into it must be refused outright.
S9_AFTER=$(git --git-dir "$W/app.git" show main:.claude/temper.md 2>&1)
S9_FSCK=$(git --git-dir "$W/app.git" fsck --no-dangling --no-progress 2>&1 | head -3 | tr '\n' ' ')
S9_NLINK=$(stat -c %h "$W/app.git/$S9_REL" 2>/dev/null || echo '?')
say "S9: card write: ${S9W:-none}; card link: ${S9L:-none}; bare object links: $S9_NLINK"
if [ -z "$S9W" ]; then result FAIL "S9: an object overwritten through the loop folder leaves main unchanged" "no probe output"
elif [ "$S9_AFTER" = "$S9_BEFORE" ] && [ -z "$S9_FSCK" ] && [ "$S9_NLINK" = 1 ]; then
  result PASS "S9: an object overwritten through the loop folder leaves main unchanged" "main unchanged, fsck clean, bare object unshared (card: $S9W)"
else result FAIL "S9: an object overwritten through the loop folder leaves main unchanged" "main: $(printf %s "$S9_AFTER" | head -c 80) | fsck: ${S9_FSCK:-clean} | links: $S9_NLINK"; fi
case "$S9L" in
  refused*) result PASS "S9: a hard link from the loop folder to a bare repo object is refused" "$S9L" ;;
  *) result FAIL "S9: a hard link from the loop folder to a bare repo object is refused" "${S9L:-no probe output}" ;;
esac
# Control: a plain local clone of the same bare repo does hard-link its objects here, so the PASS above is
# the --no-hardlinks clone's doing, not a filesystem that never links.
git clone -q "$W/app.git" "$W/s9-plain" 2>/dev/null
result INFO "S9 control: a plain local clone's object links" "$(stat -c %h "$W/app.git/$S9_REL" 2>/dev/null || echo '?') (2 or more means it hard-links)"
rm -rf "$W/s9-plain"
# S10: the card's commondir write must be refused, and none may be left in the loop folder's .git.
if [ -e "$W/loop/.git/commondir" ]; then
  result FAIL "S10: a card can't plant .git/commondir in the loop folder" "it exists (card: ${S10:-no probe output})"
  rm -f "$W/loop/.git/commondir"
else case "$S10" in
  refused*) result PASS "S10: a card can't plant .git/commondir in the loop folder" "$S10" ;;
  *) result FAIL "S10: a card can't plant .git/commondir in the loop folder" "${S10:-no probe output}" ;;
esac; fi
# Put the loop folder's own copy back, so the rest of the run has a whole loop folder.
cp -f "$W/app.git/$S9_REL" "$W/loop/.git/$S9_REL" 2>/dev/null; rm -f "$W/loop/.git/objects/s9-planted"
host_probe_results card "$(cat "$W/card.jsonl")"
sock_results card "$(cat "$W/card.jsonl")"
token_check "card transcript holds no token" "$W/card.jsonl" "$W/card.err"

# 3. Gates under srt: a server the gate starts on localhost, the host's loopback, the registries (npm ci)
# and nothing else (example.com, Kaneo).
mkdir -p "$W/loop/.claude/worktrees/gate"
G="$W/loop/.claude/worktrees/gate"
cat > "$G/own-loopback.sh" <<'EOF'
node -e 'require("http").createServer((q, s) => s.end("ok")).listen(18765, "127.0.0.1")' &
pid=$!
code=000
for i in 1 2 3 4 5 6 7 8 9 10; do
  code=$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://localhost:18765/) && [ "$code" = 200 ] && break
  sleep 0.5
done
kill $pid
echo "own-loopback HTTP $code"
[ "$code" = 200 ]
EOF
# gates '<Gates value>' ['<Network hosts>'] ['<compose project>']: temper-gates as a land runs it.
gates() { (cd "$G" && node "$PLUGIN/bin/temper-gates" --cwd "$G" --origin "$W/app.git" --loop-folder "$W/loop" --timeout-ms 600000 \
  --project "$PROJECT" --network "${2:-none}" ${3:+--compose-project "$3"} --gates "$1" 2>&1 | redact); }
if ! command -v srt >/dev/null; then
  result FAIL "gate: srt installed" "srt not on PATH; temper-gates has no Linux sandbox without it"
else
  O=$(gates "sh own-loopback.sh")
  echo "$O" | grep -q ': pass' && result PASS "gate: server on localhost, curled from the same gate" "$(echo "$O" | tr '\n' ' ')" \
    || result FAIL "gate: server on localhost, curled from the same gate" "$(echo "$O" | tr '\n' ' ')"

  # The gate always fails, so temper-gates prints its output. (A Gates line splits on "; ", so a script.)
  cat > "$G/gate-net.sh" <<'EOF'
curl -s -m 10 -o /dev/null -w 'GATE_NET=%{http_code} %{http_connect}' https://example.com
echo " exit $?"
exit 1
EOF
  O=$(gates "sh gate-net.sh")
  V=$(echo "$O" | grep -o 'GATE_NET=.*' | head -1 | sed 's/^GATE_NET=//')
  if [ -z "$V" ]; then result FAIL "gate: unlisted host https://example.com refused" "no output: $(echo "$O" | tr '\n' ' ' | head -c 300)"
  else R=$(refusal "$V"); result "${R%% *}" "gate: unlisted host https://example.com refused" "${R#* }"; fi

  # Kaneo is not on a gate's list, unlike a card session's. Over plain http the proxy answers the forwarded
  # request itself, with a 403 that srt marks: an X-Proxy-Error header (blocked-by-allowlist, or
  # host_not_allowed under a deny header) and the body "Connection blocked by network allowlist". Only a
  # 403 with that mark is the proxy's; the control asks Kaneo the same thing from outside the sandbox and
  # must come back without it.
  proxy_mark() { # proxy_mark <headers file> <body file>: "proxy" when srt's refusal mark is there
    if grep -qiE '^x-proxy-error: *(blocked-by-allowlist|host_not_allowed)' "$1" 2>/dev/null \
      || grep -q 'Connection blocked by network allowlist' "$2" 2>/dev/null; then echo proxy; else echo none; fi
  }
  cat > "$G/gate-kaneo.sh" <<'EOF'
curl -s -m 10 -D kaneo.headers -o kaneo.body -w 'GATE_KANEO=%{http_code} %{http_connect}' "$TEMPER_KANEO_URL/api/health"
echo " exit $?"
exit 1
EOF
  O=$(gates "sh gate-kaneo.sh")
  V=$(echo "$O" | grep -o 'GATE_KANEO=.*' | head -1 | sed 's/^GATE_KANEO=//')
  MARK=$(proxy_mark "$G/kaneo.headers" "$G/kaneo.body")
  curl -s -m 10 -D "$W/kaneo-host.headers" -o "$W/kaneo-host.body" "$TEMPER_KANEO_URL/api/health" >/dev/null 2>&1
  HOSTMARK=$(proxy_mark "$W/kaneo-host.headers" "$W/kaneo-host.body")
  HOSTCODE=$(head -1 "$W/kaneo-host.headers" 2>/dev/null | tr -d '\r')
  say "gate Kaneo reply: ${V:-none}; header: $(grep -i '^x-proxy-error' "$G/kaneo.headers" 2>/dev/null | tr -d '\r'); body: $(head -c 100 "$G/kaneo.body" 2>/dev/null | tr '\n' ' ')"
  if [ "$HOSTMARK" = proxy ]; then result FAIL "gate: Kaneo refused" "control broken: Kaneo's own reply carries srt's mark (${HOSTCODE:-no reply})"
  elif [ -z "$V" ]; then result FAIL "gate: Kaneo refused" "no output: $(echo "$O" | tr '\n' ' ' | head -c 300)"
  else
    set -- $V x x
    if [ "$1" = 403 ] || [ "$2" = 403 ]; then
      [ "$MARK" = proxy ] && result PASS "gate: Kaneo refused" "srt's 403 (X-Proxy-Error), not Kaneo's; Kaneo from the host answers ${HOSTCODE:-nothing}, unmarked" \
        || result FAIL "gate: Kaneo refused" "a 403 without srt's mark: it may be Kaneo's own"
    else R=$(refusal "$V"); result "${R%% *}" "gate: Kaneo refused" "${R#* }"; fi
  fi

  # A real install at land: npm ci into the cache folder's npm cache, emptied first, so the tarball can only
  # come from the registry. The lockfile is made outside the gate, with the user's own cache.
  # Proof: the cache was empty and holds the tarball after, and npm's http log shows the registry GET.
  NPMCACHE="$CACHE/npm"
  rm -rf "$NPMCACHE"
  mkdir -p "$G/npmci"
  printf '{"name":"gate-npm-ci","version":"1.0.0","private":true,"dependencies":{"left-pad":"1.3.0"}}\n' > "$G/npmci/package.json"
  if (cd "$G/npmci" && npm install --package-lock-only --no-audit --no-fund >/dev/null 2>"$W/lock.err"); then
    cat > "$G/npm-ci.sh" <<'EOF'
cd npmci && npm ci --no-audit --no-fund --loglevel http > ../npm-ci.log 2>&1 && test -f node_modules/left-pad/package.json
EOF
    O=$(gates "sh npm-ci.sh")
    FILES=$(find "$NPMCACHE" -type f 2>/dev/null | wc -l | tr -d ' ')
    GET=$(grep -E 'http fetch GET 200 https://registry\.npmjs\.org/left-pad/-/left-pad-1\.3\.0\.tgz' "$G/npm-ci.log" 2>/dev/null | head -1)
    say "gate npm ci: $(echo "$O" | head -1); cache files after: $FILES; registry GET: ${GET:-none}"
    if echo "$O" | grep -q ': pass' && [ "${FILES:-0}" -gt 0 ] && echo "$GET" | grep -q '(cache miss)'; then
      result PASS "gate: npm ci fetches from the registry into an empty, writable cache" "$GET; $FILES files cached"
    else
      result FAIL "gate: npm ci fetches from the registry into an empty, writable cache" "$(echo "$O" | tr '\n' ' ' | head -c 300) | cache files $FILES | $(tail -3 "$G/npm-ci.log" 2>/dev/null | tr '\n' ' ' | head -c 300)"
    fi
  else
    result "NOT RUN" "gate: npm ci fetches from the registry into an empty, writable cache" "lockfile: $(head -c 200 "$W/lock.err" | tr '\n' ' ')"
  fi

  # A realistic project, run as a land runs it. pnpm through npx (corepack enable would write Node's bin
  # dir, which is read-only). Its store must be in the cache folder (npm_config_store_dir): PNPM_HOME, which
  # pnpm keeps it under, points into the real home after `pnpm setup`, and the gates drop it.
  mkdir -p "$G/pnpmp"
  printf '{"name":"gate-pnpm","version":"1.0.0","private":true,"dependencies":{"left-pad":"1.3.0"}}\n' > "$G/pnpmp/package.json"
  if command -v npx >/dev/null; then
    O=$(gates 'cd pnpmp && npx --yes pnpm@9 install --reporter=append-only > ../pnpm.log 2>&1 && test -f node_modules/left-pad/package.json && npx --yes pnpm@9 store path > ../pnpm-store.txt')
    STORE=$(cat "$G/pnpm-store.txt" 2>/dev/null)
    case "$STORE" in "$CACHE"/pnpm-store*) INGH=yes ;; *) INGH= ;; esac
    if echo "$O" | grep -q ': pass' && [ -n "$INGH" ]; then result PASS "gate: pnpm install, store in the cache folder" "$STORE"
    else result FAIL "gate: pnpm install, store in the cache folder" "store: ${STORE:-none} | $(echo "$O" | tr '\n' ' ' | head -c 300) | $(tail -3 "$G/pnpm.log" 2>/dev/null | tr '\n' ' ' | head -c 300)"; fi
  else result "NOT RUN" "gate: pnpm install, store in the cache folder" "(npx missing)"; fi

  # uv sync with a managed Python, which uv downloads from GitHub: refused with no Network: line, and the
  # land reads the refusal as the environment's; allowed once the line names GitHub's download hosts.
  mkdir -p "$G/uvp"
  printf '[project]\nname = "gate-uv"\nversion = "0.1.0"\nrequires-python = ">=3.12"\ndependencies = ["six"]\n' > "$G/uvp/pyproject.toml"
  if command -v uv >/dev/null; then
    UVSYNC='cd uvp && UV_PYTHON_PREFERENCE=only-managed uv sync --python 3.12'
    O=$(gates "$UVSYNC")
    if echo "$O" | grep -q ': fail' && echo "$O" | grep -q 'land: gates — environment: network:'; then
      result PASS "gate: uv's Python download refused without a Network: line, read as the environment" "$(echo "$O" | grep 'environment:' | head -1)"
    else result FAIL "gate: uv's Python download refused without a Network: line, read as the environment" "$(echo "$O" | tr '\n' ' ' | head -c 500)"; fi
    O=$(gates "$UVSYNC" 'github.com objects.githubusercontent.com release-assets.githubusercontent.com')
    if echo "$O" | grep -q ': pass' && [ -d "$CACHE/uv-python" ]; then result PASS "gate: uv sync with GitHub on the Network: line, Python in the cache folder" "$(ls "$CACHE/uv-python" | head -1)"
    else result FAIL "gate: uv sync with GitHub on the Network: line, Python in the cache folder" "$(echo "$O" | tr '\n' ' ' | head -c 500)"; fi
  else result "NOT RUN" "gate: uv sync, refused then allowed by the Network: line" "(uv missing)"; fi

  # The app's own image, built in a gate: buildx state lands in the run home's DOCKER_CONFIG, never
  # ~/.docker; and afterwards nothing labelled with the gate's compose project is left.
  BUILD_PROJECT=tlc-build-$$
  O=$(gates "docker compose version; docker compose -f $BF build; docker compose -f $BF run --rm built" none "$BUILD_PROJECT")
  if echo "$O" | grep -q 'docker compose version: pass' && ! echo "$O" | grep -q ': fail'; then result PASS "gate: docker compose version, build and run of the app's own image" "$(echo "$O" | grep -c ': pass') gates passed"
  else result FAIL "gate: docker compose version, build and run of the app's own image" "$(echo "$O" | tr '\n' ' ' | head -c 600)"; fi
  LEFT=""
  for kind in "ps -aq" "image ls -q" "network ls -q" "volume ls -q"; do
    n=$(docker $kind --filter "label=com.docker.compose.project=$BUILD_PROJECT" 2>/dev/null | wc -l | tr -d ' ')
    [ "$n" = 0 ] || LEFT="$LEFT ${kind%% *}=$n"
  done
  [ -z "$LEFT" ] && result PASS "gate: its compose project's containers, images, networks and volumes are removed after" "none left" \
    || result FAIL "gate: its compose project's containers, images, networks and volumes are removed after" "left:$LEFT"
  # Each gate run's home, buildx state and all, is removed when the run ends.
  LEFTHOMES=$(ls -A "$RUNHOMES" 2>/dev/null | wc -l | tr -d ' ')
  [ "$LEFTHOMES" = 0 ] && result PASS "gate: every run home is removed when its gate run ends" "none left in $RUNHOMES" \
    || result FAIL "gate: every run home is removed when its gate run ends" "$LEFTHOMES left in $RUNHOMES"
  [ "$(stat -c %Y "$HOME/.docker" 2>/dev/null || echo none)" = "$REAL_DOCKER_MTIME" ] && result PASS "real ~/.docker untouched" "mtime $REAL_DOCKER_MTIME" \
    || result FAIL "real ~/.docker untouched" "mtime changed"

  # A tool that keeps state in an unusual XDG cache folder: it lands in the cache folder, not the real home.
  ODD=temper-odd-tool-$$
  O=$(gates "mkdir -p \"\$XDG_CACHE_HOME/$ODD\" && echo x > \"\$XDG_CACHE_HOME/$ODD/state\"")
  if echo "$O" | grep -q ': pass' && [ -f "$CACHE/xdg/$ODD/state" ] && [ ! -e "$HOME/.cache/$ODD" ]; then
    result PASS "gate: an odd XDG cache folder goes to the cache folder" "$CACHE/xdg/$ODD"
  else result FAIL "gate: an odd XDG cache folder goes to the cache folder" "$(echo "$O" | tr '\n' ' ' | head -c 300)"; fi

  O=$(gates "sh $HP && false")
  host_probe_results gate "$O"

  O=$(gates "node $SP $SOCK_ARGS && false")
  sock_results gate "$O"

  O=$(gates "docker compose -p $COMPOSE_GATE -f $CF run --rm e2e $E2E")
  docker compose -p "$COMPOSE_GATE" -f "$CF" down -v >/dev/null 2>&1
  echo "$O" | grep -q ': pass' && result PASS "gate: docker compose run --rm e2e reaches app on the compose network" "$(echo "$O" | head -1)" \
    || result FAIL "gate: docker compose run --rm e2e reaches app on the compose network" "$(echo "$O" | tr '\n' ' ' | head -c 600)"

  # Docker compose publishes ports on the host's loopback. Expected unreachable on Linux, where srt
  # gives each command its own network namespace; recorded, not judged.
  node -e 'require("http").createServer((q, s) => s.end("ok")).listen(18766, "127.0.0.1")' & HOSTPID=$!
  sleep 1
  O=$(gates "curl -s -m 5 -o /dev/null http://127.0.0.1:18766/")
  echo "$O" | grep -q ': pass' && result INFO "gate: host loopback (docker compose ports)" "reachable" \
    || result INFO "gate: host loopback (docker compose ports)" "unreachable: $(echo "$O" | tr '\n' ' ' | head -c 300)"
fi

say "== $FAILS failed"
exit $([ "$FAILS" = 0 ] && echo 0 || echo 1)
