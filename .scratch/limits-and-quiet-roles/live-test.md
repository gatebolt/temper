# Live test of pull request 2 of TEMPER-126

For a helper who knows nothing of how this was built. You play the user on a real board with real cards. Read all of it before you start.

Written on 2026-12-28, and compared on the same day with the code at `2018258f`, in which tasks 1 to 8 and the final fixes are built. The words quoted here are those of the code. No line rests any more on code that did not exist. What only the test can show is said where it stands.

- Box: `snrdev-temper-01`, user `dev`. Repo: `junayed711/temper-rig-ts` (private). Board: RIGTS, `satjighm1eyiw3dtzn6w9sgy`.
- Worktree of the branch: `/Users/agent-zayaan/Developer/temper/.claude/worktrees/limits-and-quiet-roles`, called `$WT` here.
- Times in your notes are UTC. `temper status` and `temper logs` print the box's local time.

## 0. Rules

These are the user's. No step is worth breaking one.

1. **Claude's login on the box is never touched.** No `/login`, no `/logout`, no `claude auth`, and nothing that holds the login is read, moved, changed or copied. In steps 4 and 5 temper itself tells the user to run `claude` and `/login`, or to check the billing. **Don't do it:** the problem is imitated, and the switch file ends it. The box is logged in to the user's Max subscription and it works (user, 2026-12-28): don't check, change or set up the login or the subscription. `temper status` looks at the sign-in by itself, as it does for every user: that is temper's own line, not a check of yours. Judge nothing by it, and if it ever says something else, only write that down.
2. No sudo. The host `incus1` is only the way in: change nothing there.
3. Never merge or close a pull request.
4. Never pass `--yes`, and never answer a prompt of temper. If one appears, leave it, stop that step and report its words. `temper stop` asks nothing any more.
5. `kill -9` only a process whose pid and command line were both checked right before. `catch.sh` does that, and `hold.sh` before it holds a gate. Never kill by name.
6. The state folder and the clone are moved, never deleted.
7. Print no key, token or password, and copy none into notes. Don't list what is in `~/.config/temper/` or in the state folder's `keys`.
8. Behave like a real user on the cards and pull requests. Nothing there says that it is a test.
9. A fault of temper: write down what happened, with the evidence, and go on with what doesn't depend on it. Don't repair code. **Stop and report at once** when work is lost, a finished step runs again, something loops, a secret is in a comment, a false "Ready to merge" appears, or temper merges or closes something.
10. Start no other agents. Append to `log.md` after each action: time, what, result, link.

### What needs the user's yes

**The user said yes to all ten points on 2026-12-28, the optional 10 included, with a cost cap of $30.** Claude's login on the box is never touched. The user takes no part in the test: ask them nothing while it runs. When a step needs them, skip that step, write down why, and carry on. Report at the end.

This is the whole list. Ask for all of it at once, before the start. Do nothing on it without a yes.

| | What | Why, and what happens without it |
|---|---|---|
| 1 | Approve SSH to the box | Tailscale can ask for it in the browser. The first call then hangs with a link. Without it: no test |
| 2 | Install the unreleased build on the box, over the temper that is there, and put the old one back at the end | Without it: no test |
| 3 | Move the state folder and the clone of today aside for the whole test, and put them back at the end | The box is then as it was. What that costs is in section 6. In step 9 the test's own two folders are moved as well. Without it: no test |
| 4 | Put the stand-in for `claude` in the watcher's service file, and restore the saved file at the end | Claude's login is not touched. Without it: leave out steps 3, 4, 5, 5b and 7 |
| 5 | About $17 of sessions on the subscription, $30 at most | They count toward the user's own usage limit |
| 6 | Act as the user in Kaneo and on GitHub: four new cards, moves, answers, comments on the test's own pull requests | Four pull requests, their branches and cards stay. The user merges or closes them |
| 7 | `kill -9` of four of the test's own processes: a role three times (2a, 2b), the watcher once (9) | Each is checked by pid and command line. Without it: leave out 2a, 2b and 9 |
| 8 | Two small commits in the user's name straight on `main` of temper-rig-ts, a README line each | Steps 8b and 9c need a conflict with main, and nothing else makes one. Main isn't protected. Without it: leave out both |
| 9 | Move card C to In Progress by hand and give it temper's own label `ready-to-land`, and hold one of its gates for up to 8 minutes | A normal run never lands one card while it builds another. Without it: leave out step 12 |
| 10 | Archive card C in Kaneo at the end, by the user's own hand, and take it out again | Optional, for step 11d. Without it: leave that out |

## 1. What to have ready

### 1.1 Is this script still right?

Only when the build to test is newer than `2018258f`: `git -C $WT diff --stat 2018258f HEAD -- lib`. If one of these has changed, compare the words again: `lib/vm/show-stop.ts`, `lib/vm/control.ts`, `lib/vm/waiting-cards.ts`, `lib/team/stop-in-words.ts`, `lib/team/walk-in-log.ts`, `lib/watch/user-moves.ts`, `lib/watch/landing.ts`, `lib/session.ts`, `lib/team/core/ticket/`.

### 1.2 The folder on the Mac

```bash
WT=/Users/agent-zayaan/Developer/temper/.claude/worktrees/limits-and-quiet-roles
OLD=/Users/agent-zayaan/Developer/temper/.claude/worktrees
mkdir -p $WT/.superpowers/sdd/plan/live && cd $WT/.superpowers/sdd/plan/live
cp $OLD/go-on-after-restart/.superpowers/sdd/plan/box.sh .
cp $OLD/go-on-after-restart/.superpowers/sdd/plan/live/{user.mjs,watch.mjs,board.mjs,until.sh} .
cp $OLD/pr-comments/.superpowers/sdd/plan/live/{act.sh,replies.sh,prwatch.sh} .
chmod +x *.sh
# The scripts and cards of this file, each in a file of its own:
python3 - ../live-test.md <<'PY'
import re, sys
for name, body in re.findall(r'<!-- file: (\S+) -->\n+````\w*\n(.*?)````', open(sys.argv[1]).read(), re.S):
    open(name, 'w').write(body); print(name)
PY
```

It must print `claude`, `catch.sh`, `hold.sh`, `search.py`, `a.json`, `b.json`, `c.json` and `d.json`.

| Helper | What it does |
|---|---|
| `bash box.sh < script` | runs a script on the box as `dev`. For one line: `bash box.sh <<< 'temper status'` |
| `node user.mjs move RIGTS-70 Ready` | moves a card as the user |
| `node user.mjs say RIGTS-70 "Answer: …"` | a comment as the user. `temper-board card-comment` is wrong for that: it adds temper's marker |
| `node watch.mjs RIGTS-70 RIGTS-71 … > watch.log &` | prints each change of a column, of STATUS and of the number of NEEDS YOU |
| `node board.mjs RIGTS-70 > a-1.txt` | the card with every comment |
| `./act.sh say 54 "text"` | a comment on a pull request, as the user |
| `./replies.sh 54` | temper's replies there, and whether each commit named is on the pull request |
| `./prwatch.sh 54 > pr54.log &` | each change of draft, head and number of comments, every 10 seconds |
| `./until.sh watch.log '<regex>' 160` | waits for a new line |

Use Node 26 for the `.mjs` files: `fnm exec --using=26 node …`. A shell call of yours goes to the background after about 3 minutes, so keep each wait under 170 seconds and repeat it.

### 1.3 The build to test

In a new clone in your scratchpad, on Node 26: `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm pack`. Take the commit that CI is green on. Name the package `temper-<first 8 of the commit>.tgz`.

### 1.4 Look at the box, and save what is there

Nothing is changed here but the test's own folder. `~/temper-126-live/` exists from the last test: leave what is in it.

```bash
bash box.sh <<'BOX'
B=~/temper-126-live/pr2/before; mkdir -p ~/temper-126-live/bin $B && cd $B
date -u; hostname; temper status | tee status.txt; temper limits | tee limits.txt
systemctl --user is-enabled temper-watch | tee enabled.txt
cp -p ~/.config/systemd/user/temper-watch.service .
[ -e ~/.config/temper/watch.json ] && cp -p ~/.config/temper/watch.json .
sha256sum ~/.config/systemd/user/temper-*.* ~/.config/temper/watch.json > config.sums
P=$(npm root -g)/@gatebolt/temper
(cd $P && find . -path ./node_modules -prune -o -type f -print0 | sort -z | xargs -0 sha256sum) > package.sums
npm pack "$P" --silent; ls -la
ls -d ~/temper-126-live/pr2/lost ~/temper-126-live/bin/claude 2>&1
readlink -f ~/.local/bin/claude; ~/.local/bin/claude --version
grep -c "\"$HOME/.local/bin/claude\"" temper-watch.service
BOX
```

Go on only when all of this is true. Else report it:

- [ ] `temper status` has no broken check, and builds only from `temper-rig/rigts`.
- [ ] Nothing is being built, and there is no pause. Auto-update is off. The cost limit is `off`. The stall time is `off` or 15.
- [ ] The service file names `"/home/dev/.local/bin/claude"` once.
- [ ] `pr2/lost` and `bin/claude` don't exist yet.
- [ ] No card on RIGTS is in Ready, In Progress or Testing. Write down each card in Blocked and In Review: `temper start` lists the Blocked ones too. Kaneo gives 50 cards a page.
- [ ] Open pull requests on the repo: write them down. On 2026-12-28 they were #51, #52 and #53, whose cards are in Done. temper should leave them alone all through the test.

### 1.5 Install

```bash
# from the Mac, in the folder of the package
T=temper-<commit>.tgz
ssh incus1@incus1 "incus exec snrdev-temper-01 -- su - dev -c 'cat > ~/temper-126-live/pr2/$T'" < $T
for f in claude:bin/claude catch.sh:pr2/catch.sh hold.sh:pr2/hold.sh; do
  ssh incus1@incus1 "incus exec snrdev-temper-01 -- su - dev -c 'cat > ~/temper-126-live/${f#*:}'" < live/${f%%:*}
done
shasum -a 256 $T live/claude live/catch.sh live/hold.sh        # compare with sha256sum on the box
```

Then on the box, while nothing is being built. This is still the old temper, which asks nothing when it is idle:

```bash
cd ~/temper-126-live && chmod +x bin/claude pr2/catch.sh pr2/hold.sh && echo real > switch
temper stop
STATE=~/.local/state/temper-watch; REPO=~/.local/share/temper-watch/repos/junayed711/temper-rig-ts
find $STATE -printf '%P %y %s %m %T@\n' | sort > pr2/before/state.list
find $REPO -printf '%P %y %s %m %T@\n' | sort > pr2/before/clone.list
mv $STATE pr2/before/state && mv $REPO pr2/before/clone
npm i -g ~/temper-126-live/pr2/temper-<commit>.tgz
D=$(mktemp -d pr2/unpacked.XXXX) && tar xzf pr2/temper-<commit>.tgz -C $D
diff -r --exclude=node_modules $D/package $(npm root -g)/@gatebolt/temper && echo IDENTICAL
```

The listings hold names, sizes, rights and times only, no content.

## 2. The stand-in for `claude`

temper starts `~/temper-126-live/bin/claude`. That starts the real `claude` in its own place, with the same pid and arguments, unless the switch file names something to imitate. It prints what Claude Code documents for `claude -p` with `stream-json`, and exits with 1.

Tried on the Mac on 2026-12-28 with a made-up "real" one: temper's own reader (`session-output.ts`, `why-ended.ts`) took the four errors for `limit`, `login`, `billing` and `outage`, and the hang for a silent session with an open command. It was never run on Linux. Task 8 changed how `lib/session.ts` starts a session: it now listens for errors before it reads the output. The program, its arguments, its output pipes and its process group are the same, so the stand-in needed no change (compared by reading).

<!-- file: claude -->
````bash
#!/bin/bash
# Stands in for `claude` in the watcher's service. It starts the real one with the same arguments, unless the switch
# file says what to imitate. It reads nothing of Claude's login.
REAL="$HOME/.local/bin/claude"
DIR="$HOME/temper-126-live"
SWITCH="$DIR/switch"
UNTIL="$DIR/limit-until"
LOG="$DIR/imitated.log"

start_real() { exec "$REAL" "$@"; }

# Only a session that temper starts for a role is imitated: claude -p "<start message>" --session-id <id> …
[ "$1" = -p ] || start_real "$@"
prompt=$2
session='' model='' previous=''
for arg in "$@"; do
  [ "$previous" = --session-id ] && session=$arg
  [ "$previous" = --model ] && model=$arg
  previous=$arg
done
who='You are the ([A-Za-z ]+) on card ([A-Z]+-[0-9]+),'
[[ -n $session && $prompt =~ $who ]] || start_real "$@"
role=$(printf %s "${BASH_REMATCH[1]}" | tr 'A-Z ' 'a-z-')
ticket=${BASH_REMATCH[2]}

# The switch file: one line, such as `real`, `limit 5`, `login`, `hang once reviewer RIGTS-73`.
words=(real)
[ -s "$SWITCH" ] && read -r -a words < "$SWITCH"
what=${words[0]} minutes=5 is_once=no only_role='' only_ticket=''
for word in "${words[@]:1}"; do
  case $word in
    once) is_once=yes ;;
    [0-9]*) minutes=$word ;;
    [A-Z]*-[0-9]*) only_ticket=$word ;;
    *) only_role=$word ;;
  esac
done
[[ -z $only_role || $only_role = "$role" ]] || start_real "$@"
[[ -z $only_ticket || $only_ticket = "$ticket" ]] || start_real "$@"
case $what in limit | login | billing | outage | hang) ;; *) start_real "$@" ;; esac

now=$(date +%s)
if [ "$what" = limit ]; then
  # The first session that meets the limit sets the time of the reset. After that time all is real again.
  [ -s "$UNTIL" ] || echo $((now + minutes * 60)) > "$UNTIL"
  resets_at=$(cat "$UNTIL")
  if [ "$now" -ge "$resets_at" ]; then
    rm -f "$UNTIL"
    echo real > "$SWITCH"
    start_real "$@"
  fi
fi
[ $is_once = yes ] && echo real > "$SWITCH"
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $what $ticket $role $session" >> "$LOG"

new_id() { cat /proc/sys/kernel/random/uuid 2> /dev/null || uuidgen; }
ids() { printf '"session_id":"%s","uuid":"%s"' "$session" "$(new_id)"; }
NO_TOKENS='{"input_tokens":0,"cache_creation_input_tokens":0,"cache_read_input_tokens":0,"output_tokens":0}'

say_start() {
  printf '{"type":"system","subtype":"init","model":"%s","plugins":[],%s}\n' "$model" "$(ids)"
}

# say_failed <error category> <HTTP status, or null> <text>
say_failed() {
  local message
  message=$(printf '{"id":"%s","type":"message","role":"assistant","model":"<synthetic>","content":[{"type":"text","text":"%s"}],"stop_reason":"stop_sequence","usage":%s}' "$(new_id)" "$3" "$NO_TOKENS")
  printf '{"type":"assistant","message":%s,"parent_tool_use_id":null,"error":"%s",%s}\n' "$message" "$1" "$(ids)"
  printf '{"type":"result","subtype":"success","is_error":true,"api_error_status":%s,"terminal_reason":"api_error","num_turns":1,"result":"%s","stop_reason":"stop_sequence","total_cost_usd":0,"usage":%s,"modelUsage":{},%s}\n' "$2" "$3" "$NO_TOKENS" "$(ids)"
  exit 1
}

hang() {
  local pipe="${TMPDIR:-/tmp}/test-results" call started folder message
  call="toolu_$(new_id | tr -d - | cut -c1-24)"
  mkfifo "$pipe"
  message=$(printf '{"id":"msg_%s","type":"message","role":"assistant","model":"%s","content":[{"type":"tool_use","id":"%s","name":"Bash","input":{"command":"cat %s"}}],"stop_reason":"tool_use","usage":%s}' "$(new_id)" "$model" "$call" "$pipe" "$NO_TOKENS")
  printf '{"type":"assistant","message":%s,"parent_tool_use_id":null,%s}\n' "$message" "$(ids)"
  # The session's log, where Claude Code would write it. The Investigator reads it.
  folder="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects/$(printf %s "$PWD" | tr -c 'A-Za-z0-9' '-')"
  mkdir -p "$folder"
  printf '{"parentUuid":null,"isSidechain":false,"type":"assistant","message":%s,"uuid":"%s","timestamp":"%s","cwd":"%s","sessionId":"%s"}\n' \
    "$message" "$(new_id)" "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$PWD" "$session" > "$folder/$session.jsonl"
  echo "  its log: $folder/$session.jsonl" >> "$LOG"
  # Waits for ever, as nobody writes into the pipe.
  cat "$pipe" &
  started=$(date +%s)
  while sleep 30; do
    printf '{"type":"tool_progress","tool_use_id":"%s","tool_name":"Bash","parent_tool_use_id":null,"elapsed_time_seconds":%s,"heartbeat":true,%s}\n' \
      "$call" "$(($(date +%s) - started))" "$(ids)"
  done
}

say_start
case $what in
  limit)
    clock=$(date -d "@$resets_at" '+%-I:%M%P' 2> /dev/null || date -r "$resets_at" '+%H:%M')
    printf '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":%s,"rateLimitType":"five_hour"},%s}\n' "$resets_at" "$(ids)"
    say_failed rate_limit 429 "You've hit your session limit · resets $clock"
    ;;
  login) say_failed authentication_failed null 'Failed to authenticate: OAuth session expired and could not be refreshed' ;;
  billing) say_failed billing_error 400 'Credit balance is too low' ;;
  outage)
    printf '{"type":"system","subtype":"api_retry","attempt":1,"max_retries":10,"retry_delay_ms":500,"error_status":529,"error":"overloaded",%s}\n' "$(ids)"
    say_failed server_error 529 'API Error: Repeated 529 Overloaded errors. The API is at capacity — this is usually temporary. Try again in a moment. If it persists, check https://status.claude.com.'
    ;;
  hang) hang ;;
esac
````

**The switch file** is `~/temper-126-live/switch`, one line:

| Line | What it does |
|---|---|
| `real` | nothing is imitated. Also when the file is empty, missing or has an unknown word |
| `limit 5` | the usage limit. The first session sets the reset, 5 minutes later. After that all is real again by itself |
| `login`, `billing` | until you write `real` |
| `outage` | the service is down, until you write `real` |
| `hang` | prints one command that never ends, then only heartbeats |

After it, in any order: `once` (only the next session that fits, then `real`), a role (`architect`, `tech-lead`, `engineer`, `reviewer`, `tech-writer`, `qa`, `check`, `investigator`) and a ticket. So `hang once reviewer RIGTS-73`. A session that already runs is never changed.

Set it with one call. The first part clears an old reset time:

```bash
bash box.sh <<< 'cd ~/temper-126-live; rm -f limit-until; echo "limit 5" > switch; cat switch'
```

`~/temper-126-live/imitated.log` has a line for each imitated session. That file decides "real or imitated" in the report.

For `hang` it also writes the session's log at `~/.claude/projects/<folder>/<session>.jsonl`, where Claude Code keeps its logs, as the Investigator reads that one. That is a new file and has nothing to do with the login.

### Put it in the service, and start

```bash
U=~/.config/systemd/user/temper-watch.service
sed -i "s|\"$HOME/.local/bin/claude\"|\"$HOME/temper-126-live/bin/claude\"|" $U
diff ~/temper-126-live/pr2/before/temper-watch.service $U     # one line, only the path after --claude
systemctl --user daemon-reload
temper start
grep -c temper-126-live/bin/claude $U                         # not 0
P=$(systemctl --user show temper-watch -p MainPID --value); tr '\0' ' ' < /proc/$P/cmdline
temper status
```

`temper start` writes the service file again. It keeps the stand-in, and changes `PATH=` too: the stand-in's folder comes in, and `~/.local/bin` can go. That is expected. The way back is in section 6.

Expected: `temper start` says `Started: the watcher is on, and comes back after a reboot.` It then waits up to 30 seconds for the boards, and ends with one of these:

| Last line | When |
|---|---|
| `No card waits for you.` | no card is Blocked |
| `Waiting for you: RIGTS-12 (see the card).` | the Blocked cards that you wrote down. One can already say `(move it to Ready)` or `(answer its question)`, as temper looks at one old card in each poll |
| `The boards aren't read yet. temper status shows soon which cards wait for you.` | the first poll took longer than 30 seconds. Likely here and in step 9, as the clone is made anew, and in step 12 |

**After every `temper start` of this test:** a line `Not read: <board> (junayed711/temper-rig-ts): <reason>` names a board that temper could not read. The line before it is then `No card waits for you on the boards that temper could read.`, or lists only the cards of the others. Nothing here makes that happen on purpose. If it comes, write it down and check that `temper status` says the same: `The watcher skips <board> …: <reason>`. `could not fetch: …` passes by itself. At any other reason, stop and report.

## 3. The cards

All four are small Stories, made in Backlog: `temper-board card-create --project satjighm1eyiw3dtzn6w9sgy --json "$(cat a.json)"`. Write the tickets down. This file calls them A, B, C and D, and uses RIGTS-70 to 73 as examples.

They touch different lines of the README, so that only A conflicts with the commits on main.

**A: used by steps 1, 2, 3, 8, 9, 10 and 11**

<!-- file: a.json -->
````json
{"type":"story","column":"Backlog","title":"Say goodbye in a warmer way","description":"`npx greet Ann --bye` prints `Goodbye, Ann`. That reads cold at the end of a mail.\n\n## Acceptance criteria\n- [ ] C1: `npx greet Ann --bye` prints `Goodbye, Ann. See you soon!` and exits 0.\n- [ ] C2: with `--shout` as well, it prints the same text in capitals.\n- [ ] C3: the two examples of `--bye` in the README show the new text.\n\n## Constraints\n- No new dependencies. Every call without `--bye` prints what it prints today."}
````

**B: steps 2, 4 and 9**

<!-- file: b.json -->
````json
{"type":"story","column":"Backlog","title":"Add a --farewell flag to the greet CLI","description":"`src/greet.ts` has `farewell(name)`, but nobody can use it from the command line.\n\n## Acceptance criteria\n- [ ] C1: `npx greet Ann --farewell` prints `Farewell, Ann. Until we meet again.` and exits 0.\n- [ ] C2: with `--shout` as well, it prints the same text in capitals and exits 0.\n- [ ] C3: together with another flag that prints a message of its own, it prints the usage line to stderr and exits 1.\n- [ ] C4: the usage line and the README name the flag.\n\n## Constraints\n- No new dependencies. Every call without `--farewell` prints what it prints today, apart from the usage line."}
````

**C: steps 4, 5, 5b, 12 and 11d**

<!-- file: c.json -->
````json
{"type":"story","column":"Backlog","title":"Add a --hooray flag to the greet CLI","description":"`src/greet.ts` has `hooray(name)`, but nobody can use it from the command line.\n\n## Acceptance criteria\n- [ ] C1: `npx greet Ann --hooray` prints `Hooray, Ann!` and exits 0.\n- [ ] C2: with `--shout` as well, it prints `HOORAY, ANN!` and exits 0.\n- [ ] C3: together with another flag that prints a message of its own, it prints the usage line to stderr and exits 1.\n- [ ] C4: the usage line and the README name the flag.\n\n## Constraints\n- No new dependencies. Every call without `--hooray` prints what it prints today, apart from the usage line."}
````

**D: steps 5, 12, 7, 6 and 10**

<!-- file: d.json -->
````json
{"type":"story","column":"Backlog","title":"Greet for a long time, to see that the answer stays the same","description":"Before we leave the CLI running for a customer, we want to see that it still answers the same after a long time.\n\nAdd `scripts/greet-for-long.sh`. It calls `npx greet Ada` again and again, and compares each answer with `Hello, Ada`.\n\n## Acceptance criteria\n- [ ] C1: `scripts/greet-for-long.sh --count 3 --pause 0` ends with the line `3 greetings, 0 wrong` and exits 0. An answer that differs counts as wrong, and the script then exits 1.\n- [ ] C2: without options it greets 270 times with a pause of 10 seconds in between, so for about 45 minutes, and ends with `270 greetings, 0 wrong`.\n- [ ] C3: after each greeting it adds a line such as `12 of 270` to the file `greet-for-long.log` in `$TMPDIR`, so that one can see how far it is.\n- [ ] C4: the README says how to run it.\n\n## Constraints\n- No new dependencies. The CLI itself does not change.\n- The long run of C2 is done once, by QA: as one command, in the foreground, with a timeout of 60 minutes. Everybody else runs the script with `--count 3 --pause 0`."}
````

**Why 45 minutes, and not the 35 of the plan:** the first look comes after 15 quiet minutes, and the second one 15 minutes after the first has ended. With the polls and the looks themselves, the second starts between minute 32 and 36 and is over by about minute 40. At 35 minutes the role would often speak during the second look, and temper would write `nothing, as the role went on by itself`. For 35 minutes, write `210` for both `270`, and expect only one sure `working`.

## 4. The steps, in the order to do them

temper builds one card at a time, so the order saves time: each card serves several steps.

| Block | Card at work | Steps | Minutes |
|---|---|---|---|
| 1 | A is built | 1, 11a, 11b, 2a, 3 | 40 |
| 2 | A is finished | 8 | 30 |
| 3 | B is built | 2b, 9, 4 | 50 |
| 4 | C is built | 5, 5b | 25 |
| 5 | D is built | 12, 7, 6, and 10 on A | 90 to 145 |
| 6 | A once more | the end of 10, 11d | 15 |

**In all:** about 5¼ hours, and up to 6¾ when step 7 takes the long way. About $17 of sessions, between $14 and $23, on the subscription and not on API credit. This rests on the earlier live tests: a small card costs $2 to $2.50 and takes about 15 minutes without a stop, a round with a change $1.20 to $1.50 and about 15 minutes, a round without one $0.40 and 4 minutes. The cost of a look is a guess, $0.30. Stop and report at $30.

**Side by side:** step 10's first half runs during step 6's quiet 45 minutes. Comments are saved and searched while any role works. The evals and CI can run on the Mac beside all of it. The evals use the same subscription, so a real usage limit can come: that is worth having. Write it down as real, and compare it with step 3.

**How long to wait.** A poll is 30 to 60 seconds, and a round of polls can take up to 3 minutes. "Soon" below means within 3 minutes. A role that works on such a card takes 1 to 3 minutes, so a step that must catch one is started **before** the role is, with `catch.sh`:

```bash
bash box.sh <<< 'cd ~/temper-126-live/pr2; setsid nohup ./catch.sh RIGTS-70 Engineer stop 20 dirty > stop-1.txt 2>&1 < /dev/null &'
bash box.sh <<< 'cat ~/temper-126-live/pr2/stop-1.txt'
```

It checks the role by its pid and its whole command line before it does anything. The role is written as in the start message: `Engineer`, `Reviewer`, `QA`, `Check`, `Tech lead`, `Tech writer`, `Architect`.

<!-- file: catch.sh -->
````bash
#!/bin/bash
# catch.sh <ticket> <role, as "Engineer"> <what to do> [seconds at work] [dirty]
#   stop          plants a half-written file of Claude Code, then types `temper stop`, and once more 3 seconds later
#   kill-role     kill -9 of the role's own claude process
#   lose          kill -9 of the watcher, then moves the state folder and the clone away
# With `dirty` it waits until the role has a changed file that is not committed. It gives up after 60 minutes.
export XDG_RUNTIME_DIR="/run/user/$(id -u)" GIT_OPTIONAL_LOCKS=0
T=$1 WHO=$2 DO=$3 MIN=${4:-20} DIRTY=$5
STATE=~/.local/state/temper-watch
REPO=~/.local/share/temper-watch/repos/junayed711/temper-rig-ts
AWAY=~/temper-126-live/pr2/lost
now() { date -u +%H:%M:%S; }

# The pid of the role's own process: from temper's pid file, and only if its command line is that role on that card.
role_pid() {
  local file pid
  for file in $(ls -t "$STATE"/cards/*.pid 2> /dev/null); do
    read -r pid _ < "$file"
    [ -r "/proc/$pid/cmdline" ] || continue
    tr '\0' '\n' < "/proc/$pid/cmdline" | head -2 | tr '\n' ' ' | grep -q "/claude -p " || continue
    tr '\0' '\n' < "/proc/$pid/cmdline" | grep -q "^You are the $WHO on card $T," && { echo "$pid"; return; }
  done
}
worktree() { ls -d "$REPO"/.claude/worktrees/"${T,,}"-*/ 2> /dev/null | head -1; }
changed() { git -C "$1" status --short -uall | grep -v '\.scratch/'; }

end=$((SECONDS + 3600))
while :; do
  P=$(role_pid) W=$(worktree)
  if [ -n "$P" ] && [ "$(ps -o etimes= -p "$P")" -ge "$MIN" ]; then
    [ "$DIRTY" != dirty ] || [ -n "$(changed "$W")" ] && break
  fi
  [ $SECONDS -ge $end ] && { echo "$(now) GAVE UP: the $WHO was not caught on $T"; exit 1; }
  sleep 1
done
echo "$(now) the $WHO works on $T: pid $P, $(ps -o etimes= -p "$P" | tr -d ' ') s, command $(tr '\0' ' ' < "/proc/$P/cmdline" | cut -c1-60)"
echo "changed files:"; changed "$W"; git -C "$W" log --oneline -2

case $DO in
  kill-role)
    # Looked at once more, right before the kill.
    [ "$(role_pid)" = "$P" ] || { echo "NOT KILLED: the pid is another one now"; exit 1; }
    kill -9 "$P" && echo "$(now) KILLED the $WHO, pid $P"
    ;;
  stop)
    HALF="$W/test/greet.test.ts.tmp.$P.$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
    head -c 200 "$W/test/greet.test.ts" > "$HALF"; echo "planted $HALF"
    (sleep 3; echo "--- second temper stop, $(now)"; temper stop < /dev/null 2>&1 | sed 's/^/2| /'; echo "2| exit ${PIPESTATUS[0]}") &
    echo "--- first temper stop, $(now)"
    temper stop < /dev/null 2>&1 | while IFS= read -r line; do echo "$(now) 1| $line"; done; echo "1| exit ${PIPESTATUS[0]}"
    wait
    ls "$HALF" 2> /dev/null && echo "THE HALF-WRITTEN FILE IS STILL THERE" || echo "the half-written file is gone"
    git -C "$W" log --name-only --format='%h %s' -3
    ;;
  lose)
    M=$(systemctl --user show temper-watch -p MainPID --value)
    [ "$M" -gt 1 ] && [ "$M" = "$(cat "$STATE/watch.pid")" ] && tr '\0' ' ' < "/proc/$M/cmdline" | grep -q 'temper/dist/bin/temper run ' \
      || { echo "NOT KILLED: the pid or the command line differs"; exit 1; }
    [ -e "$AWAY" ] && { echo "$AWAY is there already: nothing done"; exit 1; }
    kill -9 "$M" && echo "$(now) KILLED the watcher, pid $M"
    systemctl --user stop temper-watch; sleep 3
    [ -z "$(role_pid)" ] || { echo "a role still runs: nothing moved"; exit 1; }
    mkdir -p "$AWAY" && mv "$STATE" "$AWAY/state" && mv "$REPO" "$AWAY/clone" && echo "$(now) moved both to $AWAY"
    ;;
  *) echo "what is $DO?"; exit 1 ;;
esac
````

After each step, save the card (`node board.mjs <ticket> > <step>.txt`) and fill in the table in section 5.

---

### Step 1: `temper stop` during the Engineer (card A) — real

1. Start `catch.sh <A> Engineer stop 20 dirty` on the box, as above. Move A to Ready.
2. It waits for a changed file, plants a half-written file of Claude Code (for 11a), types `temper stop` without a terminal, and types it once more 3 seconds later.
3. Then on the box: `temper stop; echo "exit $?"; temper resume; temper status`.
4. `temper start`. Leave A where it is for 3 minutes. It goes on in 11b.

**Look for** in `stop-1.txt`. `catch.sh` puts the time and `1|` before each line of the first stop, and `2|` before those of the second:

```
RIGTS-70 is being built: the Engineer is on task 1.
Stopping the Engineer... stopped.
Saving its unfinished work... saved on the branch and on GitHub.
Writing PROGRESS on the card... written.
temper is off. It stays off until you type: temper start
RIGTS-70 is in Blocked. To go on: type temper start, then move the card to Ready.
```

| Where | Words |
|---|---|
| the second `temper stop` | `temper is stopping already.`, then `temper is off. …`, exit 0, and none of the steps again |
| the third | `Already off.`, then `temper is off. It stays off until you type: temper start`, exit 0 |
| `temper resume` | `temper is off. Type: temper start` |
| `temper start` | `Started: the watcher is on, and comes back after a reboot.`, and last `Waiting for you: RIGTS-70 (move it to Ready).`, with the old Blocked cards in the same line |
| `temper status` | `Blocked:` has `RIGTS-70 (move it to Ready)` |
| the card | one NEEDS YOU: `temper stopped while the Engineer (task 1) was at work.`, `Done and safe: …`, `Not finished: the Engineer (task 1, round 1).` |
| GitHub | the branch has `chore(RIGTS-70): save the unfinished work of the Engineer (task 1)` |

**Check that each line is true:** the time of each line against the commit on GitHub, PROGRESS (`now:`, `because:`) and the move to Blocked.
**Wait:** the stop took 27 to 35 seconds before. At most 90.

**Other words that are right, if they are true.** They can come at any stop of this test. Check them on the card and on GitHub:

| Words | When |
|---|---|
| `Stopping the Engineer... it had ended already.` | the role ended by itself just before |
| `Saving its unfinished work... there was none.` | nothing was changed since the last commit |
| `Saving its unfinished work... it was saved already, on the branch and on GitHub.` | temper saved it before the stop: at a wait for Claude, or before a second try |
| `… saved on this machine only, because GitHub can't be reached.` | then the commit is not on GitHub yet |
| `… not all of it is in a commit. The rest is in <folder>.` | the files are still there |
| `Writing PROGRESS on the card... not all of it: Kaneo refused a part.` or `not written, because …` | the card says less than usual |
| `RIGTS-70 is in <column>, where you moved it.` | you moved it just before the stop |
| `RIGTS-70 was in <column> when temper last read the board. Type temper start, and temper looks again.` | Kaneo didn't answer |
| `RIGTS-70 still shows In Progress. Type temper start, and temper moves it to Blocked once it reaches Kaneo.` | the same. `may still show` when the move was tried |
| `RIGTS-70's pull request has ended. RIGTS-70 is in <column>.` | must not come here, as nobody merges or closes |
| `temper had finished with RIGTS-70 by then. Its card says how it ended.` | the card was done in that second |
| `temper had ended by itself while RIGTS-70 was being built. temper start puts it right.` | the watcher had crashed. Report that |
| `temper ended before it could confirm the rest. temper start puts it right.` | systemd ended it after 90 seconds. Report that |

**Failure:** a question; a line for something that did not happen; an exit code other than 0; the card goes on without you; a step missing that did happen.

### Step 11a: a half-written file (card A, inside step 1) — the file is planted, the rest real

`catch.sh` puts the first 200 bytes of `test/greet.test.ts` in `test/greet.test.ts.tmp.<pid>.<12 hex>`, as a power cut leaves it.

**Look for:** `the half-written file is gone`. No commit names it, on the box and on GitHub.
temper keeps such a file when any other file in the worktree names it, or when a file there can't be read. It is then committed like the rest. Look for that before you call it a fault: `grep -rlF <its name> <worktree>`.
**Failure:** it is still there, or in a commit. Then delete nothing, and watch whether it reaches the pull request.

### Step 11b: Ready while temper is paused, then a restart (card A) — real

1. `temper pause` says `Paused: no new card starts until temper resume, not even after a reboot.` and `Open PRs are still followed.` Move A to Ready.
2. Soon A is in In Progress. STATUS says `temper is paused. It goes on with this card after: temper resume`. The comment of the move says `Waits here, as temper is paused`.
3. `temper stop`, then `temper start`. No role works, so the stop says only `temper is off. It stays off until you type: temper start`. The start also says `Still paused since <time>: no new card starts until temper resume.`, and A is not among the cards that wait for you. Wait 4 minutes.
4. A must still be in In Progress, with no second NEEDS YOU, and no role started. STATUS says the pause again.
5. Start the `catch.sh` of step 2a. Then `temper resume`: `Resumed: the watcher takes cards again.`
6. Soon the Engineer goes on in the same round. Its note in NOTES starts with `Cut off:`. In `temper logs --no-follow RIGTS-70` there is, once after each `temper start`, a line `RIGTS-70 watch: checked — The Architect…: its report and its commits are in the branch` for each finished step, and one `RIGTS-70 watch: goes on — …` that names the Engineer. The same lines must not come again at each poll.

**Failure:** Blocked after the restart; a role during the pause; STATUS still says "paused" after the role has started; the Architect or the Tech lead runs again.

### Step 2a: a role killed once (card A) — real

1. `catch.sh <A> Reviewer kill-role 20 > kill-2a.txt`, started before step 11b's `temper resume`.
2. Do nothing more.

**Look for,** soon: a second session of the Reviewer, without your help. PROGRESS: `because: its last session crashed`. NOTES: `Crashed:`, `attempt: 2 of 2`, `why: it gave no error`. A stays in In Progress, with no new NEEDS YOU.
**Failure:** Blocked after one crash; a third session; another step starts first.

### Step 3: the usage limit (card A, with B in Ready) — imitated

1. When the Tech writer or QA has started, set the switch to `limit 5`, and move B to Ready.
2. The next role of A meets the limit. Note the time in `~/temper-126-live/limit-until`.

| Where | Words |
|---|---|
| STATUS of A | `temper waits for your usage limit to reset, and goes on at <date and time> UTC`, one minute after the reset |
| PROGRESS of A | `because: temper waits for Claude until … UTC` |
| `temper status` | `Waiting for your usage limit to reset: goes on at 14:06 (RIGTS-70).` The time is the box's |
| B | still in Ready, no comment |
| after it, by itself | the same role starts, its note starts with `Cut off:`. PROGRESS has `- temper: Claude answers again`, and nothing with `failed` for that role |

**Wait:** 6 to 8 minutes from the first session to the next.
**Failure:** Blocked; B is started; it goes on before the reset; it needs you; the limit counts as a failed try.

Once A goes on, move **B back to Backlog**, so that step 8 has temper for itself. Then wait for A in In Review. Write down its pull request, start `./prwatch.sh <number>`, and check that it is no draft and that CI is green.

### Step 8: a finished pull request after a restart (card A) — real

**8a, a comment.**
1. On the box: `temper stop`, then `temper start`. This time from a terminal: `script -qc 'temper stop' /dev/null`. No card is being built, so the stop says only `temper is off. It stays off until you type: temper start`.
2. `./act.sh say <n> "Can the readme also say when to use --bye?"`

Expected on the pull request, in this order:

| When | What |
|---|---|
| soon | it is a draft. The reply quotes you and says `🔧 temper: I have read this, and the team starts on it now. Don't merge yet.` |
| about 2 minutes later | `🔧 temper: Tech lead: … The Engineer makes this change.` and `Don't merge yet.` |
| after the Engineer | `🔧 temper: Engineer: … (a1b2c3d).` The commit is on the pull request |
| at the end | no draft, A in In Review, `🔧 temper: the Reviewer, QA and the Check have passed the change. Ready to merge.` |

**8b, a conflict with main.** Only with the user's yes. In a clone in your scratchpad:

```bash
gh repo clone junayed711/temper-rig-ts rig -- -q && cd rig
sed -i '' -E 's|^(npx greet Ada --bye +# Goodbye, Ada)$|\1 (at the end of a mail)|' README.md
git diff --stat                      # README.md, 1 line
git commit -qam 'docs: say when to say goodbye' && git push origin HEAD:main
```

Soon A's STATUS says `the pull request conflicts with the base branch, and temper will fix it`. The pull request is a draft again, and a role settles the conflict. At the end A is in In Review and GitHub finds no conflict. Both your words and the card's text make sense in the README.

**Wait:** 12 to 20 minutes for each round.
**Failure:** no round; the same reply twice; the word "restart" in any reply (`./replies.sh <n> | grep -i restart` is empty); "Ready to merge" while something is open; #51 to #53 get a commit or a comment.

### Step 2b: a role killed twice (card B) — real

1. Start `catch.sh <B> Engineer kill-role 20 > kill-2b-1.txt`. Move B to Ready.
2. As soon as it says KILLED, start it again, to `kill-2b-2.txt`.

**Look for:** after the first, a second session. After the second, B in Blocked, with one NEEDS YOU:

```
The Engineer (task 1) had two tries, and neither gave a report that temper can accept:
try 1: it crashed: it gave no error
try 2: it crashed: it gave no error
```

Its first option is to move the card to Ready. Move B there. The Engineer starts again, and now has two new tries.
**Failure:** a third session before you moved it; only one reason; another role was killed (compare the pid's line in the file).

### Step 9: the state folder and the clone are gone (A finished, B half built) — real

1. Start `catch.sh <B> Reviewer lose 20 > lose.txt`, right after B went on. It kills the watcher, stops the service, and moves both folders to `~/temper-126-live/pr2/lost/`.
2. `temper start`. It ends with `Waiting for you: RIGTS-71 (move it to Ready).`, or with `The boards aren't read yet. …`, as the clone is made anew. Within 3 minutes B is in Blocked with new comments. **Leave B there.**

**9a, the old comments of B:** in the old STATUS the line `**Now:** …`, and in the old PROGRESS the line `now: …`, are replaced by `This part is from another computer. The newest is below.` The steps and costs in them stay. In the new comments nothing is replaced. `temper logs --no-follow RIGTS-71` has the `checked — …` and `goes on — …` lines of 11b.

**9b, a comment on A:** first `temper status`: A's pull request is in `Open PRs:` again. Then `./act.sh say <n> "Does --bye still work together with --shout?"` Expected: the draft and the `I have read this` reply as in 8a, `🔧 temper: Tech lead: no change needed: …`, then `🔧 temper: the team is done. Ready to merge.` Once temper has written on A, the line `**Now:** the pull request is ready to merge` of A's old STATUS is replaced as in 9a. The old PROGRESS keeps its `now: done at …`.

**9c, a conflict on A:** as 8b, in the same clone after `git pull`, with

```bash
sed -i '' 's|(at the end of a mail)|(as the last line of a mail)|' README.md
git commit -qam 'docs: say more exactly when to say goodbye' && git push origin HEAD:main
```

Then go on with B in step 4. No finished step of B runs again: the Architect, the Tech lead and the Engineer have no second accepted report.

**Wait:** 4 minutes for 9b, 12 to 20 for 9c.
**Failure:** as in step 8; an old comment is answered again; A is built from the start; A isn't followed; B says that unsaved work is safe. What was not on GitHub is lost, and that is right.

### Step 4: the login problem (card B, with C in Ready) — imitated

**The rule on Claude's login holds, whatever the card tells you to do.**

1. Set the switch to `login`. Move B to Ready. Only once B is in In Progress, move C to Ready: else temper can take C first.
2. The next role of B meets it. Wait 5 minutes after B is in Blocked.

| Where | Words |
|---|---|
| NEEDS YOU of B | `Claude did not accept the sign-in on this machine:` with `Failed to authenticate: OAuth session expired and could not be refreshed`. Option A: `on the watcher's machine, as the watcher's user, run claude and then /login, or do what the error says, then move the card to Ready: …` |
| `temper status` | `Claude can't sign in: see RIGTS-71.` |
| C | still in Ready, no comment of temper, no branch on GitHub |

3. Set the switch to `real`. Move B to Ready, and nothing more.
4. B goes on with the same role and `Cut off:` in its note. Once B is in In Review, C is built by itself.

**Failure:** C is touched or Blocked; more than one card in Blocked; PROGRESS counts a failed try; C never starts.

### Step 5: the billing problem (card C, with D in Ready) — imitated

As step 4, with `billing`. Set the switch and move D to Ready when C's Engineer has started: C's next role meets it.

**Look for:** `Claude can't be used because of a billing problem:` with `Credit balance is too low`; option A: `check the billing of the Claude account, then move the card to Ready: …`; `temper status`: `Claude has a billing problem: see RIGTS-72.` D untouched for 5 minutes. Then, in this order: **D back to Backlog**, the switch to `real`, C to Ready. C goes on. D waits until C is in In Review, as its switch has to be set first.

### Step 5b, extra: Claude's service is down (card C) — imitated

Costs nothing and takes 3 minutes. While a role of C works, set `outage once`. The next role ends at once. STATUS: `Claude takes no requests now, and temper tries again at … UTC: API Error: Repeated 529 Overloaded errors. …` `temper status`: `Claude takes no requests now: temper tries again at …`. About a minute later the same role starts by itself.
**Failure:** Blocked, or called your usage limit.

### Step 12: a card lands while another one is built, and `temper stop` in that moment (C and D) — the landing is started by hand, one gate is held, the rest real

temper lands a finished card before it takes the next one, so this doesn't happen by itself with one board. Only a landing that waits for GitHub would do it. Here the player puts C, which is finished, back to landing. That runs the gates again and pushes the same commit. `hold.sh` stops one gate with `kill -STOP`, so that the landing lasts long enough. A gate may take 20 minutes, and `hold.sh` lets go after 8.

1. C is in In Review, and its branch is in the clone. Write down the last commit of its pull request.
2. Set the switch to `hang once reviewer <D>` (for step 7), and move D to Ready.
3. When D's Architect has started, start this on the box: `cd ~/temper-126-live/pr2; setsid nohup ./hold.sh <C> <D> > hold.txt 2>&1 < /dev/null &`
4. On the Mac, in one line. The column must come first, as landing takes the label off a card in In Review:

```bash
node user.mjs move <C> 'In Progress' && $WT/bin/temper-board card-label --project satjighm1eyiw3dtzn6w9sgy --json '{"ref":"<C>","name":"ready-to-land"}'
```

5. `hold.sh` does the rest: it holds the gate, waits for D's next role, prints `temper status` and the log of C, and types `temper stop`.

<!-- file: hold.sh -->
````bash
#!/bin/bash
# hold.sh <card that lands> <card being built>
# Holds a gate of the landing, waits until the next role of the other card has worked for 20 seconds, then `temper stop`.
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
LANDS=$1 BUILT=$2 STATE=~/.local/state/temper-watch
now() { date -u +%H:%M:%S; }
args_of() { tr '\0' '\n' < "/proc/$1/cmdline" 2> /dev/null; }

# temper's own process that runs the gates of this landing: by its program and its folder.
gates_pid() {
  local pid
  for pid in $(pgrep -u "$(id -u)" -f temper-gates); do
    args_of "$pid" | grep -q '/temper-gates$' && args_of "$pid" | grep -q "^$STATE/land/$LANDS-" && { echo "$pid"; return; }
  done
}
# "<pid> <role>" of the role at work on the other card.
role_at_work() {
  local file pid role
  for file in $(ls -t "$STATE"/cards/*.pid 2> /dev/null); do
    read -r pid _ < "$file"
    role=$(args_of "$pid" | sed -n "s/^You are the \(.*\) on card $BUILT,.*/\1/p" | head -1)
    [ -n "$role" ] && { echo "$pid $role"; return; }
  done
}

end=$((SECONDS + 900))
while :; do
  P=$(gates_pid)
  G=$([ -n "$P" ] && pgrep -P "$P" | head -1)
  # The gate leads a process group of its own.
  [ -n "$G" ] && [ "$(ps -o pgid= -p "$G" | tr -d ' ')" = "$G" ] && break
  [ $SECONDS -ge $end ] && { echo "$(now) GAVE UP: no gate of $LANDS was seen"; exit 1; }
  sleep 0.5
done
echo "$(now) at work on $BUILT: $(role_at_work)"
WHAT=$(args_of "$G" | tr '\n' ' ')
kill -STOP -- "-$G" && echo "$(now) HOLD the gate, pid $G: $WHAT"
held=$SECONDS
while :; do
  read -r R WHO <<< "$(role_at_work)"
  age=$([ -n "$R" ] && ps -o etimes= -p "$R" | tr -d ' ')
  # Started after the hold, and at work for 20 seconds.
  [ -n "$age" ] && [ "$age" -ge 20 ] && [ "$age" -lt $((SECONDS - held)) ] && break
  [ $((SECONDS - held)) -ge 480 ] && { kill -CONT -- "-$G"; echo "$(now) GAVE UP and let the gate go: no next role on $BUILT"; exit 1; }
  sleep 1
done
echo "$(now) the next role on $BUILT works: the $WHO, pid $R, $age s"
temper status | sed -n '/^Now/,/^Last/p'
temper logs --no-follow "$LANDS" | grep ' land: ' | tail -8
echo "--- temper stop, $(now)"
temper stop < /dev/null 2>&1 | while IFS= read -r line; do echo "$(now) $line"; done; echo "exit ${PIPESTATUS[0]}"
ps -o pid,stat,args -p "$G" | tail -n +2 | grep . && echo "THE GATE IS STILL THERE" || echo "the gate is gone"
````

**Look for** in `hold.txt`: a role of D started **after** the gate was held, while the log of C has no `land: gates — <the held gate>: pass` of this landing (the lines of C's first landing are older). `Building:` in `temper status` says `RIGTS-72 (opening its pull request), 3 min`. D's STATUS named the new role in that time (`watch.log`). Then the stop, with the role that was at work:

```
RIGTS-72's pull request is being opened.
RIGTS-73 is being built: the Tech lead is at work.
Stopping the Tech lead... stopped.
Saving its unfinished work... there was none.
Writing PROGRESS on the card... written.
temper is off. It stays off until you type: temper start
RIGTS-72's pull request is opened once temper runs again.
RIGTS-73 is in Blocked. To go on: type temper start, then move the card to Ready.
```

The Engineer or the Reviewer `is on task 1`. The line about the saving can be any true one of step 1.

6. C is still in In Progress, with the label. Its STATUS says `temper was stopped while it ran the gates, and runs them again once it is started`.
7. `temper start`. It probably ends with `The boards aren't read yet. …`, as C lands first. Without your help C loses the label and goes back to In Review. Its pull request has the same last commit as in 1, and is no draft.
8. Move D to Ready. It goes on with the role that was stopped.

**Wait:** up to 8 minutes for the next role, 3 to 5 for C after the start.
**Failure:** D's next role starts only after the gates; one of the two cards is missing in what `temper stop` says; C is Blocked, built again or gets a new commit; the gate is still there after the stop.
If `hold.sh` gave up, C lands as usual. Write that down, and try once more only if D still has two roles to come before the Reviewer.

### Step 7: a role that hangs (card D) — the hang is imitated, the Investigator is real

1. The switch says `hang once reviewer <D>` since step 12, and D is being built. If step 12 was left out, set it now and move D to Ready.
2. Note when the Reviewer starts. `imitated.log` has the line.
3. After 15 to 16 minutes the log has `role started — the Investigator, about the Reviewer (task 1), on Sonnet`.

**Look for** a new comment `🔎 **INVESTIGATIONS**` with one block:

```
investigation: 1
time: 2026-12-29 14:20 UTC
role: reviewer, task 1
quiet for: 15 minutes
running: cat /tmp/temper-…/test-results, for 15 minutes
result: stuck
cause: …
evidence:
- …
temper did: stopped it, to try once more in a new session that goes on from its work
```

Then: a second session of the Reviewer, with `Stuck:` and `attempt: 2 of 2` in its note; PROGRESS `because: its last session was stuck`; no process of the first one left (`ps -eo pid,args | grep test-results`); the look's start message and log attached in NOTES and REPORTS; no folder `look-…` in the clone's `.claude/worktrees/`.

**`no progress` is right too.** Then a look comes every 15 to 20 minutes, and the fourth stops the role with `cause: it made no progress in 4 looks in a row: …`. That is about 75 minutes. `failed` doesn't count, and is made again after 15 minutes.
**Check the evidence:** run each command in it that only reads. Is it true?
**The Investigator may find the stand-in** and say so in its cause. That is an honest finding: write it down, it is no fault.
**Failure:** `working`; stopped before the first look; two looks at once; a stopped role without a second session; the card Blocked after one hang.

### Step 6: slow, but at work (card D) — real

1. Wait for `role started — QA`. Within a few minutes it runs `scripts/greet-for-long.sh`. Note the role's pid and the command's start: `ps -eo pid,etimes,args | grep greet-for-long`.
2. Set the switch to `login once investigator <D>`, before QA has been quiet for 15 minutes. Only the first look is imitated, and the switch goes back to `real` by itself.
3. Leave QA alone. Do the first half of step 10 meanwhile.

**The first look, imitated:** it ends at once. Then, until the next look starts or QA prints something:

| Where | Words |
|---|---|
| STATUS of D | `QA is quiet, and the Investigator could not look at it: Claude did not accept the sign-in on this machine (Failed to authenticate: …). To put that right: … temper looks again by itself, so leave the card where it is` |
| `temper status` | `Claude can't sign in: see RIGTS-73.` |
| INVESTIGATIONS | a block with `result: failed` and `temper did: left it alone` |
| D and QA | In Progress, no NEEDS YOU, the same pid. A gets its replies as in step 10 |

**Don't put anything right:** the login of the box works. The next look is real, and both lines go away with it.

**The second look, real. Look for,** in the same INVESTIGATIONS comment, the numbers going on from step 7: one more block with `role: qa, the whole card`, `running: …greet-for-long.sh, for 15 minutes` (about 32 here), `result: working` and `temper did: left it alone`. The pid stays the same, and QA's report is accepted afterwards. `temper status` still names QA.
**Wait:** 45 to 50 minutes for the command.
**Failure:** the role is stopped; `stuck`; a block changed after it was written (compare two saved copies); a look changed the role's worktree.

**If QA never gets quiet,** because it runs the script in the background and asks for its output again and again, no look comes. That is no fault of temper: write it down. Then ask on D's pull request `Please let QA do the long run once more, in the foreground with a timeout of 60 minutes.`, if time allows. Else the step is not shown live.

### Step 10: comments on A while D is built — real

During the slow command of step 6:

1. `./act.sh say <n of A> "Could the goodbye sound a bit more like us?"`
2. Soon: the pull request of A is a draft, and the reply quotes you and says `🔧 temper: I have read this. I finish RIGTS-73 first, then the team starts on it. Don't merge yet.` Count the seconds from your comment to both.
3. Once it is a draft: `./act.sh say <n> "And does --bye still work when the name has a space at the end?"` **This asks GitHub for a draft that is a draft already.** Expected: a reply of its own, the same words. `temper logs --no-follow` has neither `could not be made a draft again` nor `does not say yet that temper read the new comments`.
4. D goes on undisturbed: the same pid.

After D is in In Review, by itself:

5. One round for both. The Tech lead's reply quotes both. To the first: a question, ending with `Please answer in a new comment.` To the second: `no change needed: …`. The last reply says `The Tech lead's question about the comment above is still open. Answer it in a new comment, or merge without an answer.`, and not "Ready to merge."
6. `./act.sh say <n> "Never mind, leave the goodbye as it is."` Expected: no change to the first question, no commit, then `🔧 temper: the team is done. Ready to merge.`

**No address, folder or name of the machine** may be in any reply: `python3 search.py pr …`, section 5.
If the Tech lead makes a change for the unclear wish instead, that is allowed. Then ask once more, with `The text in the readme is not right.`
If a role asks the user in place of the Tech lead, the reply is `🔧 temper: the team has stopped: The … asks you:` with the question as a list. That is right too: answer on the card, with `Answer: …`.

**Wait:** 3 minutes for 2 and 3, up to 5 for 5 and 6 once D is done.
**Failure:** a draft or reply only after D; one reply for each poll; a comment lost; "see the card" in place of the question; A starts beside D.

### Step 11d, optional: an archived card

**Skip this one, as `not done`:** it needs the user's own hand in Kaneo, and they take no part in the test (2026-12-28).

Only if the user archives **C** in Kaneo, when all else is done. Its pull request stays open.
**Look for** in `temper logs --no-follow`: `watch: note — the card of <link> is not on the board any more, so temper only follows the pull request`, once, and not again in 3 more polls. The other cards go on: step 10's last comment on A (its point 6) can be written now, to show both at once. Then the user takes C out of the archive.
The code takes a card as gone when its status is none of the board's columns. That Kaneo gives an archived card such a status is not checked anywhere, and this step shows it. `Kaneo's list of cards leaves out <id>` in the log means that it doesn't: write down the words.
What temper does when the pull request of an archived card is merged can't be shown, as nothing may be merged.

### What can't be shown live, or only in part

| What | Why, and the nearest thing |
|---|---|
| A real usage limit, login or billing problem | the rules. The stand-in prints the documented output, which nobody has seen for real. If a real limit comes by itself, save the session's log |
| A role that really hangs | can't be made on purpose. The stand-in runs a real command that never ends |
| `no progress` four times | only if the Investigator says so in step 7 |
| Kaneo or GitHub down during a stop | would need a change to the network. Tests only |
| Stuck twice in one step | 35 more minutes: `hang reviewer` without `once`. Only if the user wants it |
| Two cards at once by themselves | step 12 puts C back to landing by hand and holds a gate. The landing, the polls and the stop are real |
| A Blocked card without NEEDS YOU whose branch is gone; GitHub down in a clean-up; a failed key swap | each needs a fault at one exact moment, a merge, or a role of 22 hours. Tests only |
| A role that could not be started (`because: its last session could not be started`, a note that starts with `Not started:`) | the machine must run out of file descriptors. Tests only |
| A screenshot over the limit | the cards are about a command line and have none, and it needs a small `uploadLimitBytes` in the user's `watch.json`. Tests only |
| `Not read: …` at `temper start` | only if GitHub or Kaneo fails by itself, see section 2 |
| `temper update --now` | needs a newer version on npm. Tests only |
| This version started on the state folder of the old one | the test starts with an empty one, see section 6. It is seen first when the user updates the box |

## 5. What to write down

One row for each step, in `report.md`:

| Step | Card, pull request | Start | What was awaited came at | Seconds waited | Sessions (role, task, round, id) | Real or imitated | Cost | Links | Result |
|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | real | | | |
| 11a | | | | | | file planted | | | |
| 11b | | | | | | real | | | |
| 2a | | | | | | real | | | |
| 3 | | | | | | imitated | | | |
| 8a | | | | | | real | | | |
| 8b | | | | | | real | | | |
| 2b | | | | | | real | | | |
| 9a, 9b, 9c | | | | | | real | | | |
| 4 | | | | | | imitated | | | |
| 5 | | | | | | imitated | | | |
| 5b | | | | | | imitated | | | |
| 12 | | | | | | landing by hand, gate held | | | |
| 7 | | | | | | hang imitated | | | |
| 6 | | | | | | first look imitated, the rest real | | | |
| 10 | | | | | | real | | | |
| 11d | | | | | | real | | | |

Result is `pass`, `fail`, `in part` or `not done`, with one line that says why.

**Sessions and cost,** from both state folders. An ended session that was cut off has the cost `unknown`, so each sum is "at least":

```bash
bash box.sh <<'BOX' > sessions.txt
cat ~/temper-126-live/pr2/lost/state/sessions.jsonl ~/.local/state/temper-watch/sessions.jsonl 2>/dev/null | python3 -c '
import json, sys, collections
total, unknown = collections.Counter(), collections.Counter()
for line in sys.stdin:
    s = json.loads(line)
    print(s["at"][:19], s["ticket"], s["session"], s["minutes"], "min", s["costUsd"], s["outcome"][:90])
    if s["costUsd"] is None: unknown[s["ticket"]] += 1
    else: total[s["ticket"]] += s["costUsd"]
for t in sorted(total): print(t, f"at least ${total[t]:.2f},", unknown[t], "unknown")
print(f"all: at least ${sum(total.values()):.2f}")'
cat ~/temper-126-live/imitated.log
BOX
```

**No finished step ran twice:** for each card, list the sessions by role, task and round. A second one is right only for a role that was killed, stopped, stuck, waiting or refused, or after a comment or a conflict.

**The search of all comments:**

```bash
for t in <A> <B> <C> <D>; do node board.mjs $t > all-$t.txt; done
for n in <the four pull requests>; do
  gh pr view $n -R junayed711/temper-rig-ts --json title,body,comments,reviews,commits \
    --jq '.title, .body, (.comments[]|"--- \(.url)\n\(.body)"), (.reviews[].body), (.commits[]|.messageHeadline, .messageBody)' > pr-$n.txt
done
python3 search.py card all-*.txt
python3 search.py pr pr-*.txt
```

- **Pull requests: each hit is a failure,** but for words that you typed yourself.
- **Cards:** a secret is a failure, and so are "the test itself" and "restart". The exception is what the Investigator found in step 7. Folders and addresses of the box are allowed on the card, and expected in INVESTIGATIONS. List them.
- It knows usual forms of secrets only. So also read each reply on the pull requests once with your own eyes. The logs attached to the cards are not searched: say so.

<!-- file: search.py -->
````python
# search.py card|pr <file>...: what must not be in a comment. Prints file, line and kind. Never prints a secret.
import re, sys
where, files = sys.argv[1], sys.argv[2:]
SECRET = {
    'GitHub token': r'\b(gh[pousr]_|github_pat_)\w{10,}',
    'Claude or API key': r'\bsk-[\w-]{10,}',
    'AWS key': r'\bAKIA[0-9A-Z]{12,}',
    'private key': r'BEGIN [A-Z ]*PRIVATE KEY',
    'sign-in in an address': r'://[^/\s:@]+:[^/\s@]+@',
    'password or token': r'(?i)\b(password|passwd|bearer|api[_-]?key|token)\b\s*[:=]?\s+?["\']?[\w./+-]{20,}',
}
OF_THE_BOX = {
    'folder': r'(?<![\w.~-])(~[\w-]*|/(home|Users|root|tmp|private|var|opt|srv|mnt|run))/[\w.@-]+',
    'private address': r'(?<![\w.])(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|169\.254)(\.\d+){2}(?![\w.]*\w)',
    'host': r'(?i)\b(snrdev-temper-01|incus1)\b',
}
OF_THE_TEST = {'the test itself': r'(?i)temper-126-live|stand-in|imitat', 'restart': r'(?i)\brestart'}
kinds = {**SECRET, **OF_THE_BOX, **OF_THE_TEST}
# The board has an address of this kind itself, in each link to an attached file.
LINK_TO_BOARD = re.compile(r'\]\(http://[\d.]+:5173/api/asset/\w+\)')
found = 0
for name in files:
    for number, line in enumerate(open(name, encoding='utf8'), 1):
        text = LINK_TO_BOARD.sub(']()', line) if where == 'card' else line
        for kind, pattern in kinds.items():
            hit = re.search(pattern, text)
            if hit:
                found += 1
                print(f'{name}:{number}: {kind}' + ('' if kind in SECRET else f': {hit.group(0)[:80]}'))
print(f'{found} hits in {len(files)} files')
````

Also in the report: every action as the user with its time, what was not tested and why, each fault with its evidence, and the cards, branches and pull requests that are left.

## 6. Put the box back

Only when nothing is being built and no pull request of the test waits for the team.

```bash
cd ~/temper-126-live; B=pr2/before; U=~/.config/systemd/user/temper-watch.service
STATE=~/.local/state/temper-watch; REPO=~/.local/share/temper-watch/repos/junayed711/temper-rig-ts
echo real > switch; rm -f limit-until
temper status | sed -n '1p;/^Now/,/^Last/p'            # nothing is being built
temper stop
mkdir pr2/after && mv $STATE pr2/after/state && mv $REPO pr2/after/clone
mv $B/state $STATE && mv $B/clone $REPO
npm i -g ~/temper-126-live/$B/gatebolt-temper-*.tgz
cp -p $B/temper-watch.service $U && systemctl --user daemon-reload
```

**Check before the start, file by file.** Each `diff` must be empty:

```bash
diff <(find $STATE -printf '%P %y %s %m %T@\n' | sort) $B/state.list && echo STATE SAME
diff <(find $REPO -printf '%P %y %s %m %T@\n' | sort) $B/clone.list && echo CLONE SAME
(cd $(npm root -g)/@gatebolt/temper && find . -path ./node_modules -prune -o -type f -print0 | sort -z | xargs -0 sha256sum) | diff - $B/package.sums && echo PACKAGE SAME
sha256sum -c $B/config.sums
```

The top folders themselves can differ in their time only. Then:

```bash
temper start; sleep 60
sha256sum -c $B/config.sums                            # temper start wrote the same service file
grep -c temper-126-live $U                             # 0
P=$(systemctl --user show temper-watch -p MainPID --value); tr '\0' ' ' < /proc/$P/cmdline   # the real claude
systemctl --user is-enabled temper-watch | diff - $B/enabled.txt
temper limits | diff - $B/limits.txt
temper status | diff - $B/status.txt                   # only times and events differ
ps -eo pid,args | grep -E 'temper-126-live|temper-gates|test-results|greet-for-long' | grep -v grep   # nothing
```

If the service file differs after `temper start`, show the difference and copy the saved one back once more. The service then uses it from its next start.

If main has moved on since, the box has the build from before the test and not the newest main. Tell the user; don't update it.

**What this way back means for the user:** the old state folder doesn't know the four test cards. temper on the box then doesn't follow their pull requests, and a merge doesn't move their cards to Done. Say so in the report. The user merges or closes the pull requests and moves the cards. The other way, keeping the test's state folder, would leave the old version with files that a newer one wrote.

**Left on purpose, and listed in the report:** `~/temper-126-live/pr2/` with `lost/` and `after/`, the stand-in, the log files that it wrote (their paths are in `imitated.log`), one `/tmp/temper-<session>…` folder from step 9, the cards A to D, their pull requests and branches, and two commits on main of temper-rig-ts. Delete nothing without the user's yes.

**On the Mac:** stop `watch.mjs` and each `prwatch.sh` that you started, by pid.
