# /temper:ticket, /temper:project and the watcher — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split creating work (`/temper:ticket`, `/temper:project`) from building it (`temper-watch`, an always-on systemd user service that turns Ready cards into GitHub pull requests), remove plain-git mode, and guard card sessions with CC Safety Net.

**Architecture:** Today's `lib/loop.mjs` becomes `lib/watch.mjs`, a cycle across every Kaneo project that carries a `GitHub:` line. It keeps its own clone per repo. It lands through a new GitHub host (`lib/githost/github.mjs`, the only code that calls `gh` or pushes) and keeps PRs current through `lib/upkeep.mjs`. Card sessions are unchanged in kind (`/temper:card`), but keep their card In Progress, branch from a base the watcher gives, and run under CC Safety Net plus a smaller temper guard split by command family.

**Tech Stack:** Node ≥ 22.21 ESM, `node:test`, git, `gh` 2.x, Kaneo REST API, systemd user units, CC Safety Net 2.9.6.

**Spec:** `.scratch/ticket-project-watcher/spec.md`

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

## Global Constraints

- Commits: subject line only, with no body and no trailer (not even Co-Authored-By); lowercase, at most 80 characters, saying what changed; one logical change per commit, and each commit passes its gates (`claude plugin validate .; node --test 'test/*.test.mjs'`).
- Tests are hermetic: use `test/helpers/hermetic.mjs` (`hermeticEnv`, `hermeticGit`, `sealProcessEnv`, `tempRoot`), never the real `~`, real `gh`, real Kaneo or the network.
- The Kaneo key never appears in a command, file other than the key file, log, event, card or comment; keep `redact` on every event and error.
- Every git the watcher runs goes through `lib/safe-git.mjs` (`runGit`/`safeGit`, hooks off). Pushes are never forced: no `--force`, `--force-with-lease`, or `+` refspec on a push.
- Paths: key file `~/.config/temper/kaneo`; clones `~/.local/share/temper-watch/repos/<owner>/<repo>`; state `~/.local/state/temper-watch/` (card settings, per-card state, `watch.pid`, `status.json`, `prs.json`, `events.log`, `safety-net/`); unit `~/.config/systemd/user/temper-watch.service`.
- Key file: two lines `url=<kaneo url>` and `key=<api key>`; refused when `mode & 0o077` is non-zero.
- Kaneo throttle: at most 80 requests in any sliding 60 s window.
- Poll interval 30–60 s; one build at a time; budgets: no total time limit, 20 min without progress (progress = a commit, a card move, a fix line, or any relayed progress line `<phase>: <step> — <what>`), a per-card cost ceiling summed over all its sessions (`cardCostLimitUsd` in `~/.config/temper/watch.json`, default 25; reaching it → Blocked with `Needs you: budget exceeded — cost $<spent> of $<limit>`; leaving Blocked resets spend, stall and fix rounds), 3 fix rounds; CI red: at most 2 fix tries, the third red goes to Blocked.
- Ticket branch `<kind>/<ticket-lowercase>-<slug>` from `origin/main`; project branch `project/<initiative-ticket-lowercase>-<slug>` from `origin/main`; project card branches from `origin/<project branch>`.
- CC Safety Net pinned at `2.9.6`, level `strict`, `CC_SAFETY_NET_WORKTREE=1`, `CC_SAFETY_NET_HOME=<state>/safety-net`, hook `onFailure: "block"`.
- Column names: Backlog, Ready, In Progress, In Review, Testing, Done, Blocked, Grilling. Labels: `ready-to-land`, `wrapped`, `Paused`, `type:*`.
- Grill format for `/temper:ticket` and `/temper:project`: all open questions at once, numbered, each with a recommended answer worded so "yes" accepts it; answered by number; a skipped number means the recommendation.
- `plugin.json` version `0.13.0`.
- Out of scope: parallel runs, reworking PRs after human review, auto-merge, sandboxing, plain-git migration code, changes to feature/bug/refactor/overhaul/review/cleanup.

## Review Focus

1. **A key file that is group- or world-readable, or a symlink to one.** Expect a refusal naming the file, its mode and `chmod 600`. Task 1 pins 0640, 0604 and 0644 refused, and a symlink judged by its target's mode.
2. **A PR closed and reopened, or merged while its CI is still pending.** The PR state wins over the CI state: merged goes to Done even with checks pending. Task 7 pins "merged while pending goes to Done".
3. **The watcher restarting mid-land, after the push but before the PR or board update.** It must not open a second PR or double-merge. Task 6 pins "an existing PR for the head is reused", and the project squash is idempotent through the `Temper-Card` trailer.
4. **Two boards linked to the same GitHub repo.** They share one clone, and the second is refused at link time. Task 3 pins the refusal. Task 9 pins that two projects on different repos get two clones.
5. **Main moving while a ticket's fix session is running.** Upkeep must skip a card that is In Progress. Task 7 pins "upkeep leaves an In Progress card alone".

---

### Task 1: The key file

**Files:**
- Create: `lib/keyfile.mjs`
- Modify: `bin/temper-board` (credentials), `bin/temper-preflight` + `lib/preflight.cjs` (the `creds` check)
- Test: `test/keyfile.test.mjs`, `test/preflight.test.mjs`

**Interfaces:**
- Produces: `KEY_FILE_REL = '.config/temper/kaneo'`; `keyFilePath(home = os.homedir()): string`; `readKaneoKey({ home }): { url, key }` (throws `KeyFileError` with `.message` as specified); `class KeyFileError extends Error`; `kaneoCredentials({ env, home }): { url, key }`, which prefers `env.TEMPER_KANEO_URL`/`TEMPER_KANEO_TOKEN` when both are set (the watcher's hand-off to card sessions) and otherwise reads the file.

- [ ] **Step 1: Write the failing tests** in `test/keyfile.test.mjs`:
  - `reads url and key from a 0600 file` — writes `url=http://k.example\nkey=abc\n`, then `readKaneoKey({home})` deep-equals `{ url: 'http://k.example', key: 'abc' }`. A trailing slash on the url is stripped.
  - `accepts 0400`.
  - `refuses 0640, 0604 and 0644` — each throws `KeyFileError`, with a message matching `/~\/\.config\/temper\/kaneo|\.config\/temper\/kaneo/`, the octal mode (`0640`), and `chmod 600`.
  - `judges a symlink by its target` — a symlink to a 0644 file is refused.
  - `a missing file says how to create it` — the message matches `/read -rs/` and `/umask 077/`.
  - `a file without url= or key= is refused` — the message names the missing line.
  - `the message never holds the key` — for a 0644 file whose key is `SECRET123`, the message does not include `SECRET123`.
  - `kaneoCredentials prefers the hand-off variables, else the file`.
  - `temper-board with no env reads the file` — runs `bin/temper-board workspaces` with `HOME` set to a temp home holding a 0600 key file pointed at a fake Kaneo (`startFakeKaneo`). It succeeds. With the file at 0644 it exits 1 with the refusal on stderr.
- [ ] **Step 2: Run** `node --test test/keyfile.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `lib/keyfile.mjs`. `statSync` follows symlinks, so the mode is the target's. Parse `KEY=VALUE` lines, ignoring blank lines and lines starting with `#`. In `bin/temper-board`, replace the env read with `kaneoCredentials({ env: process.env })`, and keep `redact` with the key. Change preflight's `creds` to use `kaneoCredentials` and print the `KeyFileError` message. The macOS refusal stays only for the watcher (Task 11 moves it). Update `test/preflight.test.mjs` assertions that name `TEMPER_KANEO_TOKEN` as the user's setting.
- [ ] **Step 4: Run** `node --test test/keyfile.test.mjs test/preflight.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `read the kaneo url and key from a 0600 key file`.

### Task 2: Throttle the Kaneo client

**Files:**
- Modify: `lib/kaneo.mjs`
- Test: `test/kaneo.test.mjs` (create)

**Interfaces:**
- Produces: `createClient({ url, token, fetch, sleep, timeoutMs, now = Date.now, perMinute = 80 })` → `{ request, recentRequests(): number }`. `recentRequests()` counts requests started in the last 60 000 ms.

- [ ] **Step 1: Write the failing tests** with a fake `fetch` that returns 200 `{}`, and a fake clock where `sleep(ms)` advances `now` by `ms`:
  - `the 81st request in a minute waits for the window` — 81 requests at t=0: the recorded sleeps sum to ≥ 60 000 ms and the 81st fetch starts at t ≥ 60 000.
  - `requests spread over a minute never wait` — 80 requests 1 s apart: no sleep.
  - `recentRequests counts the last minute` — 5 requests at t=0, then `now` moved to 61 000: it reports 0.
  - `a 429 still backs off by retry-after` (existing behaviour, kept).
- [ ] **Step 2: Run** `node --test test/kaneo.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** a sliding window of start times in `createClient`. Before each attempt, drop times older than 60 s; if 80 remain, `await sleep(oldest + 60_000 - now())` and loop.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `throttle kaneo requests to 80 a minute`.

### Task 3: Link a board to its GitHub repo

**Files:**
- Modify: `lib/board.mjs`, `bin/temper-board`
- Test: `test/board.test.mjs`

**Interfaces:**
- Produces:
  - `GITHUB_LINE = 'GitHub:'`.
  - `githubRepoOf(remoteUrl): string | null` (`owner/repo` from SSH or HTTPS GitHub URLs, otherwise null).
  - `githubOf(description): string | null`.
  - `linkProject(client, projectId, { workspaceId, github })` → `{ project, addedColumns, addedLabels }`. It writes `GitHub: <owner>/<repo>` as the first description line, drops every `Origin:`/`Repo:`/`Loop:`/`GitHub:` line, and keeps the rest. It refuses when the description already names another GitHub repo.
  - `createProject(client, { workspaceId, name, slug, github })`.
  - `listProjects(client, workspaceId, { github })`, whose `attached` is the other repo's `GitHub:` line or null.
  - `listLinkedProjects(client): Promise<Array<{ id, name, slug, workspaceId, github }>>` across every workspace.
  - Cards gain `position`: `task.position` when Kaneo sends it, else the task's index in its column as listed, so dragging a card up the column moves it up the queue.
- Removes: `setProjectOrigin`, `findProjectsByRepo`, `attachedElsewhere`'s `Origin`/`Loop` handling, and the `temper-board` verbs `project-set-origin` and `project-find-by-repo`. Adds the verb `projects-linked`.

- [ ] **Step 1: Write the failing tests** against `startFakeKaneo`. Replace the tests for removed functions with:
  - `linkProject writes the GitHub line and drops old link lines` — a description of `Origin: /x\nRepo: git@github.com:a/b.git\nLoop: /y\nnotes` becomes `GitHub: a/b\nnotes`.
  - `linkProject refuses a project linked to another repo` — `GitHub: c/d` rejects with `/already linked to c\/d/`.
  - `linkProject on the same repo again is a no-op link`.
  - `githubRepoOf` — `git@github.com:o/r.git`, `https://github.com/o/r`, `https://x@github.com/o/r.git` → `o/r`; `https://gitlab.com/o/r` → null.
  - `listLinkedProjects returns only projects with a GitHub line, across workspaces`.
  - `cards carry their position in the column` — two tasks in Ready with positions 1 and 0 come back with `position` 1 and 0; with no position field, their listed order.
- [ ] **Step 2: Run** `node --test test/board.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the changes, and wire the verbs in `bin/temper-board`.
- [ ] **Step 4: Run** `node --test test/board.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `link a kaneo project to its github repo with a GitHub line`.

### Task 4: The GitHub host and a fake gh

**Files:**
- Create: `lib/githost/github.mjs`, `test/helpers/fake-gh.mjs`
- Test: `test/githost.test.mjs` (replace its plain-host tests)

**Interfaces:**
- Produces `githubHost({ repo, remote = \`https://github.com/${repo}.git\`, gh = 'gh', env = process.env })` with:
  - `repo`, `remote`;
  - `defaultBranch(): string` (`gh repo view <repo> --json defaultBranchRef -q .defaultBranchRef.name`);
  - `ensureClone(dir): void` (clones `remote` when `dir` is missing; otherwise checks `remote.origin.url` normalises to the same repo, and throws if not);
  - `fetch(dir): void` (`fetch --prune origin`);
  - `pushBranch(dir, branch): void` (`push --no-verify origin refs/heads/<branch>:refs/heads/<branch>`, never forced);
  - `findPr(head): { number, url, state } | null` (`gh pr list --repo R --head H --state all --json number,url,state --limit 1`);
  - `openPr({ head, base, title, body }): { number, url }` (`gh pr create --repo R --head H --base B --title T --body-file -`, body on stdin; the URL is read from stdout);
  - `prState(number): 'open' | 'merged' | 'closed'` (`gh pr view N --repo R --json state`, mapping `OPEN`/`MERGED`/`CLOSED`);
  - `checks(number): 'pending' | 'green' | 'red' | 'none'` (`gh pr checks N --repo R --json bucket`: any `fail`/`cancel` is red; else any `pending` is pending; else at least one `pass` is green; an empty list or a "no checks reported" error is none);
  - `failedLog(branch): string` (`gh run list --repo R --branch B --json databaseId,conclusion --limit 1`, then `gh run view <id> --repo R --log-failed`, cut to the last 200 lines).
- Git calls carry `-c credential.helper= -c 'credential.helper=!gh auth git-credential'` so the isolated git env still authenticates with the VM's `gh` login.
- `fakeGh(dir, stateFile)` writes an executable `gh`. It reads and updates a JSON state `{ prs: [{ number, head, base, url, state, checks: [bucket…], title, body }], runs: { <branch>: { id, log } }, defaultBranch }`, appends each argv as a JSON line to `<stateFile>.calls`, and implements exactly the commands above. `pr create` appends a PR with `checks: []` and prints its URL.

- [ ] **Step 1: Write the failing tests** with a bare repo as `remote` and `fakeGh`:
  - `ensureClone clones once and refuses a clone of another repo`.
  - `pushBranch pushes without force` — after the remote branch is moved to a commit that isn't an ancestor, `pushBranch` throws (a non-fast-forward), and the calls never include `--force`.
  - `openPr sends the body on stdin and returns the number and url`.
  - `findPr finds an existing PR for the head, any state`.
  - `prState maps OPEN, MERGED, CLOSED`.
  - `checks` — `['pass']` → green, `['pass','pending']` → pending, `['pass','fail']` → red, `['cancel']` → red, `[]` → none.
  - `failedLog returns the last failed run's log tail`.
- [ ] **Step 2: Run** `node --test test/githost.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `lib/githost/github.mjs`, running `gh` with `execFileSync` and `encoding: 'utf8'`, and the fake.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `add a github host for pushes, prs, checks and failed logs`.

### Task 5: Workflow rules for the watcher

**Files:**
- Modify: `lib/workflow.mjs`
- Test: `test/workflow.test.mjs`

**Interfaces:**
- Produces:
  - `topOf(card, cards): card` — follows `parentId` to the root. A card with no parent is its own top.
  - `isTicket(card): boolean` — no parent, not an initiative.
  - `treeOf(top, cards): card[]`.
  - `stalledTops(cards): Set<id>` — tops whose tree holds a Blocked card, or that carry `Paused`.
  - `nextCard(cards): card | null` — the same eligibility as today, minus cards under a stalled top, with the tiers In Progress (resume), Ready, then epic in Testing. Within a tier, lowest `position` first (the top of the column), then lowest number.
  - `pickAcross(boards: Array<{ projectId, cards }>, after: projectId | null): { projectId, card } | null` — the In Progress tier across all boards first. Then Ready, round-robin: boards in their listed order, starting with the board after `after` (the board of the last pick, or the first board when null) and wrapping, taking that board's top eligible Ready card. Then epics in Testing, in the same order.
  - `wrapUpDue(cards, initiative)` — scoped to the initiative's tree.
  - `projectBlockMove(cards): Array<{ id, to, note }>` — an Initiative whose tree holds a Blocked card goes to Blocked with `Paused: #<n> is Blocked`. One that is Blocked by that rule, whose tree has no Blocked card left, goes back to In Progress.
- Removes `FIX_FROM`, `isFixRound` and `activeInitiative`. `LANDABLE` becomes `{In Progress, Testing}`: Testing is the epic's.

- [ ] **Step 1: Write the failing tests:**
  - `a Blocked story stalls only its own project` — two initiatives with stories in Ready; the first has a Blocked story, so `nextCard` returns the second tree's story.
  - `a Paused ticket is skipped; a Paused initiative skips its tree`.
  - `In Progress resumes before Ready`.
  - `the top of the column goes first` — within one board, the Ready card with the lowest `position` is picked, whatever its number.
  - `round-robin across boards` — boards A and B with two Ready cards each: `pickAcross(…, null)` takes A's top; `pickAcross(…, 'A')` takes B's top; `pickAcross(…, 'B')` takes A's next.
  - `wrapUpDue looks only at its own tree`.
  - `projectBlockMove blocks then frees the initiative`.
  - `a card in In Review is never picked` (In Review now means PR open).
  - Delete the tests for `isFixRound`, `FIX_FROM` and `activeInitiative`.
- [ ] **Step 2: Run** `node --test test/workflow.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** `loop.mjs` still imports the removed names until Task 9 replaces it. Where `loop.mjs` still needs a removed name, define it locally in `loop.mjs` so the suite stays green; Task 9 deletes `loop.mjs`.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `scope workflow rules to each ticket or project tree`.

### Task 6: Land onto GitHub

**Files:**
- Modify: `lib/land.mjs`, `lib/safe-git.mjs` (`distrustedConfig(cwd, expectedRemote)` compares a URL remote by `normaliseRemote`, a path remote by `realish`)
- Test: `test/land.test.mjs` (rewrite on the GitHub host and fake gh), `test/safe-git.test.mjs`

**Interfaces:**
- Consumes: `githubHost` (Task 4), `COLUMN`/`LABEL` (Task 5).
- Produces:
  - `landCard({ card, board, clone, host, target, home, events, signal, gatesCommand, env, killGraceMs, prs })` → `{ ok, reason?, skip?, aborted?, pr?, merged? }`. `target` is `main` for a ticket, or the project branch for a project card or the Initiative's fix. `prs` is the PR store (Task 7).
    - **Ticket** (`target === host default branch`): refuse risky config; find the branch (`ticketBranches`); run the gates in a fresh scratch clone of the branch tip (main's `Gates:` line and the card's, as today); `host.pushBranch`. Reuse `host.findPr(branch)` when it is open, otherwise `host.openPr` with title `<title> (<ticket>)` and the review record as body. Write `PR: <url>` into the card description; comment the link; `prs.track({ cardId, projectId, repo, number, url, branch, kind: 'ticket' })`; unlabel `ready-to-land`. The card stays In Progress until upkeep sees CI.
    - **Project card**: rebase the card branch onto `origin/<target>` in a scratch clone, squash with the `Temper-Card` trailer (as today's merge, with `main` replaced by `target`), run the gates on the result, and push the scratch's HEAD to `refs/heads/<target>` (fast-forward only). Remove the card's worktree and branch, move the card to Done, and roll up. A `Temper-Card` merge already on `origin/<target>` with the branch's tree finishes without merging again.
    - **Initiative fix** (`card.type === 'initiative'`, target the project branch): gates on the branch, `pushBranch`, unlabel.
  - `openProjectPr({ initiative, board, host, branch, prs })` — reuses or opens the PR from the project branch to main with the wrap-up as body, records `PR: <url>`, and tracks it with `kind: 'project'`.
  - Removes: `plainHost` use, `checkBare`, `fastForward` to a bare repo (replaced by `host.fetch` plus `merge --ff-only origin/<main>` in the clone), `reviewLines`' remote mode, and the reopen/lease logic.
  - Refusals keep today's columns: a conflict or red gate goes to In Progress with `Land failed:`; risky config or an internal error goes to Blocked.

- [ ] **Step 1: Write the failing tests** (rewrite `test/land.test.mjs`), each with a bare "GitHub" remote, a clone, the fake gh and the fake Kaneo:
  - `a ticket is pushed and a PR opened` — the remote has the branch at its tip; the PR body holds the review record; the card description has `PR: <url>`; the card is still In Progress and unlabelled; `prs` has it.
  - `an existing open PR for the head is reused` — no second `pr create` call.
  - `a red gate sends a ticket back with Land failed`.
  - `a project card is squash-merged onto the project branch and goes to Done` — `origin/project/…` gains one commit `<title> (<ticket>)` with the `Temper-Card: <ticket>` trailer; the card is Done; no `gh pr create` call.
  - `a project card already merged is finished, not merged twice`.
  - `a rebase conflict with the project branch sends the card back`.
  - `openProjectPr opens one PR from the project branch to main`.
  - `pushes are never forced` — no recorded git push argv contains `--force`, `--force-with-lease` or a `+` refspec. Wrap git with a recording `fakeBin`, or assert on the remote's reflog.
  - `distrustedConfig accepts a clone whose origin is the github url`, in `test/safe-git.test.mjs`.
- [ ] **Step 2: Run** `node --test test/land.test.mjs test/safe-git.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `land tickets as github prs and project cards onto the project branch`.

### Task 7: PR upkeep

**Files:**
- Create: `lib/upkeep.mjs`
- Test: `test/upkeep.test.mjs`

**Interfaces:**
- Produces:
  - `prStore(file)` → `{ all(), get(cardId), track(rec), update(cardId, changes), drop(cardId) }`, persisted atomically to `prs.json`. A record is `{ cardId, projectId, repo, number, url, branch, kind, ciTries: 0, phase: 'ci' | 'review' }`.
  - `upkeepPr({ rec, board, host, clone, events, maxCiTries = 2 })` → `'done' | 'backlog' | 'review' | 'fix' | 'blocked' | 'conflict' | 'waiting' | 'updated' | 'skipped'`, applied in this order:
    1. The card is In Progress or labelled `ready-to-land` (a fix is under way): `'skipped'`.
    2. `prState` is merged: move to Done with `Merged: <url>`, remove the local worktree and branch, `drop`, `'done'`.
    3. `prState` is closed: move to Backlog with `PR closed without merging: <url>`, the same cleanup, `drop`, `'backlog'`.
    4. Main moved (`origin/<main>` is not an ancestor of `origin/<branch>`): in a scratch clone of the branch, `merge --no-edit origin/<main>`. When clean, push non-forced, set `phase: 'ci'`, `'updated'`. On conflict, abort, comment `Conflict: merging main into <branch> conflicts in <files>`, move the card to In Progress, `'conflict'`.
    5. `checks` green or none while `phase === 'ci'`: move to In Review with `PR: <url> — CI green` (or `— no CI`), `phase: 'review'`, `'review'`.
    6. Checks red: when `ciTries < maxCiTries`, comment `CI failed:` with `failedLog(branch)` in a fenced block, `ciTries += 1`, move to In Progress, `'fix'`. Otherwise move to Blocked with `Needs you: CI still red after <n> fix tries: <url>`, `'blocked'`.
    7. Pending: `'waiting'`.
  - A card the watcher resumes after `'fix'` or `'conflict'` is landed again by `landCard`, which reuses the open PR (Task 6).

- [ ] **Step 1: Write the failing tests**, one per outcome, with fake gh state and a bare remote:
  - `merged goes to Done and cleans up`, and `merged while pending goes to Done`.
  - `closed unmerged goes to Backlog`.
  - `green moves to In Review with the link`, and `no checks moves to In Review`.
  - `red posts the failed log and asks for a fix; the third red blocks`.
  - `main moved merges main in and pushes without force` — the branch on the remote now has `origin/main` as an ancestor and the old tip as first parent.
  - `a conflict comments the files and moves to In Progress`.
  - `upkeep leaves an In Progress card alone`.
  - `the project PR's top card follows the same rules`.
- [ ] **Step 2: Run** `node --test test/upkeep.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `keep open prs current and follow them to done or backlog`.

### Task 8: CC Safety Net and a smaller guard

**Files:**
- Create: `lib/safety-net.mjs`, `lib/guard/index.mjs`, `lib/guard/shell.mjs` (today's `parseShell` and wrapper stripping), `lib/guard/git.mjs`, `lib/guard/gh.mjs`, `lib/guard/docker.mjs`, `lib/guard/board.mjs`, `lib/guard/paths.mjs`
- Delete: `lib/guard.mjs` (moved into `lib/guard/`)
- Modify: `lib/settings.mjs`, `bin/temper-guard` (import `lib/guard/index.mjs`)
- Test: `test/guard.test.mjs`, `test/settings.test.mjs`, `test/safety-net.test.mjs` (create)

**Interfaces:**
- Produces:
  - `SAFETY_NET_VERSION = '2.9.6'`.
  - `writeSafetyNetConfig({ dir, keyFile, stateDir }): void` writes:
    - `dir/policy.json`: `secret_protection.deny_paths` holding `keyFile` and `dir`, and worktree mode on.
    - `dir/rules/rule.json`: `{ "version": 1, "rules": ["temper"], "overrides": {}, "transparent_wrappers": [] }`.
    - `dir/rules/temper/rulebook.json`: a v2 rulebook named `temper` with hard-stop rules for `git push`, `git send-pack`, the cloud CLIs (`aws`, `gcloud`, `gsutil`, `az`, `kubectl`, `flyctl`, `fly`, `vercel`, `doctl`, `heroku`: one rule per CLI, with `command_path` its most common deploy subcommands as today's `CLOUD_SUBCOMMANDS`, plus `any_args` over the whole CLI where v2 allows it), `docker compose -p`/`--project-name`, and `curl`/`wget` `any_args` on `/api/task`, `/api/project` and the other Kaneo API paths.
  - `safetyNetHook({ dir, nodePath, pkgDir }): { type: 'command', command, onFailure: 'block' }`. The command is `CC_SAFETY_NET_HOME=<dir> CC_SAFETY_NET_LEVEL=strict CC_SAFETY_NET_WORKTREE=1 CC_SAFETY_NET_NO_UPDATE_CHECK=1 <node> <pkgDir>/node_modules/cc-safety-net/dist/bin/cc-safety-net.js hook --coding-cli`.
  - `ensureSafetyNet({ stateDir, npm = 'npm' }): pkgDir` installs `cc-safety-net@2.9.6` once into `<stateDir>/safety-net/pkg`, with `npm install --prefix <pkg> --no-save --no-audit --no-fund cc-safety-net@2.9.6`, skipped when the installed `package.json` version already matches.
  - `buildSettings({ clone, guardScript, contextFile, safetyNet: { dir, pkgDir }, keyFile, nodePath })` — PreToolUse holds two entries: Safety Net (matcher `*`) and temper's guard (`Bash|Read|Write|Edit|MultiEdit|NotebookEdit`). `permissions.deny` keeps `Bash(git push *)`, `Bash(gh pr *)`, `Bash(gh api *)`, `Bash(gh repo create *)`, `Bash(gh repo delete *)`, `Bash(temper-watch *)`, `Read(<keyFile>)`, `Edit(<safety-net dir>/**)` and `Write(<safety-net dir>/**)`.
  - `writeSessionSettings({ out, clone, projectId, kaneoUrl, composeProject, stateDir, safetyNet, keyFile })`. The guard context becomes `{ clone, projectId, kaneoUrl, stateDir, safetyNetDir }`.
  - `decide(input, ctx)` (in `lib/guard/index.mjs`) keeps:
    - **gh:** only `repo view [--json defaultBranchRef] …` (today's `ghAllowed`).
    - **board:** the admin-verb and other-project denies.
    - **paths:** writes only inside `<clone>/.claude/worktrees/<one>` and the temp dir. Deny writes into the clone outside worktrees, into `stateDir` and into `safetyNetDir`, from Write/Edit tools, redirects and write commands.
    - **git:** `-c`/`config` risky keys, `remote add|set-url|…`, and `GIT_DIR` aimed outside the clone.
    - **docker:** the `run` flag checks and host mounts outside the worktree.
  - `decide` drops: `SECRET_PATHS`/`SECRET_DIRS`/secret reads, `.env` rules, `checkRm`, `/proc/*/environ`, the bare-repo and origin checks, and `LOOP_TOOLS` other than `temper-watch`. Safety Net covers those.

- [ ] **Step 1: Write the failing tests:**
  - `test/safety-net.test.mjs`:
    - `writes policy, rule.json and the temper rulebook` — parses the JSON; `deny_paths` holds the key file and the dir; the rulebook has a rule with `command: 'git'` and `command_path: ['push']`.
    - `the hook blocks on failure and pins the version` — `safetyNetHook(...).onFailure === 'block'`; the command contains `CC_SAFETY_NET_LEVEL=strict`, `CC_SAFETY_NET_WORKTREE=1` and `CC_SAFETY_NET_HOME=<dir>`.
    - `ensureSafetyNet installs once` — with a `fakeBin` `npm` that writes `node_modules/cc-safety-net/package.json` `{ "version": "2.9.6" }`, the second call records no npm call.
  - `test/settings.test.mjs`: `settings hold the safety net hook before the temper guard`, and `the key file and safety net folder are denied`.
  - `test/guard.test.mjs`: keep and adapt the tests for the rules that stay (gh allow-list, board verbs, write containment, docker flags, git config keys, wrapper and shell unwrapping). Add `a write to the safety net folder is denied` and `a write to the watcher state dir is denied`. Delete the tests for secret reads, `.env`, `rm`, `/proc/environ`, the bare repo and `git push` (now Safety Net's).
- [ ] **Step 2: Run** `node --test test/safety-net.test.mjs test/settings.test.mjs test/guard.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Move code into `lib/guard/*` by command family, with `index.mjs` exporting `decide`, `parseShell` and `ghAllowed`. Update every importer (`settings.mjs`, `shims/gh` until Task 11, the tests).
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `guard card sessions with cc safety net and split the temper guard by family`.

### Task 9: The watcher's cycle across boards

**Files:**
- Create: `lib/watch.mjs` (from `lib/loop.mjs`, which is deleted), `lib/paths.mjs`
- Modify: `lib/events.mjs`, `lib/session.mjs` (if it needs the new paths)
- Test: `test/watch.test.mjs` (from `test/loop.test.mjs`, which is deleted)

**Interfaces:**
- Consumes: Tasks 1–8.
- Produces:
  - `lib/paths.mjs`: `statePaths(home)` → `{ state, events, status, prs, pid, cards, safetyNet }`; `cloneDir(home, repo)` → `<home>/.local/share/temper-watch/repos/<owner>/<repo>`.
  - `lib/events.mjs`: `eventLogPath(home)` → `<state>/events.log`, and `appendEvent(line, { home, secrets, now })`. Lines are `<ISO time> <line>`. Card lines start `<TICKET> `, such as `KAN-3 build: …`.
  - `runCycle(opts)` and `runWatcher(opts)`. Opts: `{ client, home, env, claude, pluginDir, signal, limits, hostFor(repo) => host, now, sleep, pollMs, land, upkeep }`.
  - **One cycle:**
    1. `listLinkedProjects`. For each project, `createBoard`, `host = hostFor(github)`, `ensureClone` then `fetch` into `cloneDir`. Fast-forward the clone's main (`merge --ff-only origin/<main>`); a dirty or off-main clone is a `waiting` note for that board only.
    2. `projectBlockMove` per board.
    3. Upkeep every tracked PR (Task 7).
    4. Land each `ready-to-land` card (Task 6), with target `main` for a ticket, or its project branch: created from `origin/main` and pushed when missing, named from the Initiative.
    5. Follow-ups and roll-ups per board, as today.
    6. Per board, open the project PR for any Initiative labelled `wrapped` without a `PR:` line. Run the wrap-up session when `wrapUpDue`.
    7. `pickAcross`. When a card is picked: move it to In Progress when it is in Ready (the claim), then start `/temper:card <ticket>[ resume] base=<branch>` in the clone, with the card's settings (Task 8). The base is `main`, or `project/…` for a project card. An Initiative being fixed gets `base=<its project branch>`.
  - **Round-robin:** the watcher keeps the last picked board's id in memory and passes it to `pickAcross`.
  - **Budgets (replacing the loop's hard limit):** remove `hardMs` and every total-time check. `lastProgress` is also set by every relayed line matching `/^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: .+ — /` (a progress line, after the ticket prefix). After each session, add its `cost_usd` to the card state's `costUsd`. Before starting a session, and after accounting one, a card whose `costUsd` is at or over `limits.cardCostLimitUsd` goes to Blocked with `Needs you: budget exceeded — cost $<spent, 2 dp> of $<limit, 2 dp>`. `readWatchSettings({ home })` reads `~/.config/temper/watch.json` (missing file: defaults; bad JSON: a clear error) and gives `{ cardCostLimitUsd: 25 }`. The reset on leaving Blocked keeps today's behaviour (fresh state), which now zeroes the spend.
  - **Fix rounds:** count each relayed line matching `FIX_LINE` (`check: fixes — round`), and each watcher-made move back to In Progress (`Land failed:`, `'fix'`, `'conflict'`). Past 3, the card goes to Blocked as today.
  - `status.json` is written after every step: `{ updatedAt, current: { ticket, phase } | null, queue: [ticket…], prs: [{ ticket, url, phase }], blocked: [ticket…], paused: [ticket…], kaneoRequestsLastMinute }`.
  - `runWatcher` refuses macOS, writes `watch.pid`, posts `watch: warning — cards run unsandboxed: run the watcher only on a dedicated VM`, reaps leftovers, calls `ensureSafetyNet` and `writeSafetyNetConfig` once, then cycles with backoff as `runLoop` does. A 401 or a missing `claude` throws. Event lines use the phase `watch` where `auto` was. Card sessions get the Kaneo url and key as `TEMPER_KANEO_URL`/`TEMPER_KANEO_TOKEN` in their environment (the existing hand-off, kept out of commands by the env file), plus `TEMPER_CARD`.

- [ ] **Step 1: Write the failing tests** in `test/watch.test.mjs`. Port the `setup()` from `loop.test.mjs` to boot two fake projects with `GitHub:` lines on two bare remotes, with `hostFor` returning `githubHost({ repo, remote: <bare>, gh: <fake gh> })` and `HOME` a temp home. Tests:
  - `claims a Ready ticket by moving it to In Progress and starts /temper:card with base=main`.
  - `resumes a card left In Progress after a restart` — the prompt ends in `resume`.
  - `builds the top Ready card, then the other board's top card next`.
  - `one build at a time` — two Ready cards; one cycle runs one session.
  - `a fix line counts a fix round; the fourth blocks`.
  - `each repo gets its own clone under ~/.local/share/temper-watch/repos and the user's folders are untouched` — assert no write outside `home/.local` (and the temp dir) by listing `base`.
  - `writes status.json and timestamped events`.
  - `progress lines keep a card alive past the stall limit` — the fake claude posts `KAN-3 build: task 1/3 — x` lines every 5 minutes of fake time for 40 minutes, and the card isn't stopped; `silence past 20 minutes stops it`.
  - `no total time limit` — a session making progress for 3 hours of fake time is not stopped.
  - `the cost ceiling blocks after summed sessions` — with `watch.json` `{ "cardCostLimitUsd": 1 }`, two sessions reporting `cost_usd` 0.6 each: after the second, the card is Blocked with `cost $1.20 of $1.00` and no third session starts; moving it to Ready resets the spend and it runs again.
  - `a Paused initiative's tree is skipped; another project still builds`.
  - `a Blocked project card blocks its initiative; other tickets build`.
  - `a project's first card creates and pushes the project branch from main and starts with base=project/<…>`.
  - `a wrapped initiative gets one project PR`.
  - Port the session-supervision tests from `loop.test.mjs` that still apply (stall, end grace, leftover reaping, settings file contents, token kept out of the env file). Delete the ones about bare repos, `unshare`, `TEMPER_ORIGIN`, the remote mode and Initiative heartbeats tied to `activeInitiative`.
- [ ] **Step 2: Run** `node --test test/watch.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement**, by moving `loop.mjs` to `watch.mjs` and reshaping it around a per-board context `{ projectId, board, host, clone }`. Remove the shims from Task 5.
- [ ] **Step 4: Run** `node --test test/watch.test.mjs test/workflow.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `replace the per-project loop with one watcher across every linked board`.

### Task 10: The temper-watch command

**Files:**
- Create: `bin/temper-watch`, `lib/service.mjs`
- Test: `test/temper-watch.test.mjs`

**Interfaces:**
- Produces:
  - `unitText({ node, plugin, claude, home }): string` — `[Unit] Description=temper watcher`, `[Service] ExecStart=<node> <plugin>/bin/temper-watch run --claude <claude>`, `Restart=on-failure`, `RestartSec=30`, `Environment=PATH=<dirname(claude)>:/usr/local/bin:/usr/bin:/bin`, `[Install] WantedBy=default.target`.
  - `install({ home, platform, env, run })` — refuses `darwin` and any non-Linux platform; resolves `claude` (`resolveClaude`); writes the unit; runs `loginctl enable-linger <user>`, `systemctl --user daemon-reload`, `systemctl --user enable --now temper-watch`.
  - `uninstall({ home, run })` — `systemctl --user disable --now temper-watch`, removes the unit, `daemon-reload`.
  - `status({ home, run }): string` — `service: <is-active output>`, then the formatted `status.json` (current card and phase, queue, open PRs, Blocked, Paused, Kaneo requests in the last minute), then `last events:` and the last 20 lines of `events.log`.
  - `bin/temper-watch <run|install|uninstall|status>`. `run` reads the key file (Task 1), takes the pid lock (`lib/loop-lock.mjs`, kept), builds the client and calls `runWatcher` with `hostFor = (repo) => githubHost({ repo })`.

- [ ] **Step 1: Write the failing tests**, with `fakeBin` `systemctl` and `loginctl` on `PATH`, and a fake `claude`:
  - `install writes the unit with absolute paths and enables it` — the unit file text matches `unitText`, and the recorded calls are `enable-linger`, `daemon-reload`, `enable --now temper-watch`, in that order.
  - `install refuses macOS`, and `install refuses when claude is missing`.
  - `status prints service state, the status file and the last 20 events`.
  - `uninstall disables and removes the unit`.
  - `run refuses a 0644 key file`.
- [ ] **Step 2: Run** `node --test test/temper-watch.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `add temper-watch with install, status, uninstall and run`.

### Task 11: Remove plain-git mode

**Files:**
- Delete: `lib/githost/plain.mjs`, `bin/temper-repo`, `bin/temper-loop`, `shims/gh`, and the tests and helpers that only serve them (the plain cases of `test/githost.test.mjs`, `makeLoopRepo`'s `attach` path, `test/hermetic.test.mjs` cases naming `temper-repo`)
- Modify: `lib/preflight.cjs` and `bin/temper-preflight` (the platform refusal now says the watcher is Linux-only; ticket and project don't call `platform`), `lib/safe-git.mjs` (drop `unshare`-related helpers if unused), `test/helpers/board-fixture.mjs`
- Test: the existing suites touched

**Interfaces:**
- Produces: no reference to `TEMPER_ORIGIN`, `temper-repo`, `temper-loop`, `plainHost`, `unshareObjects`, `verifyBare`, `shims/gh` or `originPath` remains in `lib/`, `bin/` or `test/`.

- [ ] **Step 1: Add a failing test** `no plain-git leftovers` to `test/hermetic.test.mjs`: grep `lib bin shims test` (excluding that test file) for `TEMPER_ORIGIN|temper-repo|temper-loop|plainHost|unshareObjects|verifyBare|originPath`, expecting no match.
- [ ] **Step 2: Run** it. Expected: FAIL, listing the leftovers.
- [ ] **Step 3: Delete and adjust.**
- [ ] **Step 4: Run** `node --test test/hermetic.test.mjs test/preflight.test.mjs test/githost.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `remove the plain-git mode`.

### Task 12: Commands and the card skill

**Files:**
- Create: `commands/ticket.md`, `commands/project.md` (from `commands/auto.md`, which is deleted with `git mv`)
- Modify: `commands/setup.md`, `skills/card/SKILL.md`, `skills/start/SKILL.md` only if its `gh` note needs a word
- Test: `test/skills-text.test.mjs`, `test/credentials-text.test.mjs`

**Interfaces:**
- **`commands/project.md`:** today's grill and card-content rules, the type labels, the links, sizing and the Docker decision, minus the following.
  - Section 0's env-var credentials: replaced by "temper-board reads `~/.config/temper/kaneo`".
  - Sections 1 and 2.1's project finding, creating and linking: replaced by "read `Board:` and `GitHub:` from `.claude/temper.md`; with either missing, stop: *This repo isn't linked to a board yet: run /temper:setup first.*".
  - Section 3's bare repo, loop folder and `temper-repo` setup: the "go" shows the tree, asks *Go?*, runs `go`, and ends.
  - Section 4, the loop, entirely: replaced by a short "after the go" that names `temper-watch status`, the events log path, Paused on the Initiative, and the GitHub flow.
  - The one-question-per-message rule: replaced by the batched format from Global Constraints.
- **`commands/ticket.md`:**
  - It stops, as project does, when `Board:` or `GitHub:` is missing.
  - It runs the batched grill and writes one card (`card-create`, type story, bug, chore or improvement, `column` Backlog, no parent), with the contents for its type: at least acceptance criteria, `## Constraints` and `## Out of scope`.
  - It asks *Move it to Ready now?*
  - When the ask is too big (more than about 400 hand-written lines, or independent pieces), it offers *Switch to /temper:project?* On yes, it creates the Initiative in Grilling with the grill record so far (`card-create` type initiative, column Grilling) and continues by following `commands/project.md` from its grill step.
  - It never builds.
- **`commands/setup.md`:** a new pass, **4. Link the board**.
  - Derive `owner/repo` from `git remote get-url origin`, and stop if it isn't GitHub.
  - Check the key file (`temper-preflight creds`).
  - Run `temper-board workspaces`, asking when there is more than one; then `projects --workspace <id> --json '{"github":"<owner/repo>"}'`.
  - Offer an existing project or a new one (the key rules from today's auto.md); `project-link` or `project-create` then `columns-ensure`.
  - Add `- Board: kaneo project <id>` and `- GitHub: <owner>/<repo>` to the proposed `.claude/temper.md`.
  - Tell the user to install the watcher on the VM once, with `temper-watch install`.
  - The `gh auth status` check stays.
- **`skills/card/SKILL.md`:**
  - The description says it is started by the temper watcher and that it never pushes, because the watcher opens the PR.
  - The prompt form is `/temper:card <ticket> [resume] base=<branch>`.
  - It creates its worktree itself instead of loading `temper:start`: `git worktree add -b <kind>/<slug> .claude/worktrees/<slug> origin/<base>`, then `EnterWorktree` with `path`.
  - It drops every In Review and Testing move except the epic's Testing.
  - Resume reads `CI failed:` and `Conflict:` comments. On a conflict it runs `git merge origin/main`, resolves, commits, and goes through **Choosing the review** with `--reviewed`.
  - A new section, **Fixing the project PR**, for an Initiative resumed with `CI failed:` or `Conflict:`: a worktree on the project branch, the fix, check, then `ready-to-land`.
  - Its **Budgets** rule says: no total time limit; 20 minutes without progress, where progress lines count; a per-card cost ceiling (default $25, `~/.config/temper/watch.json`); 3 fix rounds.
  - The rest drops plain git, the bare repo, `TEMPER_ORIGIN` and temper-remote mode.
  - The Definition of Done's "the loop runs them again when it lands" becomes "the watcher".
- **Text tests:** pin each of the following, and delete the one-question assertion and any `/temper:auto` wording assertions.
  - **The batched grill:** `/numbered/`, `/recommended answer/` and `/skipped.*recommendation/` in `commands/ticket.md` and `commands/project.md`. Neither contains `one question per message` or `one question at a time`.
  - **Ticket and project stop without the link:** both contain `run /temper:setup first`, and neither contains `project-create` or `project-link`.
  - **Setup writes both lines:** `commands/setup.md` contains `- Board: kaneo project` and `- GitHub:`.
  - **Ticket's own steps:** `commands/ticket.md` contains `Move it to Ready now?` and `Switch to /temper:project?`.
  - **The card skill is off plain git:** `skills/card/SKILL.md` contains `base=`, `CI failed:` and `Conflict:`, and doesn't contain `bare repo`, `plain git` or `TEMPER_ORIGIN`.
  - **The old command is gone:** no file under `commands/` or `skills/` mentions `/temper:auto`.

- [ ] **Step 1: Write the failing text tests.**
- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs test/credentials-text.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Edit the commands and the skill.**
- [ ] **Step 4: Run** the tests, then `claude plugin validate .`. Expected: PASS.
- [ ] **Step 5: Commit** `add /temper:ticket, rename /temper:auto to /temper:project, link in setup`.

### Task 13: README, docs and version

**Files:**
- Modify: `README.md`, `.claude-plugin/plugin.json` (`0.13.0`), `.claude-plugin/marketplace.json` if it carries a version
- Test: `test/skills-text.test.mjs` (README assertions)

- [ ] **Step 1: Write the failing tests:**
  - `README.md` has the sections `/temper:ticket`, `/temper:project` and `temper-watch`, and mentions `~/.config/temper/kaneo`, `chmod 600`, `temper-watch install` and `temper-watch status`.
  - It has no `/temper:auto`, `bare repo`, `TEMPER_KANEO_TOKEN` export instructions, or `one question at a time`.
  - `plugin.json` version is `0.13.0`.
- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Rewrite** the README's `/temper:auto` sections:
  - **Creating work:** ticket and project, with the batched grill.
  - **The watcher:** install, status, events, pausing.
  - **The GitHub flow:** ticket PRs, project branches, CI, keeping PRs current, Blocked pausing a project, merging is yours.
  - **Budgets:** no total time limit; 20 minutes without progress (commits, moves, fix lines, progress lines); the per-card cost ceiling in `~/.config/temper/watch.json` (default $25); 3 fix rounds; leaving Blocked resets them.
  - **Guardrails:** CC Safety Net and what temper's guard keeps; not a sandbox.
  - **Setup's linking and the key file.**
  - Update both mermaid diagrams (around README lines 339 and 677).
  - Bump the version.
- [ ] **Step 4: Run** the test and `claude plugin validate .`. Expected: PASS.
- [ ] **Step 5: Commit** `document ticket, project and the watcher; bump to 0.13.0`.
