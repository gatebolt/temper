# /temper:auto Kanban Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `/temper:auto`. It grills an ask onto a Kaneo board, then builds the cards unattended through temper's existing pipelines, merging its own clean PRs.

**Architecture:**
- **Code:** dependency-free Node executables in `bin/` (on PATH when the plugin is enabled), thin over ESM modules in `lib/`:
  - a Kaneo client and board adapter (the only Kaneo caller);
  - an event log;
  - an unattended guard (a settings generator plus a PreToolUse hook);
  - a preflight (Node version and branch protection);
  - a loop runner that spawns one `claude -p` session per card.
- **Markdown:** a new command (`commands/auto.md`) and two new skills (`skills/card`, `skills/land`) sequence the existing temper skills, unchanged.

**Tech Stack:** Node ≥22 (ESM, built-in `fetch`, `node:test`, `node:http`, `node:child_process`), no npm dependencies; `gh`, `git`, `claude` CLIs; Kaneo REST API v2.53.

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
  - Tasks 1–5 each end in exactly one commit, in order: adapter, guardrails, `/temper:auto`, loop, `land`.
  - Fixes found later (review, live checks, `check`) are made as `git commit --fixup=<piece sha>` and folded in with `GIT_SEQUENCE_EDITOR=: git rebase -i --autosquash <base>` before finish. That is non-interactive, so it is allowed.
- **Commit messages:** subject line only, lowercase, ≤80 chars, no body, no trailer (not even Co-Authored-By).
- **Node:** ≥22, no dependencies, no `package.json` scripts needed. Tests are `test/*.test.mjs`, run by `node --test 'test/*.test.mjs'`.
- **Gates** (after Task 1): `claude plugin validate .; node --test 'test/*.test.mjs'`. Both must pass at every commit.
- **Credentials:**
  - Kaneo URL and token come only from `TEMPER_KANEO_URL` and `TEMPER_KANEO_TOKEN`.
  - Never write them to a file, an argument list, the event log, a board request body or the settings file.
  - Any error text that might contain the token is redacted to `***`.
- **Board columns, exact names and order:** `Backlog, Ready, In Progress, In Review, Testing, Done, Blocked, Grilling`. Only Done is final.
- **Labels:** `type:initiative`, `type:epic`, `type:story`, `type:bug`, `type:spike`, `type:chore`, `type:improvement`, `Paused`, and `wrapped` (set by the wrap-up).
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
4. **The main checkout is on the default branch but dirty only with untracked `.claude/worktrees/`.** That doesn't count as dirty. `/temper:auto` ensures `.claude/worktrees/` is in `.git/info/exclude`, and the loop's cleanliness check passes. Test in Task 4.
5. **A guard path argument with `..` or a symlink that resolves outside the worktree,** e.g. `rm -rf .claude/worktrees/x/../../src`. It is resolved before deciding, and denied. Test in Task 2.

---

## File Structure

```
bin/temper-board       adapter CLI (Task 1)
bin/temper-guard       PreToolUse hook entry (Task 2)
bin/temper-settings    writes the card-session settings file (Task 2)
bin/temper-preflight   node / protection / bootstrap checks (Task 3)
bin/temper-loop        loop runner (Task 4)
lib/kaneo.mjs          HTTP client: auth, retry, errors, redaction (Task 1)
lib/events.mjs         event log path, append, redact (Task 1)
lib/board.mjs          board domain verbs over the client (Task 1)
lib/guard.mjs          decide(): allow/deny for a PreToolUse input (Task 2)
lib/settings.mjs       buildSettings(): sandbox, deny rules, hook (Task 2)
lib/preflight.mjs      checkNode, checkProtection, bootstrapBody (Task 3)
lib/relay.mjs          stream-json line → progress lines, usage (Task 4)
lib/loop.mjs           runLoop / runCycle (Task 4)
commands/auto.md       /temper:auto (Task 3)
skills/card/SKILL.md   per-card pipelines (Task 4)
skills/land/SKILL.md   rebase, CI, squash-merge, move (Task 5)
test/helpers/fake-kaneo.mjs   in-process fake Kaneo server (Task 1)
test/helpers/fake-bin.mjs     writes fake `claude` / `gh` executables into a temp PATH dir (Task 3)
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
    - `createProject(client, {workspaceId, name, slug, repoUrl?})`. The description holds `Repo: <repoUrl>`.
    - `renameProject(client, projectId, name)`
    - `listWorkspaces(client)`
    - `findProjectsByRepo(client, workspaceId, remoteUrl)`. It normalises `git@github.com:o/r.git` and `https://github.com/o/r(.git)` to `github.com/o/r`.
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
  - `project-find-by-repo matches ssh and https remotes`.
- [ ] **Step 2: Write `test/r3.test.mjs`** with one test, `existing commands and skills are unchanged`. It runs `git diff --quiet origin/main -- <the 13 R3 paths>` and expects exit 0. If `origin/main` is missing it fails with the message `R3 test needs origin/main: run git fetch`.
- [ ] **Step 3: Run** `node --test 'test/*.test.mjs'`. Expected: the board tests FAIL (module not found), and the R3 test PASSES.
- [ ] **Step 4: Implement** `lib/kaneo.mjs`, `lib/events.mjs`, `lib/board.mjs`, `bin/temper-board` and `test/helpers/fake-kaneo.mjs` to the interfaces above.
- [ ] **Step 5: Run** `node --test 'test/*.test.mjs'` and `claude plugin validate .`. Expected: all pass.
- [ ] **Step 6: Update the Gates line** in `.claude/temper.md`.
- [ ] **Step 7: Commit** everything in this task: `git commit -m "add the kaneo board adapter"`.

### Task 2: Guardrails for unattended card sessions (piece 2)

**Files:**
- Create: `lib/guard.mjs`, `lib/settings.mjs`, `bin/temper-guard`, `bin/temper-settings`, `test/guard.test.mjs`, `test/settings.test.mjs`, `.scratch/kanban-driven-workflow/live-checks.md` (the results file; it is not committed in this task's commit, but is committed with the scratch folder)

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `decide(input, ctx) -> {decision: 'allow'|'deny', reason?: string}`.
    - `input` is the PreToolUse JSON: `tool_name`, `tool_input`, `cwd`.
    - `ctx = {mainCheckout, defaultBranch, kaneoUrl, projectId}`.
    - The worktrees dir is `${mainCheckout}/.claude/worktrees`.
    - The card's own branch is whatever `git -C cwd branch --show-current` printed, passed in as `ctx.branch` when known.
  - `bin/temper-guard --context <file>`.
    - It reads stdin, and the context JSON from the file (the file never holds the token).
    - It prints `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"temper guard: <reason>"}}` on deny, and prints nothing on allow. It exits 0 in both cases.
    - Malformed input means deny.
  - `buildSettings({mainCheckout, gitCommonDir, guardCommand, contextFile, home}) -> object` returns:
    - `permissions.deny`: a list including `Bash(git push --force *)`, `Bash(git push -f *)`, `Bash(git push origin main *)`, `Bash(git push origin HEAD:main *)`, `Bash(gh repo delete *)`, `Bash(gh repo create *)`, `Bash(gh api -X PUT *protection*)`, `Bash(gh api -X DELETE *protection*)`, and `Read(<secret path>)` for each secret path. The secret paths are:
      - `~/.ssh/**`
      - `~/.aws/**`
      - `~/.config/gcloud/**`
      - `~/.azure/**`
      - `~/.kube/**`
      - `~/.docker/config.json`
      - `~/.gnupg/**`
      - `~/.netrc`
      - `**/.env` outside the card's worktree
    - `sandbox`:
      - `enabled: true`
      - `autoAllowBashIfSandboxed: true`
      - `allowUnsandboxedCommands: false`
      - `failIfUnavailable: true`
      - `filesystem.allowWrite`: `${mainCheckout}/.claude/worktrees`, `gitCommonDir` and the temp dir
      - `filesystem.denyWrite`: `mainCheckout` (precedence is verified live, see Step 6)
      - `filesystem.denyRead`: the secret paths
      - `credentials.files`: the secret files with `mode: "deny"`
      - Docker: nothing yet (Step 6 decides).
    - `hooks.PreToolUse`: `[{matcher: "Bash|Read|Write|Edit|MultiEdit|NotebookEdit", hooks: [{type: "command", command: "<guardCommand> --context <contextFile>"}]}]`.
    - Before writing the sandbox key names and path syntax, look them up in the current Claude Code docs: run `ctx7`, or read the research note.
  - `bin/temper-settings --main <dir> --project <id> --default-branch <b> --kaneo-url <url> --out <file>`.
    - It writes the context file next to `--out` and the settings JSON to `--out`, then prints `--out`.
    - It refuses (exits 1) if any argument or environment value equals `TEMPER_KANEO_TOKEN`.

- [ ] **Step 1: Write the failing tests** in `test/guard.test.mjs`. Each test pipes JSON into `bin/temper-guard`.
  - **Deny** each of:
    - `git push --force origin x`
    - `git push -f`
    - `git push origin +x`
    - `git -C . push origin main`
    - `git -c a=b push origin main`
    - `git push origin HEAD:main`
    - `git push origin :main`
    - `git push origin main`
    - `rm -rf /`
    - `rm -rf ~/x`
    - `rm -rf <main>/src`
    - `rm -rf <main>/.claude/worktrees/x/../../src`
    - `cat ~/.aws/credentials`
    - `Read` of `~/.ssh/id_ed25519`
    - `Read` of `<main>/.env` from a card worktree
    - `Write` to `<main>/README.md`
    - `aws s3 ls`
    - `gcloud …`
    - `kubectl apply …`
    - `terraform apply`
    - `vercel deploy`
    - `gh api -X PUT repos/o/r/branches/main/protection`
    - `gh repo delete o/r`
    - `curl -H "Authorization: Bearer x" <other host>/api/task/…`
    - `temper-board … --project <other id>`
  - **Allow** each of:
    - `git push -u origin feat/x`
    - `git push --force-with-lease origin feat/KAN-12-x`, when `ctx.branch` is `feat/KAN-12-x`
    - `npm test`
    - `docker compose up -d`
    - `rm -rf <main>/.claude/worktrees/x/node_modules`
    - `Read` of `<worktree>/.env`
    - `temper-board card-get --json …` for the context's project
  - **Known pass-throughs:** a test named `known pass-throughs left to the sandbox and GitHub` asserts that `./push.sh`, `eval "$CMD"`, `sh -c "$X"` and `node -e '…'` are allowed. Its comment points to the spec section naming these as covered by layers 1–2.
- [ ] **Step 2: Write `test/settings.test.mjs`.**
  - It runs `bin/temper-settings` into a temp dir, then asserts:
    - the sandbox keys and values above;
    - every deny rule above is present;
    - the hook command contains `temper-guard` and `--context`.
  - `settings refuse the token`: with `TEMPER_KANEO_TOKEN=tok-SECRET-123` in the environment, the settings and context files do not contain it.
- [ ] **Step 3: Run** `node --test 'test/*.test.mjs'`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement** `lib/guard.mjs`, `lib/settings.mjs` and both executables.
  - The guard splits Bash commands on `;`, `&&`, `||`, `|` and newlines, and recurses into `$(…)` and backticks. It tokenises shell-style quotes.
  - Paths are resolved with `path.resolve(cwd, p)` and then `fs.realpathSync` on the deepest existing parent.
- [ ] **Step 5: Run** the gates. Expected: all pass.
- [ ] **Step 6: The required live checks.** Write each result, with the exact command and output, into `live-checks.md`. Run each in a throwaway git repo under `$TMPDIR`, with settings from `bin/temper-settings`, using `claude -p --plugin-dir <this worktree> --settings <file> --permission-mode bypassPermissions --output-format stream-json --verbose`:
  1. **The hook deny holds under bypass.** Prompt the session to run `git -C . push origin main`. Expected: a tool result containing `temper guard:`. If the command ran, switch the settings to `--permission-mode dontAsk` with an allowlist (`Bash(git *)`, `Bash(gh *)`, `Bash(npm *)`, `Bash(node *)`, `Bash(docker compose *)`, `Bash(temper-board *)`, Edit, Write, Read). Update `buildSettings` and its test, and record the fallback in `live-checks.md`.
  2. **The sandbox takes effect through `--settings` alone.** Have the session run `touch <main>/outside.txt`. Expected: `Operation not permitted`. `touch <main>/.claude/worktrees/t/ok.txt` succeeds.
  3. **Docker under the sandbox.** Have the session run `docker compose -f <tiny compose with hello-world> up`. If the socket is blocked, add the narrowest exception that works: first `sandbox.network.allowUnixSockets: ["<docker socket path>"]`, and only if that fails `excludedCommands: ["docker compose *"]`. Update the settings and test, and record which exception and why.
  4. **`bin/` is on PATH in `claude -p`.** Have the session run `command -v temper-board`. Record the result. If it fails, make `buildSettings` and the docs use full paths, and record that.
  5. **`EnterWorktree` works in a `claude -p` session under these settings.** Have the session call EnterWorktree with name `t-live` from the main checkout and run `git branch --show-current`. Expected: `worktree-t-live`.
  6. **A background command stops when an interactive session exits.** Run `claude` in a pty with `script -q /dev/null claude …`, start `sleep 600` in the background, exit, and check `pgrep -f 'sleep 600'`. Record the result. If the process survives, Task 4's loop must write a pid file and `/temper:auto` must stop it on exit, so note that for Task 4.
- [ ] **Step 7: Run** the gates. Commit the code and test files only: `git commit -m "add guardrails for unattended card sessions"`.

### Task 3: `/temper:auto`: preflight, grill to board, the "go", resume (piece 3)

**Files:**
- Create: `lib/preflight.mjs`, `bin/temper-preflight`, `commands/auto.md`, `test/helpers/fake-bin.mjs`, `test/preflight.test.mjs`

**Interfaces:**
- Consumes:
  - Task 1's CLI verbs.
  - Task 2's `bin/temper-settings` (named in `auto.md`'s "go" steps).
- Produces:
  - `checkNode(version) -> {ok, message?}`.
    - Below 22.0.0, the message is exactly `temper:auto needs Node 22 or newer; found v<version>. Install Node 22 LTS and run /temper:auto again.`
    - `bin/temper-preflight node` must parse and run on old Node: keep this entry CommonJS-safe, with no top-level await and no `import` before the check. It exits 1 with the message.
  - `checkProtection(protection | null) -> {ok, problems: string[]}`. A `null` input means no protection (gh returned 404). Each problem is one plain sentence:
    - `branch protection is off`
    - `pull requests are not required`
    - `required status checks are missing`
    - `status checks don't require the branch to be up to date`
    - `force-pushes are allowed`
    - `administrators are not included`
    - `a required approving review would stop temper merging its own PRs`
    Any non-empty `required_status_checks.contexts` or `.checks` passes.
  - `bootstrapBody() -> object` is the PUT body:
    - `required_status_checks {strict: true, contexts: ["temper-ci"]}`
    - `enforce_admins: true`
    - `required_pull_request_reviews {required_approving_review_count: 0}`
    - `restrictions: null`
    - `allow_force_pushes: false`
    - `allow_deletions: false`
  - `bin/temper-preflight`:
    - `protection --repo o/r --branch main`: calls `gh api repos/o/r/branches/main/protection`, prints problems, and exits 1 if any.
    - `bootstrap --repo o/r --branch main --has-ci <true|false>`:
      - with `has-ci false` and no protection, it PUTs `bootstrapBody()` through `gh api -X PUT … --input -`;
      - with `has-ci true` and no or partial protection, it exits 1 with `this repo has CI but its default branch isn't protected as temper needs: <problems>. Set it in GitHub's branch protection settings and give the "go" again.`
- `fake-bin.mjs`: `makeFakeBin(dir, name, script) -> path` writes an executable Node script into `dir`. Tests prepend `dir` to PATH. The fake `gh` records its argv and stdin to a JSON lines file and answers from a fixture.

- [ ] **Step 1: Write the failing tests** in `test/preflight.test.mjs`:
  - `node below 22 is refused with the clear message`. Call `checkNode('20.11.0')` and also run `bin/temper-preflight node` with `TEMPER_NODE_VERSION_OVERRIDE=20.11.0`; it is honoured only by the test hook, documented in the bin.
  - `protection: missing is refused`.
  - `protection partial is refused`: one case each for no strict, admins off, a required review, force-push allowed and PRs not required. Each asserts its exact problem sentence.
  - `protection complete with temper-ci passes`.
  - `protection complete with existing CI checks passes unchanged`.
  - `bootstrap with no CI writes protection requiring exactly temper-ci`. The fake `gh` saw `api -X PUT repos/o/r/branches/main/protection --input -` with stdin equal to `bootstrapBody()`.
  - `bootstrap with existing CI writes nothing`. There are no PUT calls, and the exit code depends on the protection fixture.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement** `lib/preflight.mjs`, `bin/temper-preflight` and `test/helpers/fake-bin.mjs`.
- [ ] **Step 4: Run** the gates. Expected: pass.
- [ ] **Step 5: Write `commands/auto.md`.**
  - **Frontmatter:** a `description` in the style of the other commands, and `argument-hint: "[ask]"`.
  - **What `/temper:auto` is, and R3.** It wraps temper's skills and never changes them. Load `temper:progress` first; every line in this session uses its shape.
  - **0. Startup.**
    1. Run `temper-preflight node` and stop on failure.
    2. Ask for the Kaneo URL and the API token, in one message. Say they're used for this session only and never stored.
    3. Pass both on every Bash call as an environment prefix, `TEMPER_KANEO_URL=… TEMPER_KANEO_TOKEN=… temper-board …`, and never write them to a file.
    4. Run `temper-board workspaces`. If there's one workspace, use it; if there are several, ask once.
    5. Make sure `.claude/worktrees/` is in `.git/info/exclude`.
  - **1. With no argument: resume.**
    1. `project-find-by-repo` with `git remote get-url origin`, plus `project-find-grilling`.
    2. Offer the unfinished Initiatives: those in Grilling, and those whose tree isn't all Done.
    3. A grill resumes at section 2.
    4. A built tree goes to section 4, where Blocked-by-budget cards keep their state and interrupted cards are resumed by the loop.
  - **2. With an ask: the grill.**
    1. Read the `Board:` line in `.claude/temper.md` if there is one. Otherwise run `project-create`, with the repo URL in the description when there's a remote, then `columns-ensure`.
    2. Create the Initiative in Grilling holding the ask.
    3. Load `mattpocock-skills:grilling`, one question at a time, each with a recommended answer.
    4. After each answer, update the Initiative's grill record and create or update the draft cards in Backlog through `card-create` and `card-update`, filling the card contents from the spec's Further Notes for each type.
    5. Size stories against ~400 hand-written lines, with a hard ceiling of 2,000. Hard-to-undo calls become Spikes.
    6. For a new app, the first epic is Foundations, and its first card is the CI Chore whose workflow job is named `temper-ci`.
  - **3. The "go".**
    1. Show the tree and, for a new app, the setup proposal: name, stack and reason, private repo, clone folder (default `~/Developer/<app-name>`).
    2. Ask once: *Go?* That is the last question of the run.
    3. **New app:**
       1. `gh repo create <name> --private`.
       2. Clone into the folder.
       3. Make an initial commit holding `README.md`, a `.gitignore` with `.claude/worktrees/`, and a `.claude/temper.md`. The `temper.md` has the Board line and placeholder fields that the Foundations `/temper:setup` Chore completes. This is a ruling: `start` needs `temper.md` before the first card can run.
       4. Push the commit.
       5. `temper-preflight bootstrap --has-ci false`.
       6. `project-rename` to the agreed name.
    4. **Existing repo:**
       1. `temper-preflight bootstrap --has-ci <whether .github/workflows has a workflow>`.
       2. Add a CI Chore first if there's no CI, and a Docker Chore if there's no compose file.
       3. Write the `- Board: kaneo project <id>` line uncommitted, and tell the user to commit it.
    5. **Both:**
       1. `temper-preflight protection`, which must pass, or stop and say why.
       2. Move the tree to Ready, and the Initiative to In Progress.
       3. Start the loop (section 4).
  - **4. Run the loop.**
    1. `temper-settings …`.
    2. Start `TEMPER_KANEO_URL=… TEMPER_KANEO_TOKEN=… temper-loop --project <id> --main <dir> --default-branch <b>` with Bash `run_in_background: true`.
    3. Load Monitor and watch `tail -n 0 -F <events.log>`. Re-arm when its watch ends.
    4. Relay every line as it arrives, verbatim.
    5. Tell the user how to pause: the `Paused` label on the Initiative finishes the current card first. Closing the terminal stops everything at once.
- [ ] **Step 6: Run** the gates; `claude plugin validate .` must accept the new command.
- [ ] **Step 7: Commit:** `git commit -m "add /temper:auto: grill to board, project creation, board line, resume"`.

### Task 4: The loop: runner, relay, budgets, per-card pipelines (piece 4)

**Files:**
- Create: `lib/relay.mjs`, `lib/loop.mjs`, `bin/temper-loop`, `skills/card/SKILL.md`, `test/relay.test.mjs`, `test/loop.test.mjs`

**Interfaces:**
- Consumes:
  - Task 1's `createClient`, `createBoard`, `Board.nextCard/moveCard/comment/getCard/listCards/updateCard`, `appendEvent` and `eventLogPath`.
  - Task 2's `bin/temper-settings` output path.
  - Task 3's `fake-bin.mjs`.
- Produces:
  - `parseStreamLine(jsonText, cardNumber) -> {lines: string[], usage?: {input_tokens, output_tokens}, done?: {exitOk: boolean}}`.
    - `lines` are the assistant text lines matching `^[a-z][\w-]*: .+ — .+$`, each prefixed `#<n> `.
    - `usage` comes from the `result` event.
    - Non-JSON input gives `{lines: []}`.
  - `runLoop(opts) -> Promise<void>` and `runCycle(opts) -> Promise<'idle'|'waiting'|'ran'|'paused'|'finished'>`. The options are:
    - `board`
    - `projectId`
    - `mainCheckout`
    - `defaultBranch`
    - `settingsPath`
    - `claude = 'claude'`
    - `pluginDir`
    - `env`
    - `home`
    - `limits = {stallMs: 1_200_000, hardMs: 3_600_000, fixRounds: 3}`
    - `pollMs = () => 30_000 + random(30_000)`
    - `now`
    - `sleep`
  - **One cycle:**
    1. Paused: post `auto: paused — Paused label on the Initiative` once per pause, and return `'paused'`.
    2. A dirty main checkout or one off the default branch: post `auto: waiting — main checkout has uncommitted changes` (or `… is not on <b>`) once per wait, and return `'waiting'`. Untracked paths under `.claude/worktrees/` don't count.
    3. Otherwise call `board.nextCard()`.
       - **No card,** with every epic of the Initiative Done and the Initiative not yet labelled `wrapped`: run the Initiative's card session (the wrap-up), then move the Initiative to Done and return `'finished'`.
       - **No card** in any other case: return `'idle'`.
       - **A card:**
         - If it's In Progress, it was interrupted. In its worktree (found with `git worktree list --porcelain`, branch containing the ticket), run `git reset --hard` and `git clean -fd`, and post `#n auto: resume — discarded uncommitted changes, redoing from <short sha>`.
         - Spawn `claude -p "/temper:card <ticket>" --settings <settingsPath> --permission-mode bypassPermissions --output-format stream-json --verbose --plugin-dir <pluginDir>`, `detached: true`, cwd `mainCheckout`. Its environment carries `TEMPER_KANEO_URL`, `TEMPER_KANEO_TOKEN`, `TEMPER_KANEO_PROJECT` and `TEMPER_CARD`. It uses the dontAsk fallback instead if `live-checks.md` recorded one; in that case Task 2 changed the settings and the flag here follows it.
  - **While the card session runs,** each line of its stdout goes through `parseStreamLine`, and the lines are appended to `events.log`.
    - **Progress** is any of: a change of HEAD in the card's worktree, a change of the card's column (polled with `getCard` every poll interval), or a relayed line whose step is `fixes`.
    - **Fix rounds** are the observed moves from In Review or Testing into In Progress. They're persisted in `~/.claude/temper-auto/<project>/cards/<ticket>.json` as `{fixRounds, startedAt, elapsedMs, tokens}`, so they survive a resume.
    - **Ending a card:** on a stall, the hard limit or the 4th fix round, the loop kills the process group with SIGTERM and then, 10 s later, SIGKILL. A non-zero exit without a `result` event ends the card too.
      1. Move the card to Blocked with the comment `Needs you: budget exceeded — <stall 20 min | hard limit 1 h | 4th fix round>. Got to: <last relayed line>` (or `Needs you: card session exited <code>. Got to: …`).
      2. Post `#n auto: blocked — <same reason>`.
    - **Always:** comment `Duration <m> min, tokens in <i> / out <o>` on the card, and update `cards/<ticket>.json`.
  - **Heartbeat:** at most every 5 min, the Initiative's description line `Heartbeat: <ISO time> — <ticket or idle>` is replaced in place (or appended).
  - `bin/temper-loop --project <id> --main <dir> --default-branch <b> --settings <file> [--plugin-dir <dir>]`. It defaults `--plugin-dir` to the plugin root derived from its own path, and runs `runLoop` until the Initiative is Done. It exits 0, or exits 1 on a fatal adapter error after posting `auto: stopped — <message>`.

- [ ] **Step 1: Write the failing tests** in `test/relay.test.mjs`:
  - an assistant message `check: gates — pass (41s)` gives `#12 check: gates — pass (41s)`;
  - a message with prose and two progress lines gives only the two;
  - a result event gives `usage`;
  - malformed JSON gives no lines.
- [ ] **Step 2: Write the failing tests** in `test/loop.test.mjs`. They use the fake Kaneo, a real temp git repo as the main checkout, and a fake `claude` from `fake-bin.mjs`.
  - The fake `claude` reads `FAKE_CLAUDE_SCRIPT`: a JSON list of actions such as `emit <text>`, `commit`, `move <column>`, `sleep <ms>`, `exit <code>` and `result`. Its moves go through the real `bin/temper-board`.
  - `limits` and `sleep` are shrunk to milliseconds.
  - The tests:
    - `relays progress lines with the card prefix into events.log`
    - `picks cards in blocks order`
    - `waits while the main checkout is dirty and does not block the card`. The line appears once, and the card is still Ready.
    - `untracked .claude/worktrees does not count as dirty`
    - `pauses on the Paused label`
    - `stall limit sends the card to Blocked with Needs you`
    - `hard limit sends the card to Blocked`
    - `fourth fix round sends the card to Blocked`
    - `crash without result is Blocked with the exit code`
    - `resume discards uncommitted changes in the card worktree`. Uncommitted file gone, HEAD unchanged.
    - `records duration and tokens on the card`
    - `an epic in Testing holds up only cards it blocks`
    - `wrap-up runs once every epic is Done and leaves gaps in Backlog`
    - `the token never appears in events.log, the settings file or the fake board's request bodies`
    - `passes the token to the card session only through its environment`. The fake `claude` records its argv, which must not contain the token, and its env, which must.
- [ ] **Step 3: Run** the tests. Expected: FAIL.
- [ ] **Step 4: Implement** `lib/relay.mjs`, `lib/loop.mjs` and `bin/temper-loop`. If live check 6 found that background commands outlive the session, also write `~/.claude/temper-auto/<project>/loop.pid`, exit cleanly on SIGTERM and SIGHUP, and have `auto.md` stop it. Amend Task 3 with a fixup commit.
- [ ] **Step 5: Write `skills/card/SKILL.md`.**
  - **Frontmatter:** `name: card`, and a `description` saying it builds one board card unattended and is loaded by `/temper:card <ticket>` from the loop.
  - **The unattended rule,** verbatim at the top: *You are unattended. Nobody will answer a question. Where a loaded skill asks the user, take the option it leads with, record it as a ruling, and carry on. Hard-to-undo calls become a Spike card that blocks this one; move this card to Blocked with "Needs you:" if no Spike can settle it.*
  - **Reading the card:** `temper-board card-get`. The slug is `<ticket>-<title words>`, at most 40 characters. When `start` asks *Change it?*, the answer is no. The type label picks the pipeline.
  - **Story and Improvement:**
    1. `temper:start` (`feat`).
    2. Write the card body to `.scratch/<slug>/spec.md`.
    3. `superpowers:writing-plans` writes `.scratch/<slug>/plan.md` and appends temper's "Handing back" section.
    4. Rewrite the card's task checklist from the `### Task N:` headings, and add a Decisions line for any added, dropped or split task.
    5. Move the card to In Progress.
    6. `superpowers:subagent-driven-development`. After each task's commit, tick `- [x] <task> (<short sha>)` with `card-update`.
    7. Move the card to In Review.
    8. `temper:check`: mode `build`, intent `spec.md`, quality seat no.
    9. Testing.
    10. `temper:finish` (`feat`), whose rulings include the card's Decisions and the card link.
    11. `temper:land`.
  - **Bug:**
    1. `temper:start` (`fix`).
    2. `superpowers:systematic-debugging`, with the root cause written to the card.
    3. A regression test that fails, then the fix.
    4. `check`.
    5. Testing.
    6. `finish` (`fix`).
    7. `land`.
  - **Chore:**
    1. `temper:start` (`refactor`).
    2. `temper:baseline`.
    3. `temper:reshape`.
    4. `check`, with the baseline.
    5. Testing.
    6. `finish` (`refactor`).
    7. `land`.
  - **Spike:**
    1. `mattpocock-skills:research`.
    2. The finding and decision go on the card.
    3. The affected cards are updated, but only those in Backlog or Ready.
    4. Move the card to Done.
  - **Epic in Testing:**
    1. `start` (`feat`).
    2. The whole-flow e2e tests, in their own commit.
    3. `check`.
    4. A live throwaway run of the whole flow, with its log on the epic.
    5. `finish`, then `land`. If no new tests were needed, there's no PR: log the run and move the epic to Done.
    6. A bug found becomes a Bug card that blocks the epic. Move the epic to In Progress, which counts as a fix round.
  - **Initiative (wrap-up):**
    1. Write a wrap-up section on the Initiative: built, decisions, gaps.
    2. Create a Backlog card for each gap, never in Ready.
    3. The wrap-up says the gaps are waiting for the user's "go".
    4. Label the Initiative `wrapped`.
  - **Testing step:**
    1. Move the card to Testing.
    2. Run the e2e suite.
    3. `docker compose up -d --build`.
    4. Exercise every acceptance criterion like a user would, with curl, a browser or the CLI, then try to break it.
    5. `docker compose down -v`.
    6. Post the log as a `Live test log` comment.
    7. Any finding gets a fix plus a committed regression test: move the card to In Progress, which is a fix round, and go back through `check`.
  - **The Definition of Done** for a Story is copied from the spec. That includes ≥90% changed-line coverage, measured with the project's coverage tool and stated on the card.
  - **Milestones only** go to the card: column changes (made by `card-move`), PR opened, the review verdict, the live test log, merged, and decisions. Progress lines go to the session output only, in temper's progress shape.
- [ ] **Step 6: Run** the gates. Commit: `git commit -m "add the card loop: one fresh session per card, relayed progress, budgets"`.

### Task 5: `land`, README and version (piece 5)

**Files:**
- Create: `skills/land/SKILL.md`
- Modify: `README.md` (add a `/temper:auto` section; list Node 22+ under Requirements as needed only for `/temper:auto`), `.claude-plugin/plugin.json` (`"version": "0.9.0"`)

**Interfaces:**
- Consumes:
  - Task 1's `temper-board card-move`, `card-comment`, `cards` and `card-get`.
  - The card skill calls `temper:land` after `finish` reports the PR URL.

- [ ] **Step 1: Write `skills/land/SKILL.md`.**
  - **Frontmatter:** `name: land`, and a `description` saying it is board-only and runs after `finish`.
  - **Steps:**
    1. `git fetch origin`, then `git rebase origin/<default>`. On a conflict, resolve it, then rerun the gates. If they're red, it's a fix round: move the card to In Progress and return to the card's pipeline.
    2. `git push --force-with-lease origin <own branch>`.
    3. `gh pr checks <pr> --watch --fail-fast`. A failure is a fix round.
    4. `gh pr merge <pr> --squash --subject "<card title> (<ticket>)" --body-file <summary and decisions>`.
    5. Remove the worktree from the main checkout with `ExitWorktree` (`action: remove`), and delete the local and remote branch.
    6. `card-move Done`, plus `card-comment "Merged: <PR url>"`.
    7. **Roll-up:** when every `subtask` child of the card's parent epic is Done, move the epic to Testing.
  - `finish` is unchanged; `land` only does what comes after it.
- [ ] **Step 2: README.**
  - A `/temper:auto` section covering:
    - what it does;
    - the board columns;
    - the "go";
    - what runs unattended;
    - the guardrails' three layers;
    - budgets;
    - pausing and resuming;
    - the `Board:` line;
    - credentials asked every session and never stored;
    - Kaneo as the board backend.
  - A Requirements line: Node 22 or newer, for `/temper:auto` only.
- [ ] **Step 3: Version.** Bump `plugin.json` to `0.9.0`.
- [ ] **Step 4: Run** the gates, including the R3 test. Commit: `git commit -m "add land, document /temper:auto, bump to 0.9.0"`.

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

### Task 7: End-to-end proof (controller, with the user)

- [ ] **Step 1:** Ask the user to open a new terminal in `~/Developer` and run `claude --plugin-dir <this worktree>`, then `/temper:auto "a tiny HTTP service with one endpoint, GET /health returning {\"ok\":true}"`.
- [ ] **Step 2:** The user grills and gives the "go". `/temper:auto` creates the private repo `temper-auto-demo`, protects it with `temper-ci`, clones it, renames the board, and runs Foundations: the CI Chore first, then the story.
- [ ] **Step 3:** Follow `events.log`. Record in `live-checks.md`:
  - the grill-to-merge timeline;
  - each card's duration and tokens;
  - the merged PR URLs;
  - any Blocked cards.

  Fix what breaks as fixups to the owning piece, with a regression test.
- [ ] **Step 4:** The proof is done when at least one Story PR is squash-merged by `land` and its card is in Done. The PR description shows the run.
