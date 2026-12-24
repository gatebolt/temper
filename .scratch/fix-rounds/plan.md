# Slice 4.5a: a second try after a bad report. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A role whose report is refused gets one more try, told the exact reason, with its original note kept underneath. A second refusal sends the card to Blocked.

**Architecture:** The reasons for starting a role again are kept apart from its job note, so its keys, `to:` and `about:` never change. A second try is a new session in the same round, from the same start commit, with the first session's log still counting as proof.

**Tech Stack:** TypeScript on Node 26, `node --test`, git, Kaneo's REST API. No new dependency.

**Spec:** `.scratch/fix-rounds/spec.md` (4.5a only). The rules are in "Grill decision 3" on TEMPER-124, point 5.

**This is the first of two pull requests.** Slice 4.5b, fix rounds, has its own plan and spec: `plan-4.5b.md` and `spec-4.5b.md` beside this file. It starts from main after the user has merged this one.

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

| Session | Tasks | Ends with |
|---|---|---|
| 1 | 1, 2, 3, 4 | commits, a handover comment on TEMPER-124, then stop |
| 2 | "After the last task" | the gates, the whole-branch review, the live test, the pull request |

Session 1 does not push, open a pull request, run the gates or run the whole-branch review. Session 2 starts when the commits of all four tasks are in `git log`, after reading the newest handover comment on TEMPER-124.

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- Code reads clearly without comments; names say what they do; follow the conventions around it; invent nothing. No eslint-disable, no shims, no shortcuts. Any breach is a blocking finding.
- `lib/team/**` and `lib/watch/**`: 400 lines a file, 60 a function, complexity 12. `lib/team/core/**` does no I/O.
- No backward compatibility and no toggle.
- Going on after a restart is TEMPER-126: nothing here is saved for one, and a restart Blocks the card, as today.
- What no rule covers goes to Blocked with exactly what happened. No default carries on.
- Each new test is seen failing first. Fakes misbehave. Each join has a contract test.
- Commits: `feat(TEMPER-124): <what>`, lowercase, at most 80 characters, subject only. No Claude Code attribution. Commit after each task. Do not push.
- At most two fix rounds per review; what is left goes on TEMPER-124. Every ruling goes on TEMPER-124 as it is made.
- When a helper finishes, search its session log for a compaction. If there was one, a fresh reviewer checks that work again.
- `archive/TEMPER-107-team-decisions` is a starting point only: check every line against the spec, and keep only what this slice needs.
- **The user's API credit has run out (2026-12-24),** so the CI evals fail with a credit error until it is topped up. Don't change CI and don't skip the evals.
- Every git command temper runs in the clone or a worktree goes through `safeGit` or `runGit`, after the config is known to be safe.
- Everything written to the ticket is redacted before it is cut to size.

## Review Focus

1. **The first try left files uncommitted:** the second try goes on with them, and the card is not Blocked for a dirty worktree. (Task 3)
2. **The first try left the branch, or put something else in the worktree's place:** Blocked, and no second try. (Task 3)
3. **The refusal quotes many lines, or a secret:** the note keeps it in its one line, and the ticket has it redacted. (Tasks 1 and 3)
4. **The user moves, closes or deletes the card between the two tries:** no second session starts. (Task 3)
5. **The second try is refused for the same reason:** NEEDS YOU says both tries failed and gives both reasons. (Task 3)

## Code design

```
 a role ends ──► its history is saved on the card
                     │
       ┌─────────────┼──────────────────────────┐
   accepted     refused, or no report      crash, broken tool,
       │             │                     question, stuck
   next role    1st time ──► second try         │
                2nd time ──► Blocked          Blocked, as today

 second try = same round, same start commit, same job note
              + the reason on top + a new session
```

| File | Its one job, or its change | Lines |
|---|---|---|
| `lib/team/core/retry-note.ts` (new) | the text above a role's job note when it is started again | 35 |
| `core/types.ts`, `core/note.ts`, `core/rules.ts` | retry notes apart from the job note | 45 |
| `lib/team/round.ts`, `session-result.ts` | the second try: same start, new session, earlier log | 60 |
| `core/roles/field-checks.ts`, `core/handoff.ts` | stray commits, also under a question or a stuck report | 25 |
| `role-steps.ts`, `role-phases.ts`, `build.ts`, `build-phases.ts` | order the second try once the first is saved | 75 |
| `core/decisions/stops.ts`, `core/ticket/story-changes.ts` | both reasons for the user; `try 2 of 2` | 35 |
| `core/proof-refusals.ts`, `core/check-proof.ts`, `card-worktree.ts` | name the joined run; write the whole note file | 25 |

**Planned: about 300 lines of code. Times 2.5: about 750.** Tests are not counted.

```ts
// lib/team/core/types.ts
export type RetryNote = { reason: 'handoff-refused'; to: Role; about: About; why: string };
// lib/team/round.ts
export type FailedTry = { sessionId: string; why: string };
```

`RetryNote` has one reason here. 4.5b adds a decision, and TEMPER-125 an answer.

---

## Session 1: the second try

### Task 1: The reason above the job note

**Files:**
- Create: `lib/team/core/retry-note.ts`
- Modify: `lib/team/core/types.ts`, `note.ts`, `rules.ts`, `lib/team/card-worktree.ts` (`commitNote` writes the whole note file), `lib/team/round.ts` (`retryNotes: []`)
- Test: `test/team-note.test.ts`, `test/team-start-message.test.ts`, `test/team-card-worktree.test.mjs`

**Interfaces:**
- Consumes: `Note`, `noteText`, `headerLines`
- Produces:
  - `RetryNote` as above; `Invocation` gains `retryNotes: readonly RetryNote[]`, and `notePath` is set when there is a note or a retry note
  - `retryNoteText(retryNote: RetryNote): string`
  - `noteFileText(note: Note | null, retryNotes: readonly RetryNote[]): string | null`: retry notes first, the newest on top, a blank line between, then the note

- [ ] **Step 1: Write the failing tests**

```ts
const refused = { reason: 'handoff-refused', to: 'engineer', about: { role: 'engineer', task: 2, round: 2 }, why: 'tests is missing' };
test('a refused report stands above the job note, which stays as it was', () => {
  assert.equal(noteFileText(reviewNote, [refused]), [
    'Handoff refused:', 'from: watcher', 'to: engineer', 'about: engineer, task 2, round 2', 'attempt: 2 of 2', 'why: tests is missing', '',
    noteText(reviewNote),
  ].join('\n'));
});
test('a first job without a note gives only the reason', () => assert.equal(noteFileText(null, [refused]), retryNoteText(refused)));
test('neither gives no file', () => assert.equal(noteFileText(null, []), null));
test('a reason over many lines stays in its own line', () => assert.match(retryNoteText({ ...refused, why: 'a\nb' }), /^why: a b$/m));
```

In the start-message test, for every example of every role: the starting lines and the keys of a second try equal those of the first try, and the message names `Handoff refused:` as the file's first line.

- [ ] **Step 2: Run them and see them fail** — `node --test test/team-note.test.ts test/team-start-message.test.ts test/team-card-worktree.test.mjs`; expected: `noteFileText` is not exported.
- [ ] **Step 3: Implement.** Keys, `to:` and `about:` go on reading `note` alone.
- [ ] **Step 4: Run them and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): keep a role's job note when it is started again`

### Task 2: What a second try starts from, and stray commits

**Files:**
- Modify: `lib/team/round.ts`, `lib/team/session-result.ts`, `lib/team/core/roles/field-checks.ts`, `lib/team/core/handoff.ts`
- Test: `test/team-round.test.mjs`, `test/team-session-result.test.mjs`, `test/team-handoff.test.ts`

**Interfaces:**
- Consumes: Task 1
- Produces:
  - `Round` gains `failedTries: readonly FailedTry[]`
  - `secondTry(round: Round, why: string, worktree: CardWorktree): Round`: same step, round number, `startCommit` and `filesAtStart`; new session id and note file; `RoundFacts.earlierSessionIds` gets the first session
  - `whyTryAgain(result: SessionResult): string | null`: the refusal, or `it ended without writing a report`; null for anything else
  - `strayCommitProblem(role: Role, changedFiles: readonly string[]): string | null`, replacing `otherCommitProblem`; for every role but the Engineer and the Tech writer; `readHandoff` asks it for done, question and stuck reports

- [ ] **Step 1: Write the failing tests** on a real git repo:
  - a second try has the first's start commit, although the first try committed since;
  - a proof command that only the first try ran is accepted from its log;
  - a Tech lead commits code and is refused; its second try leaves the commit: refused again, naming the file; it reverts the commit: accepted;
  - an Architect commits code and then asks a question, or says it is stuck: refused, naming the file;
  - an Engineer that is stuck with committed code: accepted as stuck, as today;
  - `whyTryAgain` for each of the five kinds of result.
- [ ] **Step 2: Run the three files and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass.**
- [ ] **Step 5: Commit** — `feat(TEMPER-124): start a second try where the first one started`

### Task 3: The second try in the card build

**Files:**
- Modify: `lib/team/role-steps.ts`, `role-phases.ts`, `build.ts`, `build-phases.ts`, `core/decisions/stops.ts`, `core/ticket/story-changes.ts`, `test/helpers/build-rig.mjs` (`work` takes a list of sessions for a role, one for each start)
- Test: `test/team-second-try.test.mjs` (new), `test/team-stops.test.ts`, `test/team-build-failures.test.mjs`

**Interfaces:**
- Consumes: `secondTry`, `whyTryAgain`
- Produces: `EndedRole` gains `tryAgain: string | null`; `refusedTwice(who: string, tries: readonly FailedTry[], branch: string): NeedsYou`

- [ ] **Step 1: Write the failing tests** with the whole build and the fake Claude:
  - refused, then good: the card ends `ready-to-land` without NEEDS YOU; the second note file starts `Handoff refused:`, has the exact refusal, and the first note beneath;
  - refused twice in different ways: Blocked with both reasons, and no third session;
  - no report, then good: the card goes on; no report twice: Blocked;
  - the first try left a file uncommitted: the second try starts all the same;
  - the first try left the branch: Blocked, and no second try;
  - a crash, a broken tool, a question, a stuck role: Blocked at once, as today;
  - both sessions are in NOTES and REPORTS with their logs and costs, and STATUS says `try 2 of 2`;
  - the first session's history is on the card before the second starts, also when Kaneo is down in between;
  - the cost limit is reached after the first try: Blocked, and no second session;
  - the user moves the card to Backlog between the tries: no second session;
  - a second refusal with a secret in it: redacted in the note's comment and in NEEDS YOU.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** `save` gives the phase `ordered` with the second try, in place of `between`.
- [ ] **Step 4: Delete the old tests** that the first refused or missing report ends the card.
- [ ] **Step 5: Run the three files and see them pass.**
- [ ] **Step 6: Commit** — `feat(TEMPER-124): give a refused report one more try`

### Task 4: The refusal texts, the docs and one eval

**Files:**
- Modify: `lib/team/core/proof-refusals.ts`, `check-proof.ts`, `lib/team/briefs/shared.md` (a refused handoff is tried once more, and the note then says why), `README.md`
- Create: `evals/engineer-second-try/`
- Test: `test/team-check-proof.test.ts`, `test/team-briefs.test.ts`, `test/evals-layout.test.ts`, `test/skills-text.test.mjs`

- [ ] **Step 1: Write the failing test:** a failing test that ran only as `npm test | tail -5; node --test a.test.ts` is refused with that whole command in the text.
- [ ] **Step 2: Run it and see it fail; implement; see it pass.**
- [ ] **Step 3: Write the eval** in the shape of `evals/engineer-fix-round`: the note has a refusal above the job, and the report must be accepted by `readHandoff`. It is not run here.
- [ ] **Step 4: Write the README parts** in plain English: a refused report is tried once more, then Blocked. What it says about findings stays: that is 4.5b.
- [ ] **Step 5: Run the four files and see them pass.**
- [ ] **Step 6: Commit** — `feat(TEMPER-124): say exactly which run was refused`

**End of session 1:** handover on TEMPER-124, then stop.

---

## Session 2: after the last task

1. Run every gate in `.claude/temper.md` once.
2. **Whole-branch review** on the most capable model, looking at the joins first and comparing the code with "Code design". At most two fix rounds.
3. **Before the live test: how does Claude on snrdev-temper-01 sign in?** Find out whether it uses an API key or a Claude subscription, without printing any key: look only at whether a key is set and at the sign-in method, never at a value. If it needs API credit, stop and tell the user.
4. **Live test** on snrdev-temper-01 with temper-rig-ts, by `ssh incus1@incus1 "incus exec snrdev-temper-01 -- su - dev -c '…'"`. Nothing changes on incus1, `--yes` is never used, and no prompt is answered for the user. One role is made to write a bad report, by one wrong line in its brief on the VM only.
   - It passes when that role is started once more with the exact reason, its second report is accepted, and the card goes on.
   - If the wrong line makes the second report bad too, that shows the Blocked path: Blocked with both reasons. Both paths are wanted, so the line is put right for a second card.
   - The brief is put back. The result and the cost go on TEMPER-124.
5. Hand back to `temper:work-feature` at B6: check, then finish. Push once. The pull request says that 4.5b follows, and lists the rulings and every difference from "Code design". The pull request says that the eval checks are red only because the API credit has run out, once their logs show that this is the only reason, and that the user re-runs them after topping up, before merging. An eval that is red for any other reason is a finding.
6. **4.5b's plan and spec are attached to TEMPER-124** (2026-12-24), so finish may clear `.scratch/`. Write there what 4.5b needs to know; where this build changed a name they use, say so.
