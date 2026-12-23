# Simplest team run Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Story in Ready is built by the team into a pull request, its ticket says exactly what is going on, and the single-session way is gone.

**Architecture:** A pure core decides the next step and writes the ticket's text. Small adapters do one job each: worktree, install, backup, ticket. One `CardBuild` joins them; the watcher ticks it once a poll and never waits on it.

**Tech Stack:** TypeScript on Node 26, `node --test`, git, `gh`, Kaneo's REST API. No new dependency.

**Spec:** `.scratch/simplest-team-run/spec.md` (story numbers below are its numbers)

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

## Sessions

The user's decision (2026-12-23): **one pull request, built across three sessions**, so no session's memory fills.

| Session | Tasks | Ends with |
|---|---|---|
| 1 | 1, 2, 3 | commits, a handover comment on TEMPER-123, then stop |
| 2 | 4, 5, 6, 7 | the same |
| 3 | 7b, 8, 9, 10 | commits, a handover comment on TEMPER-123, then stop |
| 4 | "After the last task" | the gates, the whole-branch review, the live test, then the one pull request |

Sessions 1, 2 and 3 do not push, open a pull request, run the gates or run the whole-branch review. The split of sessions 2 and 3 is Claude's proposal. A new session starts at the first task whose commit is not in `git log`, after reading the newest handover comment on TEMPER-123.

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- Code reads clearly without comments; names say what they do; follow the conventions around it; invent nothing. No eslint-disable, no shims, no shortcuts. Any breach is a blocking finding.
- `lib/team/**` and `lib/watch/**`: 400 lines a file, 60 a function, complexity 12. `lib/team/core/**` does no I/O.
- No backward compatibility, no toggle, no team label.
- Each new test is seen failing first. Fakes misbehave.
- Commits: `<type>(TEMPER-123): <what>`, lowercase, at most 80 characters, subject only. No Claude Code attribution. Commit after each task. Do not push.
- `archive/TEMPER-107-team-decisions` is a starting point only: check every line against the spec, and keep only what this slice needs.
- Every git command temper runs in the clone or a worktree goes through `safeGit` or `runGit`, after `distrustedConfig(clone, host.remote)` has said the config is safe.
- Everything written to the ticket is redacted with `redact(text, withJsonForms(secrets()))` before it is cut to size.

## Review Focus

1. **Kaneo takes a comment, then drops the connection:** the next try finds that comment and edits it, and there is never a second STATUS. (Task 3)
2. **A report holds ``` fences, or is longer than a comment:** it is shown whole, over as many parts as it needs. (Task 2)
3. **The user closes the draft, or moves or deletes the card, while a role works:** the role is stopped, its history is saved, and its worktree is never removed under it. (Tasks 8 and 9)
4. **The card's branch is on GitHub but not in the clone:** the card stops before any role, and nothing is overwritten. (Task 5)
5. **A title with no Latin letters, or a very long one:** the branch and folder are still valid and unique. (Task 5)

## Code design

### How one poll goes

```
runCycle
 ├─ build.backUp()          push new commits, open the draft        (no Kaneo)
 ├─ read boards, follow PRs, land cards that are ready               (as today)
 ├─ build.tick(ctx)         one step of the card being built
 └─ no build? → pick a card → claimCard → a CardBuild, or Blocked
```

`tick` looks at what is going on and does one thing: wait, save an ended session to the ticket, or start the next step. Progress changes only after the ticket has been written, so a tick that fails is simply done again. An unreachable Kaneo throws, and the watcher's existing retry loop does the waiting.

### New files

| File | Its one job | Lines |
|---|---|---|
| `lib/team/core/criteria.ts` | the numbered criteria on a card | 25 |
| `lib/team/core/decisions/models.ts` | which model each role gets | 25 |
| `lib/team/core/decisions/next-step.ts` | what comes next, from what is done | 110 |
| `lib/team/core/decisions/stops.ts` | why a card stops, and what the user can do | 120 |
| `lib/team/core/ticket/story.ts` | the data behind the comments | 45 |
| `lib/team/core/ticket/comments.ts` | STATUS, NOTES and REPORTS as text, in parts that fit | 150 |
| `lib/team/core/ticket/parts.ts` | cuts a long comment into parts that fit | 70 |
| `lib/team/core/ticket/needs-you.ts` | the NEEDS YOU text | 20 |
| `lib/team/core/ticket/review-record.ts` | the pull request's text | 30 |
| `lib/team/ticket-writer.ts` | puts the comments on the card, doing nothing twice | 90 |
| `lib/team/session-files.ts` | attaches the log, the start message and saved pages; then deletes the VM's copies | 120 |
| `lib/team/repo-settings.ts` | install line, gates and QA file, from GitHub's main | 45 |
| `lib/team/card-worktree.ts` | the card's branch and worktree, and temper's own commits on it | 150 |
| `lib/team/install.ts` | runs the install without keys | 60 |
| `lib/team/backup.ts` | pushes new commits and opens the draft | 80 |
| `lib/team/claim.ts` | takes a card, or says why not | 110 |
| `lib/team/round.ts` | one role's round: order it, start it, read its result | 140 |
| `lib/team/card-build.ts` | joins all of these, one tick at a time | 200 |
| **Total new** | | **1,590** |

### Changed files (about 230 lines)

| File | Change |
|---|---|
| `lib/board.ts` | `comment` returns the comment's id; new `editComment`; an upload refusal carries its status |
| `lib/githost/github.ts` | `openPr` takes `draft`; new `describePr` and `markReady` |
| `lib/land.ts` | finishes the draft; every refusal goes to Blocked |
| `lib/prs.ts`, `lib/upkeep.ts` | new phase `building`: merged and closed are seen, CI and conflicts are not |
| `lib/team/role-session.ts` | the note is committed beforehand and is not deleted; a failed start gives its keys |
| `lib/team/role-command.ts` | time enough for a long gate |
| `lib/temper-md.ts` | reads `- Install:` |
| `lib/watch/cycle.ts`, `types.ts`, `status.ts`, `options.ts`, `block.ts`, `card-state.ts` | hold and tick the build; the fix-round budget goes |
| `commands/setup.md`, `commands/project.md`, `skills/project-card`, README | the install line, numbered criteria, how a card is built |

### Deleted (about 900 lines of code and the 596-line skill)

`lib/watch/{card-run,supervise,session-end,card-spawn,card-moves,quiet-line,transcript-upload}.ts`, `lib/session-comment.ts`, `skills/card/`, their tests, and what only they used.

### The main types

```ts
// lib/team/core/decisions/next-step.ts
export type AcceptedRound = { handoff: DoneHandoff; startCommit: string; endCommit: string };
export type Progress = {
  plan: readonly PlanTask[] | null;
  rounds: readonly AcceptedRound[];
  baseMerged: boolean;
  scratchCleared: boolean;
};
export type RoleStep = {
  kind: 'run'; role: Role; task: TaskRef; model: Model; reason: string;
  note: Note | null; reviewed: AcceptedRound | null;
};
export type Step = RoleStep | { kind: 'merge-base' } | { kind: 'clear-scratch' } | { kind: 'land' };
export function nextStep(progress: Progress): Step;

// lib/team/core/ticket/needs-you.ts
export type NeedsYou = { happened: string; options: readonly [string, ...string[]] };

// lib/team/core/ticket/story.ts
export type Link = { name: string; url: string };
export type CardStory = {
  startedAt: number; prUrl: string | null; now: string; next: string | null;
  steps: { at: number; text: string; cost: number | 'unknown' | 'none' }[];
  notes: { at: number; to: string; text: string | null; links: Link[] }[];
  reports: { at: number; from: string; text: string | null; ending: string[]; links: Link[] }[];
};

// lib/team/card-build.ts
export type CardBuild = {
  readonly card: Card;
  backUp(): Promise<void>;
  tick(ctx: Ctx): Promise<'working' | 'moved-on' | 'finished'>;
  stop(ctx: Ctx, why: NeedsYou): Promise<void>;
};
```

### Choices you may want to know about

- **Poll gaps:** a role that ends is noticed at the next poll, so each step can add up to a minute.
- **One comment, not two, on Blocked:** Kaneo's "Moved to Blocked" comment carries the NEEDS YOU text.
- **temper's other small comments stay:** column moves and the `PR:` line are still posted, because temper reads the moves back.
- **`temper pause` and updates wait for the whole card,** as they do today, not for one role.
- **A failed land, red CI and a conflict with main go to Blocked.** The old fix-round budget goes with the old way; 4.5 brings the new one.

---

## Part 1: what the team decides, and what the ticket says

### Task 1: The decisions

**Files:**
- Create: `lib/team/core/criteria.ts`, `lib/team/core/decisions/models.ts`, `lib/team/core/decisions/next-step.ts`, `lib/team/core/decisions/stops.ts`, `lib/team/core/ticket/needs-you.ts`
- Modify: `lib/team/core/types.ts` (take `SessionResult` from `lib/team/session-result.ts`, which imports it back)
- Test: `test/team-criteria.test.ts`, `test/team-next-step.test.ts`, `test/team-stops.test.ts`

**Interfaces:**
- Consumes: `PlanTask`, `DoneHandoff`, `Note`, `Model`, `ROLE_SPECS[role].examples`
- Produces: the types in Code design, and
  - `criteriaOf(description: string): string[] | Refusal`
  - `roleModel(role: Exclude<Role, 'engineer' | 'reviewer'>): Model`, `reviewerModel(engineer: Model): Model`
  - `stopAfter(step: RoleStep, result: SessionResult, errorText: string, branch: string): NeedsYou | null`
  - `stopped(happened: string, branch: string): NeedsYou`
  - `whyNotBuildable(card: { type: string | null; isAlone: boolean; column: string }): NeedsYou | null`
  - `needsYouText(needs: NeedsYou): string`

- [ ] **Step 1: Write the failing tests**

  `team-criteria`: under `## Acceptance criteria`, `- [ ] C1: a` and `- [x] C2: b` give `['C1', 'C2']`. Refused, naming the line: a checkbox without a number, C1 then C3, C1 twice. No section, or an empty one, is refused.

  `team-next-step`: walk a card by feeding each step's accepted round back in. With two tasks the order is exactly:

```ts
assert.deepEqual(walk(twoTasks), [
  'architect card Opus', 'tech-lead card Opus',
  'engineer 1 Haiku', 'reviewer 1 Sonnet', 'engineer 2 Opus', 'reviewer 2 Opus',
  'tech-writer card Sonnet', 'merge-base', 'qa card Sonnet', 'clear-scratch', 'check card Sonnet', 'land',
]);
```

  Also: with one task; the Reviewer's `reviewed` is that task's Engineer round; QA's note is `{ from: 'watcher', to: 'qa', about: { role: null, task: 'card', round: 1 }, reason: 'qa-level', level: 1 }` and every other note is null; the Engineer's `reason` is the plan's; no `plan` after the Tech lead throws.

  `team-stops`: `stopAfter` is null for every role's clean example, and a stop for each of: a blocking Reviewer, Tech writer and Check; QA `result: fail`; points 8 and 13; `refused`, `no-handoff`, `broken-tool`, `died`; a question; a stuck role. Each `happened` names the role in words ("The Reviewer (task 1, round 1)") and carries the finding, question, refusal or error itself. Every option list is exactly: finish it yourself from the branch, or start again (close its pull request, delete the branch on GitHub and in temper's clone, move the card to Ready). `whyNotBuildable` gives null for a lone Story in Ready, names TEMPER-129 for a Bug, Chore, Improvement or Spike, TEMPER-110 for an Epic, an Initiative or a card inside one, and TEMPER-126 for a card already In Progress.

- [ ] **Step 2: Run them:** `node --test test/team-criteria.test.ts test/team-next-step.test.ts test/team-stops.test.ts`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement.** `nextStep` is a list of stages in order, and the first one not done is the answer. `stopAfter` switches on `result.kind` with no default, so a new kind is a type error. `needsYouText` is:

```
✋ **NEEDS YOU**
**What happened:** <happened>
**What you can do:**
- A (recommended): <option>
- B: <option>
```

- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-123): decide each step of a story, and why one stops`

### Task 2: The ticket's text

**Files:**
- Create: `lib/team/core/ticket/story.ts`, `lib/team/core/ticket/comments.ts`, `lib/team/core/ticket/review-record.ts`
- Test: `test/team-ticket-comments.test.ts`, `test/team-review-record.test.ts`

**Interfaces:**
- Produces:
  - `newStory(startedAt: number): CardStory`
  - `ticketComments(story: CardStory, room: number): { heading: string; text: string }[]` (`text` starts with `heading`)
  - `sessionEnding(ended: EndedFacts): string[]`, where `EndedFacts` is the plain data of `SessionEnded` plus temper's version
  - `reviewRecord(rounds: readonly AcceptedRound[]): string`

- [ ] **Step 1: Write the failing tests**
  - Headings are exactly `▶️ **STATUS** — build started 2026-12-23 10:01 UTC`, and the same with `✉️ **NOTES**` and `📄 **REPORTS**`; later parts end `, part 2`.
  - STATUS holds `**Now:**`, `**Next:**`, the pull request once there is one, a line per step with its time and cost, and `**Cost so far:** $0.85`. An unknown cost says `cost unknown`, and the total then says `at least`.
  - A role with no note is listed in NOTES as `no note`, with its start message linked.
  - No part is longer than `room`. Joining the parts gives back every entry whole, for a report of 25,000 characters and for one full of ``` fences.
  - Adding an entry changes only the last part, or adds one: earlier parts stay byte for byte the same.
  - `sessionEnding` gives exit, error, start and end, tokens, cost, peak context, compactions, versions (temper's too) and keys by name and id only.
  - `reviewRecord` lists what each task did, then the minor findings, or `No minor findings.`
- [ ] **Step 2: Run them.** Expected: FAIL, modules not found.
- [ ] **Step 3: Implement.** Pack entries into parts greedily, in order. An entry too long for one part is cut at line ends, and each piece gets its own fence, longer than any run of backticks in it.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-123): write the status, notes and reports comments`

---

## Part 2: the tools the run uses

### Task 3: Putting the comments on the card

**Files:**
- Create: `lib/team/ticket-writer.ts`
- Modify: `lib/board.ts` (`postComment`, `comment`, `upload`), `test/helpers/fake-kaneo.mjs` (`PUT comment`: 403 for another author, 404 when unknown; a switch that stores a comment and then drops the connection)
- Test: `test/team-ticket-writer.test.mjs`, `test/board.test.mjs`

**Interfaces:**
- Consumes: `ticketComments`, `CardStory`
- Produces:
  - `board.comment(ref, markdown): Promise<{ id: string }>`, `board.editComment(id: string, markdown: string): Promise<void>`
  - `ticketWriter(board: Board, cardId: string, secrets: () => string[]): { write(story: CardStory): Promise<void> }`
  - `refusedForGood(err: unknown): boolean`: a `KaneoError` or upload refusal with status 400, 404, 413, 415 or 422

- [ ] **Step 1: Write the failing tests:** a first write makes three comments; a second with one changed edits only that one; the same story twice sends nothing; after a dropped connection the next write still leaves three; a new writer (a restart) finds the comments by their headings; a comment by a person that quotes a heading is not taken for temper's; a secret in a report never reaches Kaneo; 503 and a network error throw and are not `refusedForGood`, and 413 is.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Before making a comment, look for one that starts with `MARKER` and this heading. Remember ids and last texts in memory.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-123): keep three comments on the card up to date`
- [ ] **Step 6 (controller): check the real Kaneo.** Edit one of this run's own comments on TEMPER-123 through `PUT /comment/{id}` and read it back. If this version cannot, stop and tell the user.

### Task 4: Attaching a session's history

**Files:**
- Create: `lib/team/session-files.ts` (its upload code moves from `lib/watch/transcript-upload.ts`, which Task 9 deletes)
- Test: `test/team-session-files.test.mjs`

**Interfaces:**
- Consumes: `keepTranscript`, `uploadParts`, `buildRecord`, `recordParts`, `redactRecord`, `roleSessionFiles`, `sourceCopiesDir`
- Produces: `sessionFiles(options: Options, board: Board, card: Card)` returning
  - `attachStartMessage(session: { sessionId: string; startMessage: string }): Promise<Link[]>`
  - `attachHistory(order: RoleOrder): Promise<Link[]>`: the readable log, the raw log, stderr when there is any, and every committed file in the Researcher's sources folder
  - `deleteLocalCopies(sessionId: string): void`: stderr and snapshots; the kept transcript stays

- [ ] **Step 1: Write the failing tests:** each file is attached once, though a later one fails and the call is made again; nothing on the VM is deleted by a failed call; a secret in stderr, a source or the start message is redacted; no transcript at all gives a link-free result and a posted note; an oversized log is split.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement,** remembering finished uploads by session id and file name.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-123): attach each session's history to the card`

### Task 5: The worktree and its packages

**Files:**
- Create: `lib/team/repo-settings.ts`, `lib/team/card-worktree.ts`, `lib/team/install.ts`
- Modify: `lib/temper-md.ts` (`installValue`), `lib/watch/project-branch.ts` (export `slugOf`), `lib/land.ts` (export nothing new; `userIdentity` is already exported)
- Test: `test/team-repo-settings.test.mjs`, `test/team-card-worktree.test.mjs`, `test/team-install.test.mjs`, `test/temper-md.test.mjs`

**Interfaces:**
- Produces:
  - `readRepoSettings(host: GitHost, main: string): RepoSettings | Refusal`, with `RepoSettings = { install: string | null; gates: string[] }`; refused with no `- Install:` line, no `- Gates:` line, or no `.claude/skills/qa/SKILL.md`
  - `cardNames(card: Card): { slug: string; branch: string }`: slug `<ticket in lowercase>-<slugOf(title)>`, branch `feat/<TICKET>-<slugOf(title)>`
  - `existingBranch(ctx: Ctx, ticket: string): string | null`, in the clone or in the mirror's `origin/*`
  - `makeWorktree(ctx: Ctx, names): CardWorktree`, with `path`, `branch`, `head()`, `isOnBranch()`, `changedFiles()` (apart from `.scratch/`), `commitNote(invocation)`, `mergeBase(): { conflicts: string[] }`, `clearScratch()`, `read(file): string | null`, `files(): Set<string>`
  - `startInstall(options: Options, install: { ticket: string; command: string; worktree: string }): Install`, with `poll(): 'running' | { failed: string | null }` and `stop()`

- [ ] **Step 1: Write the failing tests**
  - Settings come from GitHub's main even when the clone's copy differs.
  - The worktree starts at GitHub's newest main, not the clone's old one. A branch only on GitHub is found, ignoring case. Titles `修正する` and one of 300 characters give valid, unique names.
  - `mergeBase` with a conflict names the files and leaves the worktree clean; when there is nothing new it makes no commit.
  - `clearScratch` leaves the files on disk, out of `HEAD` and in history; a second call with nothing tracked makes no commit.
  - temper's commits run no hook the repo or a role planted, and a clone whose config names a program is refused.
  - The install sees none of `SECRET_ENV`; one that fails gives its error line; one that hangs is stopped with all it started; `none` runs nothing.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The install runs `temper-gates --cwd <worktree> --gates <command> --compose-project <card's>` through `startSession`, with `withoutSecrets(env)` and the pid file `<ticket>.install.pid`. That gives the 20-minute limit, the process group and the clean-up after a crash, all of which exist already.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-123): make a card's worktree and install its packages`

### Task 6: Backup and the draft

**Files:**
- Create: `lib/team/backup.ts`
- Modify: `lib/githost/github.ts`, `lib/prs.ts`, `lib/upkeep.ts`, `test/helpers/fake-gh.mjs` (`pr create --draft`, `pr ready`, `api --method PATCH`)
- Test: `test/team-backup.test.mjs`, `test/githost.test.mjs`, `test/upkeep.test.mjs`, `test/prs.test.mjs`

**Interfaces:**
- Produces:
  - `host.openPr({ head, base, title, body, draft?: boolean })`, throwing `DraftsUnavailable` only when GitHub says the repo cannot have them
  - `host.describePr(number, { title, body }): void`, `host.markReady(number): void`
  - `PrRecord['phase']` gains `'building'`; `prs.track(rec)` takes an optional `phase`
  - `backup(ctx: Ctx, card: Card, worktree: CardWorktree, prs: PrStore): { run(): BackupResult }`, with `BackupResult = { prUrl: string | null; waiting: string | null; refused: string | null }`

- [ ] **Step 1: Write the failing tests:** nothing is pushed before the first commit; the first commit gives a push and one draft; later commits only push; nothing new sends nothing; GitHub down gives `waiting`, and the next run pushes all of it; a branch rewritten on GitHub gives `refused`, never a forced push; without drafts every commit is still pushed and no pull request opens; any other `pr create` failure is tried again. In upkeep, a `building` record sees merged and closed but never asks for checks or merges main.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** `DraftsUnavailable` matches GitHub's `Draft pull requests are not supported in this repository`.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-123): push every commit and open a draft pull request`

---

## Part 3: the team builds cards, and the old way goes

### Task 7: One role's round

**Files:**
- Create: `lib/team/round.ts`
- Modify: `lib/team/role-session.ts` (drop `writeNote` and `deleteNote`; refuse a note that is not on disk; `RoleNotStarted` carries `keys`), `lib/team/role-command.ts` (`BASH_MAX_TIMEOUT_MS`: 20 minutes for each gate)
- Test: `test/team-round.test.mjs`, `test/team-role-session.test.mjs`, `test/team-role-stop.test.mjs`

**Interfaces:**
- Consumes: `RoleStep`, `CardWorktree`, `startRole`, `readSessionResult`, `readDesign`, `readPlan`
- Produces:
  - `orderRound(card: CardOnTeam, step: RoleStep, worktree: CardWorktree): Round`, with `Round = { step; order: RoleOrder; startCommit: string }`; it commits the note, then takes the start commit
  - `CardOnTeam = { ticket; slug; base; criteria: string[]; gates: string[]; designFiles: string[] | null }`
  - `resultOfRound(options, card, round, ended, plan): { result: SessionResult; designFiles?: string[]; plan?: PlanTask[] }`; an accepted Architect or Tech lead whose design or plan cannot be read comes back as `refused`

- [ ] **Step 1: Write the failing tests:** `startRole` accepts the order for every role `nextStep` can give; each role's example handoff, committed by the fake Claude, is accepted, and `nextStep` then gives the right role; the design read is what the plan is checked against, and the plan's `Tests` are the Engineer's `testFiles`; an unreadable design and a plan with a file outside the design are refused; the note is in history and still there after the session; the Reviewer's range is the Engineer's start commit to its end commit; a failed start hands over its key record.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** `earlierSessionIds` is empty here: 4.5 brings second rounds.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-123): run one role's round and read what it made`

### Task 7b: Two changes the user asked for (2026-12-23)

**Files:**
- Modify: `lib/temper-md.ts`, `lib/team/repo-settings.ts`, `lib/land.ts`, `lib/bin/temper-gates.ts`, `lib/team/core/roles/architect.ts`, `lib/team/core/roles/tech-lead.ts`, `lib/team/core/roles/field-checks.ts`
- Test: `test/temper-md.test.mjs`, `test/team-repo-settings.test.mjs`, `test/land.test.mjs`, `test/gates.test.mjs`, and the tests of the two roles' reports

**What must be true:**
- An empty `- Gates:` line is refused with a clear message, everywhere temper reads it: before a card is built, at landing (the default branch's line and the card's own), and in `temper-gates` (from the file and from `--gates`). It never means no gates. `- Gates: none` is the way to say no gates, and the message says so. A line that is missing altogether keeps its own message.
- A report from an Architect or a Tech lead who also committed a file outside `.scratch/` is refused, naming the file, as other roles' stray commits already are (`otherCommitProblem`). The message is true for these two, who do commit a design or a plan.

- [ ] **Step 1: Write the failing tests** for each of the two, and see them fail.
- [ ] **Step 2: Implement,** with one place that decides what an empty value means.
- [ ] **Step 3: Run the tests again.** Expected: PASS.
- [ ] **Step 4: Commit** as `fix(TEMPER-123): refuse an empty gates line` and `fix(TEMPER-123): refuse code committed by the architect or tech lead`

### Task 8: The card build

**Files:**
- Create: `lib/team/claim.ts`, `lib/team/card-build.ts`
- Modify: `test/helpers/fake-claude.mjs` (script keys `<ticket> <role> <task>`; an action that commits a role's example report)
- Test: `test/team-claim.test.mjs`, `test/team-card-build.test.mjs`

**Interfaces:**
- Consumes: everything Tasks 1 to 7 produce
- Produces: `claimCard(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<CardBuild | null>` (null: the card went to Blocked), and `CardBuild`

**Carried from the reviews of tasks 1 to 3:**
- Save `<ticket>.story.json` before calling `write`. An older story would empty later parts of NOTES and REPORTS. Test a crash between the two.
- A card deleted from the board throws `no card matches …`, and `refusedForGood` is false for it. Notice a deleted card from the board's own list, never by retrying.
- `block` redacts its text: `errorText` and a stuck role's error reach `stopAfter` as they came.
- A step's cost is `'none'` when a role starts and `'unknown'` when a session's cost was never reported.
- `to` and `from` in the story carry their article ("the Architect", "QA"); `now` has no full stop.

**Carried from the reviews of tasks 4 to 7:**
- `attachStartMessage` and `attachHistory` return `{ links, missing }`. Put `missing` on the ticket (name, reason, where it is kept), and Block the card when Kaneo refused one (`refused: true`). A deleted card answers 404, so every file then looks refused: notice the deleted card first.
- Call `deleteLocalCopies` only after `attachHistory` has returned. It keeps missing files, not ones still waiting.
- Check `isOnBranch()` and `changedFiles()` before every `commitNote`, `mergeBase` and `clearScratch`, and stop the card when they are wrong. These throw while a role's merge is unfinished or a file is in the way, and would throw again at every retry.
- An entry in `mergeBase().conflicts` is a file, or git's own sentence when no file is named.
- A git error, an unsafe clone or worktree, and a branch that is gone all throw, also from `backup.run()`. Catch them, redact them and stop the card: only trouble reaching Kaneo or GitHub is worth a retry.
- `backup` takes the secrets as its fifth parameter. `refused` stops the card, `waiting` does not.
- `resultOfRound` takes the worktree as its last parameter. `endCommit` is `worktree.head()`, taken by the caller.
- `RoleNotStarted` carries `keys`; its message is not redacted, and a missing claude is its `cause` (`lib/watch.ts` looks for `ClaudeMissing` itself).
- `readRepoSettings` and `existingBranch` read the mirror as last fetched, so fetch first. `install: null` means start no install.

- [ ] **Step 1: Write the failing tests**
  - Claim: each reason not to build goes to Blocked with nothing made and no role started: not a lone Story, no criteria numbers, a branch already there, no install line, no QA file, cost limit reached.
  - A tick never waits on a running role. Before a role starts, NOTES and STATUS are on the card; after it ends, its report, how it ended and its files are, and only then is anything deleted or the next role started.
  - Kaneo down when a role ends: no next role, files kept; when it is back, everything is there once.
  - Kaneo refuses a file for good: Blocked, naming the file and where it is kept.
  - Each misbehaving role stops the card with its reason: writes nothing, a bad report, commits on another branch, leaves files behind, dies. So does an install that fails or changes a tracked file.
  - Cost limit reached between roles.
  - A card moved or deleted during a role: the role is stopped, its history is saved, and the card is left in the column the user chose.
  - `stop` ends the role, saves what it can and Blocks the card. After a kill, a card found In Progress goes to Blocked, and its STATUS no longer says a role is working.
  - The compose project is removed after each role, and the session key is swapped when due.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The story is saved to `<ticket>.story.json` at each write, so a restart can correct STATUS. `land` clears `.scratch/` again, writes `## Review record` on the card and adds `ready-to-land`; the landing that exists takes it from there. Each session keeps its time entry, its line in `sessions.jsonl` and its place in the card's `sessions`.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-123): build a story with the team, one step at a time`

### Task 9: The switch, and the end of the old way

**Files:**
- Modify: `lib/land.ts`, `lib/watch/{cycle,types,status,options,block,card-state,landing,pr-upkeep,session-environment}.ts`, `lib/settings.ts`, `lib/guard/`, `lib/relay.ts`, `lib/workflow.ts`, `lib/safe-git.ts`, `eslint-suppressions.json`, `test/helpers/watch-setup.mjs`
- Delete: the files under "Deleted" in Code design, with `test/{session-comment,watch-session-end,watch-supervision,watch-transcripts}.test.mjs`; move to the new path, or delete, each test in the other `watch-*` files that drives a card session
- Test: `test/watch-team.test.mjs`, `test/land.test.mjs`, `test/watch-upkeep.test.mjs`, `test/watch-pause.test.mjs`

**Interfaces:**
- Consumes: `claimCard`, `CardBuild`
- Produces: `Memo.build: CardBuild | null` in place of `Memo.session`; `block(o, ctx, card, needs: NeedsYou)`

- [ ] **Step 1: Write the failing tests** in `watch-team`, with the whole watcher, a fake Claude, a fake Kaneo and a real git repo:
  - Ready to In Review: the pull request is ready, `.scratch/` is not in it and all of it is in its history, a changed-files gate passes, and the card has its three comments and no NEEDS YOU.
  - A blocking Reviewer: Blocked, one NEEDS YOU, branch and draft kept.
  - Kaneo down for a while, then back: the same end as the first test.
  - A repo without drafts: commits arrive as they are made, and the pull request opens at the end.
  - The watcher stopped partway and started again: Blocked, and no second build.
  - The draft closed while a role works: the worktree is still there until the role has been stopped.
  - A second Ready card waits until the first is finished; `temper pause` is acknowledged only then.

  **Carried from the reviews of tasks 4 to 7:** `pushTicket` in `lib/land.ts` takes over the open draft and tracks it as `ci`, so it must describe it and mark it ready first. `firstErrorLine` cuts a failed gate's reason to 200 characters before it is redacted: redact first. `lib/team/session-files.ts` and `local-files.ts` replace `lib/watch/transcript-upload.ts`.

  In `land` and `watch-upkeep`: the draft gets its title, its text and is marked ready only after the gates pass; a failed land, red CI and a conflict go to Blocked with NEEDS YOU.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the switch,** then delete. For every name only the old path used (`fixRounds`, `tickMs`, `quietMs`, `endGraceMs`, `boardAccess`, ticket lines in `parseStreamLine`, `hasEnded`), search `lib`, `bin` and `test` and delete it where nothing is left.
- [ ] **Step 4: Run them again,** and `pnpm exec eslint . --prune-suppressions`. Expected: PASS, and `eslint-suppressions.json` is `{}`.
- [ ] **Step 5: Commit** `feat(TEMPER-123): build every card with the team and drop the old way`

### Task 10: Setup, cards and the README

**Files:**
- Modify: `commands/setup.md` (propose and write `- Install:`; say when the QA file is missing), `commands/project.md` and `skills/project-card/SKILL.md` (`- [ ] C1: …`), `.claude/temper.md` (`- Install: pnpm install --frozen-lockfile`), `README.md`, and any skill that names `temper:card`
- Test: `test/skills-text.test.mjs`, `test/credentials-text.test.mjs`, `test/package.test.ts`

- [ ] **Step 1: Write the failing tests:** the setup text's own `temper.md` example is read by `installValue`; the project text's own criteria example is read by `criteriaOf`; nothing in the repo names `temper:card` or `skills/card`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Write the text.** The README says how the team builds a card, what the three comments are, what makes a card stop, and that an install can read files on the VM until TEMPER-1.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `docs(TEMPER-123): explain the team run, the install line and criteria`

### After the last task (controller only)

- [ ] Run every gate once, then the whole-branch review, with the deferred minors in `.superpowers/sdd/plan/progress.md`.
- [ ] In the live test, check on the VM's git 2.43 that `mergeBase` works (built on 2.50), and what GitHub really says when it declines a push.
- [ ] In the live test, look at how Kaneo shows single line breaks in STATUS and NEEDS YOU, and check that the bot can edit its own comments.
- [ ] Live test on snrdev-temper-01, as the spec says. Change nothing on incus1, never use `--yes`, and answer no prompt for the user.
- [ ] Put the result and cost on TEMPER-123, and what 4.5 needs on TEMPER-124.
