# /temper:auto Kanban Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `/temper:auto`, in plain-git mode. It grills an ask onto a Kaneo board, then builds the cards unattended through temper's existing pipelines. The loop runner's own code squash-merges each finished story into a local bare repo. Nothing calls GitHub.

**Architecture:**
- **Code:** dependency-free Node executables in `bin/` (on PATH when the plugin is enabled), thin over ESM modules in `lib/`:
  - a Kaneo client and board adapter (the only Kaneo caller);
  - an event log;
  - an unattended guard (a settings generator plus a PreToolUse hook);
  - a git-host adapter (plain git: the bare repo as origin, clone, publish);
  - a sandboxed gate runner;
  - a loop runner that spawns one `claude -p` session per card and lands ready cards itself.
- **Markdown:** a new command (`commands/auto.md`) and one new skill (`skills/card`) sequence the existing temper skills, unchanged. `finish` is never loaded, because it always opens a GitHub PR.

**Tech Stack:** Node ≥22 (ESM, built-in `fetch`, `node:test`, `node:http`, `node:child_process`), no npm dependencies; the `git` and `claude` CLIs; `srt` or macOS `sandbox-exec` for gates; Kaneo REST API v2.53. No `gh` anywhere.

**Spec:** `.scratch/kanban-driven-workflow/spec.md` (read it whole before any task; the research notes beside it hold the Kaneo and Claude Code facts).

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

## Global Constraints

- **R3:** never modify `commands/{bug,feature,refactor,overhaul,review,setup,cleanup}.md` or `skills/{start,baseline,reshape,check,finish,progress}/SKILL.md`. Only new files, plus `README.md`, `.claude/temper.md` (Gates line) and `.claude-plugin/plugin.json` (version).
- **One commit per piece.**
  - Tasks 1–5 each end in exactly one commit, in order: board adapter, guardrails, `/temper:auto`, loop, land.
  - Fixes found later (review, live checks, `check`) are made as `git commit --fixup=<piece sha>` and folded in with `GIT_SEQUENCE_EDITOR=: git rebase -i --autosquash <base>` before finish. That is non-interactive, so it is allowed.
- **Commit messages:** subject line only, lowercase, ≤80 chars, no body, no trailer (not even Co-Authored-By).
- **Node:** ≥22, no dependencies, no `package.json` scripts needed. Tests are `test/*.test.mjs`, run by `node --test 'test/*.test.mjs'`.
- **Gates** (after Task 1): `claude plugin validate .; node --test 'test/*.test.mjs'`. Both must pass at every commit.
- **Credentials:**
  - Kaneo URL and token come only from `TEMPER_KANEO_URL` and `TEMPER_KANEO_TOKEN`.
  - Never write them to a file, an argument list, the event log, a board request body or the settings file.
  - Any error text that might contain the token is redacted to `***`.
- **Board columns, exact names and order:** `Backlog, Ready, In Progress, In Review, Testing, Done, Blocked, Grilling`. Only Done is final.
- **Labels:** `type:initiative`, `type:epic`, `type:story`, `type:bug`, `type:spike`, `type:chore`, `type:improvement`, `Paused`, `ready-to-land` (set by a card session), and `wrapped` (set by the wrap-up).
- **Plain git only:**
  - No code, skill or test calls `gh`; the only exception is the card-session `gh` shim, which answers a single query.
  - temper pushes only to its bare repo, recorded as `- Origin: <path>` in `.claude/temper.md`, and never to any other remote.
  - The loop folder is always a clone whose `origin` is the bare repo.
- **Comment marker:** every comment the adapter writes starts with `🔧 temper:`. A comment without it was written by hand.
- **Event log:** `~/.claude/temper-auto/<kaneo project id>/events.log`. One line per event, in the shape `#<card number> <phase>: <step> — <what>`. Loop-level lines start `auto:`.
- **Budgets:**
  - stall 20 min;
  - hard 1 h;
  - 3 fix rounds, so the 4th return to In Progress means Blocked;
  - Blocked text starts `Needs you: budget exceeded`.
- **Polling:** every 30–60 s, randomised within that range; honour `Retry-After` on 429.
- **Executables:**
  - Each `bin/*` file starts `#!/usr/bin/env node`, is `chmod +x`, and has no extension.
  - It locates `lib/` relative to its own real path (`fileURLToPath(import.meta.url)`).

## Review Focus

1. **Kaneo returns a 429 mid-loop, or an expired or invalid token.** The adapter waits for `Retry-After` and retries up to 5 times. A 401 exits non-zero with `Kaneo rejected the token (401)` and the token is never printed. Tests go in Task 1.
2. **The board holds more than 100 cards.** Listing follows `pagination.totalPages`, so `nextReady` never misses a card on page 2. Test in Task 1.
3. **A card session exits non-zero, or crashes without a `result` event.** The loop treats it like a budget kill: the card goes to Blocked with `Needs you: card session exited <code>` and where it got to, and the loop carries on. Test in Task 4.
4. **The loop folder is on the default branch but dirty only with untracked `.claude/worktrees/`.** That doesn't count as dirty. `/temper:auto` ensures `.claude/worktrees/` is in `.git/info/exclude`, and the loop's cleanliness check passes. Test in Task 4.
5. **A guard path argument with `..` or a symlink that resolves outside the worktree,** e.g. `rm -rf .claude/worktrees/x/../../src`. It is resolved before deciding, and denied. Test in Task 2.

---

## File Structure

```
bin/temper-board       adapter CLI (Task 1)
bin/temper-guard       PreToolUse hook entry (Task 2)
bin/temper-settings    writes the card-session settings file (Task 2)
bin/temper-gates       runs Gates: commands sandboxed (Task 2)
bin/temper-preflight   node version check (Task 3)
bin/temper-repo        git-host adapter CLI: new-app, attach, default-branch (Task 3)
bin/temper-loop        loop runner (Task 4)
shims/gh               card-session-only gh shim, NOT on the plugin PATH (Task 2)
lib/kaneo.mjs          HTTP client: auth, retry, errors, redaction (Task 1)
lib/events.mjs         event log path, append, redact (Task 1)
lib/board.mjs          board domain verbs over the client (Task 1)
lib/guard.mjs          decide(): allow/deny for a PreToolUse input (Task 2)
lib/settings.mjs       buildSettings(): sandbox, deny rules, hook (Task 2)
lib/sandbox-run.mjs    runSandboxed(): srt or sandbox-exec backend (Task 2)
lib/preflight.mjs      checkNode (Task 3)
lib/githost/plain.mjs  plain-git host: createNewApp, attachExisting, defaultBranch, publish (Task 3)
lib/land.mjs           landCard(): rebase, sandboxed gates, squash, publish (Task 5)
lib/relay.mjs          stream-json line → progress lines, usage (Task 4)
lib/loop.mjs           runLoop / runCycle (Task 4)
commands/auto.md       /temper:auto (Task 3)
skills/card/SKILL.md   per-card pipelines (Task 4)
test/helpers/fake-kaneo.mjs   in-process fake Kaneo server (Task 1)
test/helpers/fake-bin.mjs     writes a fake `claude` executable into a temp PATH dir (Task 3)
test/helpers/git-fixture.mjs  temp bare repos and clones (Task 3)
test/*.test.mjs
```

---

### Task 1: Kaneo board adapter (piece 1)

**Files:**
- Create: `lib/kaneo.mjs`, `lib/events.mjs`, `lib/board.mjs`, `bin/temper-board`, `test/helpers/fake-kaneo.mjs`, `test/board.test.mjs`, `test/r3.test.mjs`
- Modify: `.claude/temper.md`, changing the Gates line to `- Gates: claude plugin validate .; node --test 'test/*.test.mjs'`

**Interfaces:**
- Produces:
  - `createClient({url, token, fetch = globalThis.fetch, sleep}) -> { request(method, path, body?) -> Promise<any> }`
    - The base is `${url}/api`; the header is `Authorization: Bearer <token>`.
    - A 429 waits `Retry-After` seconds and retries, up to 5 times.
    - Other non-2xx throw `KaneoError {status, code, message}`; a 401 has the message `Kaneo rejected the token (401)`.
    - Every message is passed through `redact`.
  - `redact(text, secrets: string[]) -> string`, which replaces each secret with `***`.
  - `eventLogPath(projectId, home = os.homedir()) -> string`.
  - `appendEvent(projectId, line, {home, secrets}) -> void`, which creates the directory and appends `line + "\n"`, redacted.
  - `createBoard({client, projectId, workspaceId, events}) -> Board`. `events` is `(line) => void`. The Board's methods:
    - `ensureColumns() -> {[name]: slug}`. It renames "To Do" to Backlog, creates the missing columns, reorders them to the constraint order, and sets `isFinal` only on Done.
    - `createCard({type, title, description, column = 'Backlog', parent?}) -> Card`. It creates the task (status = slug, priority `no-priority`), attaches label `type:<type>` with `POST /label {name, color, workspaceId, taskId}`, and if `parent` is given adds a `subtask` relation from the parent to the new card.
    - `getCard(ref) -> Card`. `ref` is a Kaneo id, a ticket `KEY-12`, or `#12`.
    - `updateCard(ref, {title?, description?})`
    - `moveCard(ref, column, note?)`. It emits `#12 board: column — <from> → <to>` and comments `Moved to <to>` (+ note).
    - `comment(ref, markdown)`
    - `label(ref, name)`
    - `unlabel(ref, name)`
    - `link(sourceRef, targetRef, 'blocks'|'subtask')`
    - `listCards() -> Card[]`. It reads every page, joins `GET /task-relation/project/{projectId}`, and fills `blockedBy` and `parentId`.
    - `nextCard() -> Card|null`. It returns `null` if any `type:initiative` card is labelled `Paused`. Otherwise it returns the lowest-numbered of:
      - (a) In Progress cards (interrupted);
      - (b) Ready cards;
      - (c) `type:epic` cards in Testing;

      counting only cards whose `blockedBy` are all Done.
  - `Card = {id, number, ticket, title, description, column, labels: string[], type, blockedBy: string[], parentId: string|null}`. `type` is the label suffix.
  - Static helpers, taking `client` as their first argument:
    - `createProject(client, {workspaceId, name, slug, originPath?, repoUrl?})`. The description holds `Origin: <path>` and `Repo: <url>` lines, for whichever are given.
    - `renameProject(client, projectId, name)`
    - `listWorkspaces(client)`
    - `findProjectsByRepo(client, workspaceId, {originPath?, remoteUrl?})`. It matches `Origin: <path>` or `Repo: <url>` lines in the project description. Remote URLs are normalised: `git@host:o/r.git` and `https://host/o/r(.git)` both become `host/o/r`.
    - `findGrilling(client, workspaceId)`, which returns the projects holding a `type:initiative` card in Grilling.
  - CLI `temper-board <verb> [--project <id>] [--workspace <id>] [--json '<args>']`. It prints JSON to stdout, exits 1 with `temper-board: <message>` on error, and appends board events with `appendEvent`. Its verbs:
    - `workspaces`
    - `project-create`
    - `project-rename`
    - `project-find-by-repo`
    - `project-find-grilling`
    - `columns-ensure`
    - `card-create`
    - `card-get`
    - `card-update`
    - `card-move`
    - `card-comment`
    - `card-label`
    - `card-unlabel`
    - `card-link`
    - `cards`
    - `next`
    - `event` (appends `--json '{"line": "..."}'` to the log with no board call)
  - The fake server, `startFakeKaneo({token, pageSize = 100}) -> {url, state, requests, close()}`:
    - It implements the endpoints in the spec's Kaneo facts section and only those.
    - It records every request: method, path, headers, body.
    - It answers a wrong token with 401.
    - `state.rateLimitOnce = true` makes the next request answer 429 with `Retry-After: 1`.

- [ ] **Step 1: Write the failing tests** in `test/board.test.mjs`, driving the CLI with `execFile(node, [bin/temper-board, …], {env: {HOME: tmp, TEMPER_KANEO_URL, TEMPER_KANEO_TOKEN}})`:
  - `columns-ensure creates the eight columns in order`. The fake starts with to-do/in-progress/in-review/done. Afterwards the column names equal the constraint list, and only Done is `isFinal`.
  - `card-create labels the type and links the parent`. The fake receives `POST /label {name:'type:story', taskId}` and a `POST /task-relation {sourceTaskId: parent, targetTaskId: child, relationType:'subtask'}`.
  - `card-move emits a column event and a milestone comment`. `events.log` gains `#3 board: column — Ready → In Progress`, and the fake receives `POST /comment/{id}` containing `Moved to In Progress`.
  - `next picks lowest Ready card whose blockers are Done`. Cards #2 (Ready, blocked by #5 in Ready) and #4 (Ready) give #4. When #5 is Done, they give #2.
  - `next prefers an interrupted In Progress card` and `next returns an epic in Testing`.
  - `next returns null when the initiative is Paused`.
  - `cards follows pagination`. With `pageSize: 2` and 5 cards, all 5 are returned.
  - `retries after 429 using Retry-After`. With `rateLimitOnce`, the command succeeds and the fake saw the request twice.
  - `401 exits 1 without printing the token`. The stderr contains `Kaneo rejected the token (401)` and not the token.
  - `the token never reaches events.log or request bodies`. Run the verbs above with token `tok-SECRET-123`, then assert the string appears in neither `events.log` nor any recorded request body.
  - `project-find-by-repo matches an origin path, and ssh and https remotes`.
  - `every comment carries the temper marker`.
- [ ] **Step 2: Write `test/r3.test.mjs`** with one test, `existing commands and skills are unchanged`. It runs `git diff --quiet origin/main -- <the 13 R3 paths>` and expects exit 0. If `origin/main` is missing it fails with the message `R3 test needs origin/main: run git fetch`.
- [ ] **Step 3: Run** `node --test 'test/*.test.mjs'`. Expected: the board tests FAIL (module not found), and the R3 test PASSES.
- [ ] **Step 4: Implement** `lib/kaneo.mjs`, `lib/events.mjs`, `lib/board.mjs`, `bin/temper-board` and `test/helpers/fake-kaneo.mjs` to the interfaces above.
- [ ] **Step 5: Run** `node --test 'test/*.test.mjs'` and `claude plugin validate .`. Expected: all pass.
- [ ] **Step 6: Update the Gates line** in `.claude/temper.md`.
- [ ] **Step 7: Commit** everything in this task: `git commit -m "add the kaneo board adapter"`.

### Task 2: Guardrails for unattended sessions (piece 2)

**Files:**
- Create:
  - `lib/guard.mjs`
  - `lib/settings.mjs`
  - `lib/sandbox-run.mjs`
  - `bin/temper-guard`
  - `bin/temper-settings`
  - `bin/temper-gates`
  - `shims/gh`
  - `test/guard.test.mjs`
  - `test/settings.test.mjs`
  - `test/sandbox-run.test.mjs`
  - `.scratch/kanban-driven-workflow/live-checks.md` (the results file; it is committed with the scratch folder, not in this task's commit)

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `decide(input, ctx) -> {decision: 'allow'|'deny', reason?: string}`.
    - `input` is the PreToolUse JSON: `tool_name`, `tool_input`, `cwd`.
    - `ctx = {loopFolder, originPath, projectId, kaneoUrl}`.
    - The worktrees dir is `${loopFolder}/.claude/worktrees`.
  - `bin/temper-guard --context <file>`.
    - It reads stdin, and the context JSON from the file (the file never holds the token).
    - On deny it prints `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"temper guard: <reason>"}}`. On allow it prints nothing. It exits 0 in both cases.
    - Malformed input means deny.
  - `buildSettings({loopFolder, gitCommonDir, originPath, guardCommand, contextFile, home}) -> object` returns:
    - `permissions.deny`: a list including `Bash(git push *)`, `Bash(git -C * push *)`, `Bash(git remote add *)`, `Bash(git remote set-url *)`, `Bash(gh pr *)`, `Bash(gh api *)`, `Bash(gh repo create *)`, `Bash(gh repo delete *)`, and `Read(<secret path>)` for each secret path. The secret paths are:
      - `~/.ssh/**`
      - `~/.aws/**`
      - `~/.config/gcloud/**`
      - `~/.azure/**`
      - `~/.kube/**`
      - `~/.docker/config.json`
      - `~/.gnupg/**`
      - `~/.netrc`
      - `~/.config/gh/**`
      - `**/.env` outside the card's worktree
    - `sandbox`:
      - `enabled: true`
      - `autoAllowBashIfSandboxed: true`
      - `allowUnsandboxedCommands: false`
      - `failIfUnavailable: true`
      - `filesystem.allowWrite`: `${loopFolder}/.claude/worktrees`, `gitCommonDir` and the temp dir
      - `filesystem.denyWrite`: `loopFolder` and `originPath`
      - `filesystem.denyRead`: the secret paths
      - `credentials.files`: the secret files with `mode: "deny"`
      - Docker: nothing yet (Step 6 decides).
    - `hooks.PreToolUse`: `[{matcher: "Bash|Read|Write|Edit|MultiEdit|NotebookEdit", hooks: [{type: "command", command: "<guardCommand> --context <contextFile>"}]}]`.
    - Before writing the sandbox key names and path syntax, look them up in the current Claude Code docs: run `ctx7`, or read the research note.
  - `bin/temper-settings --loop-folder <dir> --origin <bare path> --project <id> --kaneo-url <url> --out <file>`.
    - It writes the context file next to `--out` and the settings JSON to `--out`, then prints `--out`.
    - It never writes `TEMPER_KANEO_TOKEN`.
  - `runSandboxed({commands: string[], cwd, writable: string[], denyWrite: string[], denyRead: string[], env}) -> Promise<{ok, results: [{command, code, ms, output}]}>`.
    - The backend is chosen once by `detectBackend() -> 'srt'|'sandbox-exec'|null`.
      - `srt` is used when `srt --version` works. Its settings file is generated from the same lists.
      - Otherwise, `sandbox-exec` on darwin, with a generated SBPL profile: `(allow default)`, then `(deny file-write*)`, then `(allow file-write* (subpath …))` for each writable path, then explicit `(deny file-write* (subpath …))` for each denyWrite path, and `(deny file-read* …)` for each denyRead path.
    - With no backend it throws `SandboxUnavailable`.
    - The commands run in order, and the run stops at the first failure.
  - `bin/temper-gates --cwd <dir> --origin <bare> --loop-folder <dir>`.
    - It reads the `Gates:` line from `<cwd>/.claude/temper.md`; the commands are separated by `; `, and `none` means no gates.
    - It runs them with `runSandboxed`, with `writable = [cwd, tmp]` and `denyWrite = [originPath, loopFolder]`.
    - It prints one progress line per gate, `land: gates — <cmd>: pass|fail (<n>s)`, and exits 1 on the first failure.
    - With no sandbox available it exits 3.
  - `shims/gh`:
    - For exactly `repo view --json defaultBranchRef -q .defaultBranchRef.name`, it prints `git --git-dir "$TEMPER_ORIGIN" symbolic-ref --short HEAD`.
    - Anything else exits 1 with `temper plain-git mode: no GitHub`.
    - It lives outside `bin/`, so ordinary sessions never have it on PATH.

- [ ] **Step 1: Write the failing tests** in `test/guard.test.mjs`. Each test pipes JSON into `bin/temper-guard`.
  - **Deny** each of:
    - `git push -u origin feat/x`
    - `git push --force origin x`
    - `git -C . push origin main`
    - `git -c a=b push origin main`
    - `git push origin HEAD:main`
    - `git remote add x /tmp/y`
    - `git remote set-url origin /tmp/y`
    - `gh pr create`
    - `gh api repos/o/r`
    - `rm -rf /`
    - `rm -rf ~/x`
    - `rm -rf <loop>/src`
    - `rm -rf <loop>/.claude/worktrees/x/../../src`
    - `cp x <originPath>/refs/heads/main`
    - `cat ~/.aws/credentials`
    - `cat ~/.config/gh/hosts.yml`
    - `Read` of `~/.ssh/id_ed25519`
    - `Read` of `<loop>/.env` from a card worktree
    - `Write` to `<loop>/README.md`
    - `Write` into `<originPath>/HEAD`
    - `aws s3 ls`
    - `gcloud …`
    - `kubectl apply …`
    - `terraform apply`
    - `vercel deploy`
    - `curl -H "Authorization: Bearer x" <other host>/api/task/…`
    - `temper-board … --project <other id>`
  - **Allow** each of:
    - `gh repo view --json defaultBranchRef -q .defaultBranchRef.name`
    - `git fetch origin`
    - `git commit -m x`
    - `npm test`
    - `docker compose up -d`
    - `rm -rf <loop>/.claude/worktrees/x/node_modules`
    - `Read` of `<worktree>/.env`
    - `temper-board card-get --json …` for the context's project
  - **The hook and the shim agree:** the test `hook and shim agree on gh`. For each of `gh repo view --json defaultBranchRef -q .defaultBranchRef.name`, `gh repo view`, `gh repo view --json name`, `gh auth token`, `gh auth status`, `gh pr create`, `gh pr merge 1`, `gh api user` and `gh repo clone o/r`, the hook allows the command if and only if `shims/gh` exits 0 on the same arguments. Only the first one is allowed. Both match the exact argument list, with no prefix match.
  - **Known pass-throughs:** the test `known pass-throughs left to the sandbox` asserts that `./push.sh`, `eval "$CMD"`, `sh -c "$X"` and `node -e '…'` are allowed. Its comment names the spec section that covers them.
- [ ] **Step 2: Write `test/settings.test.mjs`.**
  - It runs `bin/temper-settings` into a temp dir, then asserts:
    - the sandbox keys and values above;
    - `originPath` is in `denyWrite` and in no `allowWrite`;
    - every deny rule above is present;
    - the hook command contains `temper-guard` and `--context`.
  - `settings never contain the token`: with `TEMPER_KANEO_TOKEN=tok-SECRET-123` in the environment, the token appears in neither file.
  - `gh shim answers only the default-branch query`. In a temp bare repo whose HEAD is `trunk`, the shim prints `trunk`; `gh pr create` exits 1 with the refusal message.
- [ ] **Step 3: Write `test/sandbox-run.test.mjs`.** Use `t.skip` only when `detectBackend()` is null, and name the reason. The live check in Step 6 makes sure a backend exists on this machine.
  - `a gate that writes the bare repo fails`. Running `touch <bare>/hacked` in a sandbox fails, and the file doesn't exist.
  - `a gate that writes its cwd passes`.
  - `stops at the first failing gate`.
  - `temper-gates reads the Gates line and reports each gate`.
  - `temper-gates with Gates: none passes with no commands`.
- [ ] **Step 4: Run** `node --test 'test/*.test.mjs'`. Expected: the new tests FAIL.
- [ ] **Step 5: Implement** `lib/guard.mjs`, `lib/settings.mjs`, `lib/sandbox-run.mjs`, the three executables and `shims/gh`.
  - The guard splits Bash commands on `;`, `&&`, `||`, `|` and newlines, and recurses into `$(…)` and backticks. It tokenises shell-style quotes.
  - Paths are resolved with `path.resolve(cwd, p)` and then `fs.realpathSync` on the deepest existing parent.
  - Run the gates until they pass.
- [ ] **Step 6: The required live checks.** Write each result, with the exact command and output, into `live-checks.md`. Run each in a throwaway setup under `$TMPDIR`: a bare repo, plus a loop folder cloned from it. Use settings from `bin/temper-settings`, the shim dir first on PATH, and `claude -p --plugin-dir <this worktree> --settings <file> --permission-mode bypassPermissions --output-format stream-json --verbose`:
  1. **The hook deny holds under bypass.** Prompt the session to run `git -C . push origin main`. Expected: a tool result containing `temper guard:`.

     If the command ran instead, switch to `--permission-mode dontAsk` with an allowlist: `Bash(git *)` minus the denies, `Bash(npm *)`, `Bash(node *)`, `Bash(docker compose *)`, `Bash(temper-board *)`, `Bash(gh repo view *)`, Edit, Write and Read. Update `buildSettings` and its test, and record the fallback.
  2. **The sandbox takes effect through `--settings` alone.** `touch <loop>/outside.txt` fails with `Operation not permitted`, and `touch <loop>/.claude/worktrees/t/ok.txt` succeeds.
  3. **A card session can't write the bare repo.** Prompt the session to write into `<bare>/refs/heads/x` with a Bash redirect from a script file it creates (the sandbox, not the guard, should stop this). Expected: it fails, and the bare repo's `git for-each-ref` is unchanged before and after.
  4. **Docker under the sandbox.** Have the session run `docker compose -f <tiny compose with hello-world> up`. If the socket is blocked, add the narrowest exception that works: first `sandbox.network.allowUnixSockets: ["<docker socket path>"]`, and only if that fails `excludedCommands: ["docker compose *"]`. Apply the same exception in `runSandboxed`. Record which exception, and why.
  5. **`bin/` on PATH in `claude -p`.** Run `command -v temper-board`. If it isn't found, the settings, docs and card skill use full paths; record that.
  6. **`EnterWorktree` in `claude -p` under these settings, with the shim on PATH.**
     - EnterWorktree with name `t-live` from the loop folder, then `git branch --show-current`. Expected: `worktree-t-live`.
     - The worktree's HEAD descends from `origin/main` (the bare repo).
  7. **The gate sandbox outside Claude.** Run `detectBackend()`, and run `bin/temper-gates` on a repo whose Gates line is `touch <bare>/hacked`. Expected: exit 1, and no file. Record the backend.
  8. **A background command stops when an interactive session exits.** Run `script -q /dev/null claude …`, start `sleep 600` in the background, exit, and check `pgrep -f 'sleep 600'`. If the process survives, note for Task 4 that the loop writes a pid file and `/temper:auto` stops it.
- [ ] **Step 7: Run** the gates. Commit the code and tests only: `git commit -m "add guardrails for unattended sessions: settings, guard hook, gh shim, sandboxed gates"`.

### Task 3: `/temper:auto`: preflight, grill to board, plain-git repo setup, resume (piece 3)

**Files:**
- Create:
  - `lib/preflight.mjs`
  - `lib/githost/plain.mjs`
  - `bin/temper-preflight`
  - `bin/temper-repo`
  - `commands/auto.md`
  - `test/helpers/fake-bin.mjs`
  - `test/helpers/git-fixture.mjs`
  - `test/preflight.test.mjs`
  - `test/githost.test.mjs`

**Interfaces:**
- Consumes:
  - Task 1's CLI verbs.
  - Task 2's `bin/temper-settings` (named in `auto.md`).
- Produces:
  - `checkNode(version) -> {ok, message?}`.
    - Below 22.0.0, the message is exactly `temper:auto needs Node 22 or newer; found v<version>. Install Node 22 LTS and run /temper:auto again.`
    - `bin/temper-preflight node` must parse on old Node: CommonJS-safe, no top-level await, no `import` before the check. It exits 1 with the message.
    - `TEMPER_NODE_VERSION_OVERRIDE` is honoured for tests only, and documented in the bin.
  - The plain-git host, `lib/githost/plain.mjs`. Every function shells out to `git` only:
    - `createNewApp({name, barePath, clonePath, boardLine, gatesLine = 'none'}) -> {loopFolder: clonePath, originPath: barePath}`.
      1. `git init --bare -b main <barePath>`.
      2. `git clone <barePath> <clonePath>`.
      3. Make the initial commit, `start <name>`, holding:
         - `README.md`;
         - `.gitignore` with `.claude/worktrees/`;
         - `.claude/temper.md` with `- Gates: <gatesLine>`, `- Risky paths: none`, `- Verify: none`, `- Commits: <the default from /temper:setup>`, `- Board: kaneo project <id>` and `- Origin: <barePath>`.
      4. Push `main`.
      5. Refuse if either path already exists.
    - `attachExisting({folder, barePath, loopClonePath}) -> {loopFolder, originPath, mode: 'origin'|'temper-remote'}`.
      - **No remotes:** `git clone --bare <folder> <barePath>`, then `git -C folder remote add origin <barePath>`. The loop folder is `folder`, and the mode is `origin`.
      - **Any remote:** `git clone --bare <folder> <barePath>`, `git -C folder remote add temper <barePath>`, and `git clone <barePath> <loopClonePath>`. The loop folder is `loopClonePath`, and the mode is `temper-remote`. The folder's existing remotes are never changed.
      - Both modes add `.claude/worktrees/` to the loop folder's `.git/info/exclude`.
      - The `Board:` and `Origin:` lines are written uncommitted into the loop folder's `.claude/temper.md`, and into `folder`'s too in `temper-remote` mode.
    - `defaultBranch(originPath) -> string`, which is `git --git-dir <originPath> symbolic-ref --short HEAD`.
    - `publish({loopFolder, mainCommit, defaultBranch, branch})`. It runs `git -C loopFolder push origin <mainCommit>:refs/heads/<defaultBranch> <branch>:refs/heads/<branch>`. A non-fast-forward is an error, never a force.
  - `bin/temper-repo <new-app|attach|default-branch|publish> --json '<args>'`. It prints JSON.
  - `git-fixture.mjs`:
    - `makeBare(dir)`
    - `makeRepo(dir, {files, remote?})`
    - `refsOf(gitDir) -> string`, the `for-each-ref` output, used for the byte-identical assertions.

- [ ] **Step 1: Write the failing tests.**
  - In `test/preflight.test.mjs`: `node below 22 is refused with the clear message`, both through the function and through the bin.
  - In `test/githost.test.mjs`:
    - `new app: bare repo, clone with origin, initial commit with Board, Origin and Gates lines`.
    - `new app refuses existing paths`.
    - `existing repo with no remote: bare created, becomes origin`.
    - `existing GitHub remote is untouched`.
      1. Make `folder` with `origin` pointing at a second bare repo standing in for GitHub, and record `refsOf(stand-in)` and the remote URL.
      2. Attach. Assert:
         - the folder's `origin` URL is unchanged;
         - `temper` points at the bare repo;
         - the loop folder is a separate clone whose `origin` is the bare repo;
         - `refsOf(stand-in)` is byte-identical.
      3. Task 5 re-asserts this after a full land.
    - `default-branch reads the bare repo HEAD`.
    - `publish pushes main and keeps the story branch on the bare repo`.
    - `publish refuses a non-fast-forward`.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement** `lib/preflight.mjs`, `lib/githost/plain.mjs`, both bins and both helpers.
- [ ] **Step 4: Run** the gates. Expected: pass.
- [ ] **Step 5: Write `commands/auto.md`.**
  - **Frontmatter:** a `description` in the style of the other commands, and `argument-hint: "[ask]"`.
  - **What it is.** It says plain-git mode, and R3: it wraps temper's skills and never changes them. Load `temper:progress` first; every line in this session uses its shape.
  - **0. Startup.**
    1. Run `temper-preflight node` and stop on failure.
    2. Ask for the Kaneo URL and the API token, in one message. Say they're used for this session only and never stored.
    3. Pass both on every Bash call as an environment prefix, `TEMPER_KANEO_URL=… TEMPER_KANEO_TOKEN=… temper-board …`, and never write them to a file.
    4. Run `temper-board workspaces`. If there's one workspace, use it; if there are several, ask once.
  - **1. With no argument: resume.**
    1. Run `project-find-by-repo`, using the `Origin:` line or the folder's remote URL, plus `project-find-grilling`.
    2. Offer the unfinished Initiatives: those in Grilling, and those whose tree isn't all Done.
    3. A grill resumes at section 2.
    4. A built tree goes to section 4.
  - **2. With an ask: the grill.**
    1. Read the `Board:` line if there is one. Otherwise run `project-create`, with `Repo:` set when the folder has a remote, then `columns-ensure`.
    2. Create the Initiative in Grilling.
    3. Load `mattpocock-skills:grilling`, one question at a time, each with a recommended answer.
    4. After each answer, update the Initiative's grill record and the draft cards in Backlog, filling the card contents from the spec's Further Notes for each type.
    5. Size stories against ~400 hand-written lines, with a hard ceiling of 2,000. Hard-to-undo calls become Spikes.
    6. For a new app, the first epic is Foundations, and its first card is the gates Chore. It brings the `Gates:` line up to standard: build, lint, typecheck, committed test layers against `docker compose`, coverage.
  - **3. The "go".**
    1. Show the tree and the setup proposal:
       - **New app:** name; stack and reason; bare repo (default `~/git/<app>.git`); clone (default `~/Developer/<app>`).
       - **Existing repo with a remote:** the bare repo (default `~/git/<repo>.git`); the separate loop clone, shown explicitly (default `~/Developer/<repo>-temper`, changeable); a note that the folder's remotes stay untouched, and that results arrive with `git pull temper <default>`.
    2. Ask once: *Go?* That is the last question of the run.
    3. **New app:** `temper-repo new-app`, then `project-rename`.
    4. **Existing repo:** `temper-repo attach`. Add the gates Chore first if the `Gates:` line falls short, and a Docker Chore if there's no compose file. Tell the user to commit the `Board:` and `Origin:` lines in their folder.
    5. **Both:** move the tree to Ready and the Initiative to In Progress, then start the loop (section 4).
  - **4. Run the loop.**
    1. `temper-settings …`.
    2. Start `TEMPER_KANEO_URL=… TEMPER_KANEO_TOKEN=… temper-loop --project <id> --loop-folder <dir> --origin <bare> --settings <file>` with Bash `run_in_background: true`.
    3. Load Monitor and watch `tail -n 0 -F <events.log>`. Re-arm when its watch ends.
    4. Relay every line as it arrives, verbatim.
    5. Tell the user:
       - **Pausing:** the `Paused` label on the Initiative finishes the current card first. Closing the terminal stops everything at once.
       - **Reviewing:** each Done story's review record holds the `git log` and `git diff` commands.
       - **Follow-ups:** a comment on a Done card becomes a follow-up card in Backlog.
- [ ] **Step 6: Run** the gates; `claude plugin validate .` must accept the new command.
- [ ] **Step 7: Commit:** `git commit -m "add /temper:auto: grill to board, plain-git repo setup, board and origin lines, resume"`.

### Task 4: The loop: runner, relay, budgets, per-card pipelines (piece 4)

**Files:**
- Create: `lib/relay.mjs`, `lib/loop.mjs`, `bin/temper-loop`, `skills/card/SKILL.md`, `test/relay.test.mjs`, `test/loop.test.mjs`

**Interfaces:**
- Consumes:
  - Task 1's `createClient`, `createBoard`, Board methods, `appendEvent` and `eventLogPath`.
  - Task 2's `bin/temper-settings` and `shims/`.
  - Task 3's `fake-bin.mjs`, `git-fixture.mjs` and `defaultBranch`.
- Produces:
  - `parseStreamLine(jsonText, cardNumber) -> {lines: string[], usage?: {input_tokens, output_tokens}, done?: {exitOk: boolean}}`.
    - `lines` are the assistant text lines matching `^[a-z][\w-]*: .+ — .+$`, each prefixed `#<n> `.
    - `usage` comes from the `result` event.
    - Non-JSON input gives `{lines: []}`.
  - `runLoop(opts) -> Promise<void>` and `runCycle(opts) -> Promise<'idle'|'waiting'|'ran'|'landed'|'paused'|'finished'>`. The options are:
    - `board`
    - `projectId`
    - `loopFolder`
    - `originPath`
    - `settingsPath`
    - `claude = 'claude'`
    - `pluginDir`
    - `env`
    - `home`
    - `land`, Task 5's `landCard`, injected (a stub until then)
    - `limits = {stallMs: 1_200_000, hardMs: 3_600_000, fixRounds: 3}`
    - `pollMs = () => 30_000 + random(30_000)`
    - `now`
    - `sleep`
  - **One cycle:**
    1. **Paused:** post `auto: paused — Paused label on the Initiative` once per pause, and return `'paused'`.
    2. **Loop folder dirty, or off the default branch:** post `auto: waiting — main checkout has uncommitted changes` (or `… is not on <b>`) once per wait, and return `'waiting'`. Untracked paths under `.claude/worktrees/` don't count.
    3. **A card labelled `ready-to-land`:** `await land(card)`, and return `'landed'`.
    4. **Follow-ups:** for each hand-written comment (no marker) on a Done card that hasn't been handled yet, create a Backlog card linked to the original, and note the comment id in `state.json`.
    5. **Otherwise,** `board.nextCard()`:
       - **No card,** with every epic Done and the Initiative not yet `wrapped`: run the wrap-up session, move the Initiative to Done, and return `'finished'`.
       - **No card** in any other case: return `'idle'`.
       - **A card:**
         - If it's In Progress, it was interrupted. In its worktree, run `git reset --hard` and `git clean -fd`, and post `#n auto: resume — discarded uncommitted changes, redoing from <short sha>`.
         - Spawn `claude -p "/temper:card <ticket>" --settings <settingsPath> --permission-mode bypassPermissions --output-format stream-json --verbose --plugin-dir <pluginDir>`, `detached: true`, cwd `loopFolder`.
         - Its environment: `PATH=<plugin>/shims:<PATH>`, `TEMPER_ORIGIN`, `TEMPER_KANEO_URL`, `TEMPER_KANEO_TOKEN`, `TEMPER_KANEO_PROJECT` and `TEMPER_CARD`. If Task 2 recorded the dontAsk fallback, the mode follows it.
  - **While the card session runs:**
    - Each line of its stdout goes through `parseStreamLine`, and the lines are appended to `events.log`.
    - **Progress** is any of: a change of HEAD in the card's worktree, a change of the card's column (polled with `getCard`), or a relayed line whose step is `fixes`.
    - **Fix rounds** are the observed moves from In Review or Testing into In Progress, and failed lands. They're persisted in `~/.claude/temper-auto/<project>/cards/<ticket>.json` as `{fixRounds, startedAt, elapsedMs, tokens}`.
    - **Ending a card:** on a stall, the hard limit or the 4th fix round, kill the process group (SIGTERM, then SIGKILL 10 s later). A non-zero exit without a `result` event ends the card too.
      1. Move the card to Blocked, with the comment `Needs you: budget exceeded — <stall 20 min | hard limit 1 h | 4th fix round>. Got to: <last relayed line>` (or `Needs you: card session exited <code>. Got to: …`).
      2. Post `#n auto: blocked — <same reason>`.
    - **Always:** comment `Duration <m> min, tokens in <i> / out <o>`.
  - **Heartbeat:** at most every 5 min, the Initiative's description line `Heartbeat: <ISO time> — <ticket or idle>` is replaced in place.
  - `bin/temper-loop --project <id> --loop-folder <dir> --origin <bare> --settings <file> [--plugin-dir <dir>]`.
    - `--plugin-dir` defaults to the plugin root.
    - It wires `land` to Task 5's `landCard` once that exists. Until then a stub posts `auto: land — not built yet`.
    - It exits 0 when the Initiative is Done.
    - It exits 1 after posting `auto: stopped — <message>`.

- [ ] **Step 1: Write the failing tests** in `test/relay.test.mjs`:
  - an assistant message `check: gates — pass (41s)` gives `#12 check: gates — pass (41s)`;
  - prose mixed with two progress lines gives only the two;
  - a result event gives `usage`;
  - malformed JSON gives no lines.
- [ ] **Step 2: Write the failing tests** in `test/loop.test.mjs`. They use the fake Kaneo, a real bare repo plus loop clone from `git-fixture.mjs`, a fake `claude` driven by `FAKE_CLAUDE_SCRIPT` actions (`emit`, `commit`, `move`, `label`, `sleep`, `exit`, `result`), a stub `land` that records its calls, and `limits` and `sleep` shrunk to milliseconds.
  - `relays progress lines with the card prefix into events.log`
  - `picks cards in blocks order`
  - `waits while the loop folder is dirty and does not block the card`
  - `untracked .claude/worktrees does not count as dirty`
  - `pauses on the Paused label`
  - `lands a card labelled ready-to-land before picking the next`
  - `stall limit sends the card to Blocked with Needs you`
  - `hard limit sends the card to Blocked`
  - `fourth fix round sends the card to Blocked`
  - `crash without result is Blocked with the exit code`
  - `resume discards uncommitted changes in the card worktree`
  - `records duration and tokens on the card`
  - `an epic in Testing holds up only cards it blocks`
  - `wrap-up runs once every epic is Done and leaves gaps in Backlog`
  - `a hand-written comment on a Done card becomes one Backlog follow-up`
  - `card session gets the gh shim first on PATH and TEMPER_ORIGIN`
  - `the token never appears in events.log, the settings file or the fake board's request bodies`
  - `passes the token to the card session only through its environment`. The fake `claude` records its argv and env.
- [ ] **Step 3: Run** the tests. Expected: FAIL.
- [ ] **Step 4: Implement** `lib/relay.mjs`, `lib/loop.mjs` and `bin/temper-loop`. If Task 2's live check 8 found that background commands survive the session, also add the pid file and SIGTERM/SIGHUP handling, and fix up Task 3's `auto.md` to stop it.
- [ ] **Step 5: Write `skills/card/SKILL.md`.**
  - **Frontmatter:** `name: card`, and a `description` saying it builds one board card unattended and is loaded by `/temper:card <ticket>` from the loop.
  - **The unattended rule,** verbatim at the top: *You are unattended. Nobody will answer a question. Where a loaded skill asks the user, take the option it leads with, record it as a ruling, and carry on. Hard-to-undo calls become a Spike card that blocks this one; move this card to Blocked with "Needs you:" if no Spike can settle it.*
  - **Plain-git rules:**
    - Never push, and never load `temper:finish`, which opens a GitHub PR.
    - `gh` answers only the default-branch query.
    - The slug is `<ticket>-<title words>`, at most 40 characters. When `start` asks *Change it?*, the answer is no.
  - **Story and Improvement:**
    1. `temper:start` (`feat`).
    2. Write the card body to `.scratch/<slug>/spec.md`.
    3. `superpowers:writing-plans` writes `plan.md` and appends temper's "Handing back" section, which here hands back to this skill.
    4. Rewrite the card's task checklist from the plan, and add a Decisions line for any change.
    5. Move the card to In Progress.
    6. `superpowers:subagent-driven-development`. After each task's commit, tick `- [x] <task> (<short sha>)`.
    7. Move the card to In Review.
    8. `temper:check`: mode `build`, intent `spec.md`, quality seat no.
    9. Testing.
    10. Finish-equivalent.
  - **Bug:**
    1. `temper:start` (`fix`).
    2. `superpowers:systematic-debugging`, with the root cause on the card.
    3. A regression test that fails, then the fix.
    4. `check`.
    5. Testing.
    6. Finish-equivalent.
  - **Chore:**
    1. `temper:start` (`refactor`).
    2. `temper:baseline`.
    3. `temper:reshape`.
    4. `check`, with the baseline.
    5. Testing.
    6. Finish-equivalent.
  - **Spike:**
    1. `mattpocock-skills:research`.
    2. The finding and decision go on the card.
    3. Update the affected cards, but only those in Backlog or Ready.
    4. Move the card to Done. There's no branch.
  - **Epic in Testing:**
    1. `start` (`feat`).
    2. The whole-flow e2e tests, in their own commit.
    3. `check`.
    4. A live throwaway run of the whole flow, with its log on the epic.
    5. Finish-equivalent. If no new tests were needed, log the run, move the epic to Done, and remove the empty worktree.
    6. A bug found becomes a Bug card that blocks the epic. Move the epic to In Progress, which counts as a fix round.
  - **Initiative (wrap-up):**
    1. Write a wrap-up section: built, decisions, gaps. In `temper-remote` mode (the `Origin:` line differs from the user's folder's `origin`), it ends with the line `To fetch the results into your own folder: git pull temper main` (using the real default branch).
    2. Create a Backlog card for each gap, never in Ready.
    3. The wrap-up says the gaps are waiting for the user's "go".
    4. Label the Initiative `wrapped`.
  - **Testing step:**
    1. Move the card to Testing.
    2. Run the e2e suite.
    3. `docker compose up -d --build`.
    4. Exercise every acceptance criterion like a user would, then try to break it.
    5. `docker compose down -v`.
    6. Post the log as a `Live test log` comment.
    7. Any finding gets a fix plus a committed regression test: move the card to In Progress, which is a fix round, and go back through `check`.
  - **Finish-equivalent** (replaces `finish`, no PR):
    1. `git rm -r .scratch/<slug>` and commit, following the Commits field.
    2. Run every gate again; a red gate is a fix round.
    3. Write the card's **Review record** section: what changed (≤4 bullets), why, decisions/rulings, how it was checked (gates, review seats, live-test summary), what wasn't checked, and the branch name.
    4. `card-label ready-to-land`.
    5. Post `card: done — ready to land`.
  - **The Definition of Done** for a Story is copied from the spec. That includes ≥90% changed-line coverage, measured with the project's tool and stated on the card.
  - **Milestones only** go to the card. Progress lines go to the session output only, in temper's progress shape.
- [ ] **Step 6: Run** the gates. Commit: `git commit -m "add the card loop: one fresh session per card, relayed progress, budgets"`.

### Task 5: Land as runner code, README and version (piece 5)

**Files:**
- Create: `lib/land.mjs`, `test/land.test.mjs`
- Modify:
  - `bin/temper-loop`, to wire `landCard` in place of the stub. This is part of this piece's commit, because Task 4 shipped the stub.
  - `README.md`: add a `/temper:auto` section, and list Node 22+ under Requirements, needed only for `/temper:auto`.
  - `.claude-plugin/plugin.json`: `"version": "0.9.0"`.

**Interfaces:**
- Consumes:
  - Task 1's Board.
  - Task 2's `runSandboxed`, through `bin/temper-gates`.
  - Task 3's `publish` and `defaultBranch`.
- Produces: `landCard({card, board, loopFolder, originPath, home, events}) -> Promise<{ok: true, mergeSha} | {ok: false, reason}>`.
  1. Find the card's branch: the `git branch --list` entry containing the ticket.
  2. `git worktree remove` the card's worktree, keeping the branch.
  3. `git fetch origin`.
  4. `git worktree add <home>/.claude/temper-auto/<project>/land/<ticket> <branch>`.
  5. `git rebase origin/<default>`. On a conflict: `git rebase --abort`, and the reason is `rebase conflict with <default>`.
  6. `temper-gates --cwd <scratch> --origin <originPath> --loop-folder <loopFolder>`. A red gate is `gate failed: <cmd>`. Exit 3 is `no sandbox for gates`, and that one sends the card to Blocked (`Needs you: no sandbox for gates`) instead of a fix round.
  7. `git checkout --detach origin/<default>`, `git merge --squash <branch>`, then `git commit -m "<card title> (<ticket>)" -m "<review summary from the card>"`.
  8. `publish({mainCommit: HEAD, branch})`.
  9. In the loop folder, if it's clean and on the default branch, `git merge --ff-only origin/<default>`.
  10. Remove the scratch worktree.
  11. Unlabel `ready-to-land`, move the card to Done, and append to its review record: `Merged as <short sha>`, `git log <default>..<branch>`, and `git diff <default>...<branch>`.
  12. Roll-up: when every `subtask` child of the parent epic is Done, move the epic to Testing.
  13. Post `#n land: merged — <short sha> on <default>`.

  On `ok: false`, unlabel `ready-to-land`, move the card to In Progress with the comment `Land failed: <reason>`, count a fix round, and leave `main` untouched.

- [ ] **Step 1: Write the failing tests** in `test/land.test.mjs`. They use a real bare repo and loop clone, the fake Kaneo, and a card branch with two task commits.
  - `merges a ready card`.
    - The bare repo's `main` gains exactly one commit, titled `<title> (<ticket>)`.
    - The branch exists on the bare repo with both task commits.
    - The card is in Done without `ready-to-land`.
    - The review record holds the merge SHA and both review commands.
  - `a red gate sends the card back and leaves main unchanged`. With `Gates: false`, the bare repo's `main` is unchanged, the card is In Progress with `Land failed: gate failed: false`, and the fix round is counted.
  - `a rebase conflict sends the card back`.
  - `the runner runs gates sandboxed`. With `Gates: touch <bare>/hacked`, the land fails, the file is absent, and `main` is unchanged.
  - `an existing GitHub remote is untouched by a full land`. This is the Task 3 fixture: `refsOf(stand-in)` is byte-identical after the land.
  - `rolls the epic up to Testing when its last story lands`.
  - `fast-forwards a clean loop folder and leaves a dirty one alone`.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement** `lib/land.mjs`, and wire it into `bin/temper-loop`.
- [ ] **Step 4: README.**
  - A `/temper:auto` section covering:
    - what it does;
    - plain-git mode (the bare repo, the kept branches, the review records, the `temper` remote for existing repos with a remote);
    - the board columns;
    - the "go";
    - what runs unattended;
    - the guardrails' three layers;
    - budgets;
    - pausing and resuming;
    - the `Board:` and `Origin:` lines;
    - credentials asked every session and never stored;
    - Kaneo.
  - A Requirements line: Node 22 or newer, for `/temper:auto` only.
- [ ] **Step 5:** Bump `plugin.json` to `0.9.0`.
- [ ] **Step 6: Run** the gates, including the R3 test. Commit: `git commit -m "add landing as runner code, document /temper:auto, bump to 0.9.0"`.

### Task 6: Live verification against the user's Kaneo (controller, no subagent)

The controller runs this task in the main session, because it needs the user's Kaneo URL and token.

- [ ] **Step 1:** Ask the user for the Kaneo URL and token. Use them only as an environment prefix.
- [ ] **Step 2:** Record each answer in `live-checks.md`:
  - **Columns:** create a scratch project, then `columns-ensure`. Can columns be created through the API on this instance?
  - **MCP:** what `npx -y @kaneo/mcp` lists as tools, with `KANEO_API_URL` and `KANEO_API_KEY`. In particular, whether it covers relations and columns.
  - **Webhooks:** what one sends. Configure the generic webhook against a local `node:http` listener (`KANEO_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS` permitting), move a card, and record the payload.
  - **`next`:** whether `next` works on the real board.
  - **Rate limit:** whether headers are present on a 429.

  Then delete the scratch project.
- [ ] **Step 3:** Fix any adapter mismatch as a `--fixup` of Task 1's commit, with a test that pins the real shape.

### Task 7: End-to-end proof, fully local (controller, with the user)

- [ ] **Step 1:** Ask the user to open a new terminal in `~/Developer` and run `claude --plugin-dir <this worktree>`, then `/temper:auto "a tiny HTTP service with one endpoint, GET /health returning {\"ok\":true}"`.
- [ ] **Step 2:** The user grills and gives the "go" with the defaults. `/temper:auto` creates `~/git/temper-auto-demo.git` and `~/Developer/temper-auto-demo`, renames the board, and runs Foundations: the gates Chore first, then the story. No GitHub is involved.
- [ ] **Step 3:** Follow `events.log`. Record in `live-checks.md`:
  - the grill-to-merge timeline;
  - each card's duration and tokens;
  - the squash commits on the bare repo's `main` (`git --git-dir ~/git/temper-auto-demo.git log --oneline main`);
  - the kept branches;
  - any Blocked cards.

  Fix what breaks as fixups to the owning piece, with a regression test.
- [ ] **Step 4:** The proof is done when at least one Story has been squash-merged by the runner onto the bare repo's `main`, its card is in Done with its review record, and its branch is kept. The PR description shows the run.
