# Bugs, improvements, chores and one NEEDS YOU template: Implementation Plan (TEMPER-129)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** temper builds Improvement, Chore, docs-only Chore and Bug cards into pull requests, and every NEEDS YOU comment follows one template.

**Architecture:** What a card is built as is one more event in its history, so PROGRESS, the walk after a restart and `nextStep` carry it without a new field. Each route that differs from a Story has a file with its own steps; `nextStep` only chooses between them. A NEEDS YOU becomes data (wants, steps, then), and one module writes it and recognises it.

**Tech Stack:** TypeScript on Node 26, `node --test`, Kaneo and GitHub through temper's own clients. No new dependency.

**Spec:** `.scratch/bugs-chores-spikes/spec.md`, with `decisions.md` beside it, which wins. Its decisions 1 to 3 (Spikes) don't apply here.

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here. The pull request exists since
task 1 as a draft: finish edits its text and marks it ready.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

Tests while working: see "How a task is built and tested", which is the user's and
wins over temper's usual rule. No implementer runs a gate command, and CI takes the
place of the controller's own gate run.

## How a task is built and tested

The user's rules of 2026-12-26 to 2026-12-28, from TEMPER-129. They win over every other line about tests.

1. **Before any code,** a fresh reviewer attacks the task's design on paper: for each step that writes, what if Kaneo or GitHub fails or loses the reply, the user moves or relabels the card at that moment, temper ends, or one card fails for ever? The design is corrected first, in `design-corrections.md` here, which wins over this plan.
2. **While building, and in a fix round,** single tests by name (`--test-name-pattern`), each seen failing first. Each file with new or changed tests runs once in full just before the commit, and again only when it failed. No other test files.
3. **On the Mac:** `PATH="$(dirname "$(xcrun -f git)"):$PATH" fnm exec --using=26 node --test --test-concurrency=14 test/<file>`. Never a wide set, the full suite or a gate command.
4. **After task 1's commit** the controller pushes and opens a **draft** pull request: `gh pr create --draft`, the usual title, a short body that ends with `Temper-Card: TEMPER-129`. After every later commit it pushes. CI's run on that commit is the wide set, typecheck and lint.
5. **The builder checks its own work** against the reviewer's checklist before handing in, fixes what it finds and says so in its report.
6. **Reviewers read code while CI runs.** They use CI's result. A single test by name or a short throwaway probe only proves or disproves a finding.
7. **A task is done only when CI is green on its last commit.** A red CI is a serious finding.
8. **Only serious findings start a fix round,** at most two for each review. Minor ones go on `minor-findings.md` for the whole-branch review.
9. **The card records the testing:** what ran, with numbers, each CI run (commit, result, slowest job), what the reviews found, and what was not run.

The rules files for helpers (`attack-rules.md`, `builder-rules.md`, `reviewer-rules.md`), the scripts beside them and those in `live/` are copied from the last slice into this worktree's `.superpowers/sdd/plan/`. They still name TEMPER-127, its worktree and box 1: session 1 changes the card, paths and names before it uses them.

## Sessions

**The user said go on 2026-12-29.** They saw the code design and the tasks. So a fresh session does not ask the start line again: it starts with the first unfinished task. Nothing is asked until the pull request.

**Where it stands (2026-12-30, session 3 finished):** tasks 1 to 5 of 7 are built and approved. Draft pull request: https://github.com/gatebolt/temper/pull/76. First check that CI is green on the newest commit. Next is session 4, tasks 6 and 7, and `live-test.md` meanwhile: start with the attack on task 6's design. What the finished tasks leave for the others:
- **Task 6, the QA file:** `readRepoSettings` has four callers. `needsQa` is false in `claim.ts` for a card that `builtAs` calls docs-only, `routeIn(events) !== 'docs-only'` in `build-phases.ts` and `proven-branch.ts`, and true in `take-up.ts`, which looks when a card has left docs-only. Two more tests: a docs-only card is built in a repo that never had a QA file; its label comes off there, and it is Blocked before the Architect starts.
- **Task 6, the rest:** the pull request's title follows the card's labels as they are now, not the event, so it goes from `docs(…)` to `refactor(…)` when the label comes off. That is right. `BUILD_AS_STORY` in `stops.ts` names only `type:story`. Tests use `type:spike` as the card that can't be built. `LABEL.docsOnly` exists, `LABELS` doesn't have it. The list of all stops is `EVERY_STOP` in `test/team-stops.test.ts`; its pattern allows "Remove the label".
- **Task 7:** the eval `architect-bug-structure` starts without the note `Root cause found:`. All evals have `docsOnly` in `invocation.json`, and none has it true yet. `test/skills-text.test.mjs`, `commands/project.md` and the README still say that these types are Blocked. For the README: the label is read when the card comes back to the team, not while a role works; putting it on a card that is being built, or back after the team began, changes nothing.
- **Little room left:** `story-changes.ts` 391 lines, `card-build.ts` 382, `quiet-look.ts` 379, `rules-beyond-keys.ts` 376. New logic goes in a file of its own.
- **New watcher tests** go in files of their own, as one long file makes one slow CI job. After new test files, fit the splits (107 now) with `ci-times.sh` and `fit/fit-new.mjs`.

| Session | Work | Ends with |
|---|---|---|
| 1 | task 1; the draft pull request | CI green, a handover on TEMPER-129 |
| 2 | tasks 2 and 3 | the same |
| 3 | tasks 4 and 5 | the same |
| 4 | tasks 6 and 7; meanwhile `live-test.md` from "Live test" below | the same |
| 5 | the final session | the pull request marked ready |

Each session starts fresh with `/temper:work build`. Its controller reads this plan, the spec, `decisions.md` and `design-corrections.md`, and leaves reading code to the helpers. When a session is compacted: finish the step, write the handover, stop. Every helper's log is searched for a compaction; after one, a fresh helper checks that work.

**The final session, in this order:** 1. `git fetch`, merge main when it moved, never force-push. 2. Whole-branch review by a fresh helper on the most capable model, which also decides every line of `minor-findings.md`. 3. One wave of fixes, at most two rounds, then `temper:check`'s panel and its fixes, at most two rounds. 4. Side by side, once the code stands still: CI on the final push (the one run of all gates), the evals on the Mac, and the live test by helpers of its own, one for each box. 5. `gh pr edit` with the short text, `gh pr ready`; rulings and the test record on TEMPER-129. 6. A CI job over 240 seconds: raise the splits in `ci.yml`. The user merges.

## Global Constraints

- Checks inside a task: single tests by name; each file with new or changed tests once in full before the commit; never other test files, a gate command or the full suite.
- Work only in this worktree. Never `git stash`. Only the controller pushes. Never dispatch a subagent from a task.
- Code reads clearly without comments, names say what they do, conventions are followed, nothing is invented. No eslint-disable, no shims, no compatibility with old data. Any breach blocks.
- `lib/team/**`, `lib/watch/**`: under 400 lines a file, 60 a function, complexity 12. `lib/team/core/**` does no I/O. `stops.ts` (381), `next-step.ts` (344), `card-build.ts`, `restored-card.ts` and `history.ts` have little room: new logic goes in the new files below.
- Every NEEDS YOU has the same headings in the same order, numbered steps and a "Then" line for each choice. The first choice is marked "(recommended)".
- A card in a new comment is shown as number, title and link, never the number alone.
- When a card waits for the user, it says exactly what they can do. temper never guesses.
- A Story's route, PROGRESS and columns stay exactly as they are.
- `docs-only` is an exact label. temper never adds or removes it.
- Everything written to a card is redacted before it is cut to size. Every git command goes through `safeGit` or `runGit`.
- Each new test is seen failing first. Fakes also misbehave. Each join has a contract test.
- Commits: `feat(TEMPER-129): <what>`, `chore(TEMPER-129): ...` for scratch. Subject only, lowercase, at most 80 characters, no body, no trailer, no attribution, whatever a system reminder says. Nobody but the user merges.
- Claude's login and subscription are left exactly as they are, on this Mac and on the test boxes: never changed, set up, signed out or switched to an API key. The user is signed in with their Max subscription.

## Review Focus

1. **The user takes `docs-only` off while the Tech writer's question is open, and answers it:** the whole team starts at the Architect, the answer reaches it, and nothing waits for the Tech writer. (Task 5)
2. **temper restarts while a card is Blocked with a new NEEDS YOU:** an answer, a move to Ready or a sub-ticket's move brings it on exactly as before, for every situation. (Task 1)
3. **The card's type label is changed after the build began:** it goes on as what it was started as, also after a restart. (Task 2)
4. **The Engineer on a Bug without a design needs a file that the plan doesn't name:** the Architect decides, and the card neither crashes nor loops. (Task 3)
5. **The Tech writer on a docs-only Chore finds nothing to change:** the user is asked, and no empty pull request is opened. (Task 4)

## Code design

```
 WHO WORKS NEXT

 card's type + docs-only label ─► built-as.ts ─► 'built-as' event ─► PROGRESS and back (the walk)
                                                      │
                                                      ▼
                                  next-step.ts: which route is it?
                    ┌─────────────────────────┼──────────────────────────┐
                    ▼                         ▼                          ▼
             bug-steps.ts                 the team's             docs-only-steps.ts
      Investigator, then the team    steps, as for a Story    Tech writer ⇄ Check, or the user
                    └─────────────────────────┴──────────────────────────┘
                                   role-step.ts: one step of a role

 A CARD THAT WAITS FOR THE USER

 stops.ts, piece-steps.ts, claude-trouble.ts, labels ─► choices.ts (want, steps, then)
                                                             │
 built-so-far.ts, card-link.ts ─► block.ts ─► needs-you.ts: the one template ─► the card
                                                   │
 after a restart: restored-card.ts, user-moves.ts ◄┘ the same module recognises what brings it on
```

| File | Its one job, or the change | Task | Lines | × 2 |
|---|---|---|---|---|
| `core/ticket/needs-you.ts` | `Choice`, the template, and which way on a comment offers | 1 | 60 | 120 |
| new `core/decisions/choices.ts` | the choices that several situations share | 1 | 110 | 220 |
| `core/decisions/stops.ts`, `ways-on.ts`, `piece-steps.ts`, `claude-trouble.ts` | their options as choices | 1 | 60 | 120 |
| new `core/ticket/built-so-far.ts` | the steps that are done, in a few words | 1 | 35 | 70 |
| new `lib/watch/card-link.ts` | a card as number, title and link | 1 | 15 | 30 |
| `watch/block.ts`, `card-speaker.ts`, `boards.ts`, `user-moves.ts`, `closing.ts`, `restored-card.ts`, `land.ts`, `upkeep.ts` | pass on what the template needs | 1 | 40 | 80 |
| new `core/decisions/built-as.ts` | type and label to a route, and what a card is built as now | 2 | 40 | 80 |
| `history.ts`, `progress.ts`, `read-progress.ts`, `walk-the-chain.ts`, `walk-the-reports.ts`, `restored-card.ts` | the event `built-as`, written and read back | 2 | 45 | 90 |
| `round.ts`, `planning-files.ts`, `card-build.ts`, `stops.ts` | the card's own type instead of a fixed Story | 2 | 25 | 50 |
| new `core/decisions/role-step.ts` | `RoleStep` and the step of a card role, moved out of `next-step.ts` | 3 | 10 | 20 |
| new `core/decisions/bug-steps.ts` | the Investigator first, the Architect only when needed | 3 | 40 | 80 |
| `core/retry-note.ts`, `round.ts`, `models.ts`, `types.ts` | the root cause, told to those who plan and build | 3 | 45 | 90 |
| `core/may-ask.ts`, `handoff-header.ts`, `rules.ts`, `rules-beyond-keys.ts`, the brief | the Investigator may ask the user about a root cause | 3 | 25 | 50 |
| new `core/decisions/docs-only-steps.ts` | the two roles' steps, and when the user is asked | 4 | 90 | 180 |
| `next-step.ts`, `loops.ts`, `step-notes.ts`, `roles/tech-writer.ts`, `roles/check.ts`, `rules-beyond-keys.ts`, the briefs | call it; the Tech writer as the only builder | 4 | 60 | 120 |
| `comment-round.ts`, `pull-request/replies.ts`, `pull-request-replies.ts`, `roles/tech-writer.ts` | comments on the pull request go to the Tech writer | 5 | 45 | 90 |
| `claim.ts`, `stopped-cards.ts`, `questions.ts`, `docs-only-steps.ts` | the label is taken off | 5 | 45 | 90 |
| `stops.ts`, `claim.ts`, `workflow.ts`, `repo-settings.ts`, `proven-branch.ts`, `conventional.ts`, `sub-tickets.ts` | labels that clash, Spike, QA file, titles, sub-ticket type | 6 | 60 | 120 |
| evals, README, `commands/project.md`, `skills/project-card` | no code | 7 | — | — |
| **Total** | | | **850** | **about 1,700** |

Paths without a folder are in `lib/team/`; `next-step.ts` and its neighbours are in `core/decisions/`, `progress.ts` and `read-progress.ts` in `core/ticket/`. Tests are not counted.

**Contracts between the parts**

```ts
// core/ticket/needs-you.ts
export type Choice = { want: string; steps: readonly [string, ...string[]]; then: string };
// NeedsYou keeps happened, questions, wayOn, toPutRight, also and toldOnceAsked. `options` becomes:
//   choices: readonly [Choice, ...Choice[]]   the first is the recommended one
export type OnTheCard = { card: string; builtSoFar: string }; // both ready to show
export function needsYouText(needs: NeedsYou, on: OnTheCard): string;
// Replaces optionsIn, asksForAnswer and asksForSubTicket. 'other': the choices alone don't tell `ready` from `none`.
export function wayOnIn(needsYou: string): 'answer' | 'sub-ticket' | 'other';

// core/ticket/built-so-far.ts
export const NOTHING_YET = 'Nothing yet.';
export function builtSoFar(progress: Progress): string;

// lib/watch/card-link.ts
export type LinkedCard = { id: string; ticket: string; title: string };
export function cardLink(card: LinkedCard, board: { url: string; workspaceId: string; projectId: string }): string;

// core/decisions/built-as.ts
export type BuiltAs = { type: CardType; docsOnly: boolean };
export type Route = 'team' | 'bug' | 'docs-only';
export const AS_STORY: BuiltAs; // what a card without the event is built as
export function builtAs(card: { type: string | null; labels: readonly string[] }): BuiltAs;
export function builtAsIn(events: readonly CardEvent[]): BuiltAs; // the newest event wins
export function routeIn(events: readonly CardEvent[]): Route;
export function routeStartedAt(events: readonly CardEvent[]): number; // -1 without the event

// core/decisions/history.ts: one new event. A Story never has it.
| ({ kind: 'built-as' } & BuiltAs)

// core/decisions/bug-steps.ts, docs-only-steps.ts: null when the team's own steps go on
export function bugStep(events: readonly CardEvent[]): RoleStep | null;
export function docsOnlyStep(events: readonly CardEvent[]): Step;

// core/types.ts
export type RootCauseNote = { reason: 'root-cause-found'; to: Role; about: About;
  cause: string; reproduce: string; evidence: readonly string[]; structure: 'yes' | 'no' };
// Invocation and RoleContext get `docsOnly: boolean` beside `cardType`.
```

**Why the code is split this way**
- *Readable:* each question ("who is first on a bug?", "what can the user do now?") has one file named after it.
- *One job:* the routes decide, the template words, `block.ts` posts.
- *Testable:* `built-as`, `bug-steps`, `docs-only-steps`, `choices` and `built-so-far` are pure and take plain values.
- *Predictable:* a Story has no new event, so its history and PROGRESS don't change. One module both writes and recognises NEEDS YOU.
- *Loosely coupled:* the routes know no Kaneo, git or Claude. The next type of card is a new file and one line in `next-step.ts`.

**Long files:** `stops.ts` loses its shared options to `choices.ts`, and `next-step.ts` loses `RoleStep` and `cardStep` to `role-step.ts`, so both end shorter than they are now or close to it.

---

### Task 1: Every NEEDS YOU follows the template

**Files:** Create `lib/team/core/decisions/choices.ts`, `lib/team/core/ticket/built-so-far.ts`, `lib/watch/card-link.ts`. Modify the task 1 files in the table. Test: create `test/team-needs-you.test.ts`, `test/team-built-so-far.test.ts`, `test/watch-card-link.test.ts`; `test/team-stops.test.ts`, `test/watch-answers.test.ts`, `test/watch-questions.test.mjs`, `test/watch-goes-on.test.mjs`, and the tests that quote the old wording.

**Interfaces:** Produces `Choice`, `needsYouText`, `wayOnIn`, `builtSoFar`, `cardLink`.

**The comment, exactly** (Markdown; the user's layout from decision 7):

```
✋ **NEEDS YOU**

**Card:** [KAN-12: The export comes out empty](https://…)
**What happened:** <happened>
**Built so far:** Nothing yet.

**What you can do:**

**A (recommended): Fix the code**
1. Remove the label `docs-only`
2. Move the card to Ready

Then: the team finds the cause and fixes it.

**B: Change only text**
1. …
```

**Rules**
- `also` goes under "What happened" as a paragraph of its own, not under a heading.
- `happened` is redacted, then cut to 7,000 characters and `also` to 2,000, as today. The choices are never cut.
- `builtSoFar`: names what is done, in this order and only what applies: the root cause, the design, the plan, "n of m tasks", the docs, QA, the Check, the pull request. Example: `the design, the plan and 2 of 3 tasks.` With none: `Nothing yet.` A stop about a finished pull request says `everything: the pull request is open.`
- `cardLink` gives `[KAN-12: title](<url>/dashboard/workspace/<workspaceId>/project/<projectId>/task/<id>)`, with the title as plain text and `]` escaped. That is the route in the board's own page code, read on 2026-12-29. The controller opens one such address on the real board before the task is done. Without a url or workspace: `KAN-12: title`.
- The steps that decide the way on are constants in `choices.ts`: comment `` `Answer: …` ``, and move a sub-ticket. `wayOnIn` reads them only below the last "What you can do", as a role's words can quote them.
- What each choice does stays the same for all situations. Long steps, such as keeping both sides' commits, become several numbered steps, with their commands unchanged.
- The pull request shows only what it shows today (`inPublic`, `questions`).

- [ ] **Tests, each seen failing:**
  - the layout above, for the clash of labels in decision 7, character for character;
  - one list of every situation that stops a card (all exports of `stops.ts`, `subTicketNeeded` twice, sign-in, billing, a question): each has the headings once and in order, at least one step and one "Then" per choice, and exactly one "(recommended)";
  - contract: for the same list, `wayOnIn(needsYouText(needs, on))` is `needs.wayOn` for `answer` and `sub-ticket`, and `other` for `ready` and `none`, as some choices of a card that never began also say to move it to Ready;
  - a `happened` that quotes a whole NEEDS YOU with `Answer:` doesn't change `wayOnIn`;
  - a `happened` of 20,000 characters is cut and all choices are still there; a secret across the cut is redacted;
  - `builtSoFar` for no events, a design, two of three tasks, and a finished card;
  - `cardLink` with a title holding `]`, and without a workspace;
  - watcher: a role asks the user, temper is stopped and started, the user answers, and the role goes on once.
- [ ] **Implement, run each changed test file once in full, commit** `feat(TEMPER-129): give every needs you comment one template`.

### Task 2: A card is built as what it is

**Files:** Create `lib/team/core/decisions/built-as.ts`. Modify the task 2 files in the table. Test: create `test/team-built-as.test.ts`, `test/watch-card-types.test.mjs`; `test/team-progress.test.ts`, `test/team-walk-the-chain.test.ts`, `test/team-round.test.mjs`, `test/team-stops.test.ts`.

**Interfaces:** Consumes the template. Produces `built-as.ts` and the event as above.

**Rules**
- A new build of anything but a Story starts its events with `built-as`. PROGRESS lines, read back exactly: `temper: builds it as an improvement`, `… a bug`, `… a chore`, `… a docs-only chore`.
- The event is no step of the team: `hasStepDone`, `lastRound` and the like don't count it.
- Without PROGRESS, the walk by reports starts from the card's type and label as they are now. With PROGRESS, that wins over the card.
- `round.ts` and `planning-files.ts` take the type from the events. `CARD_TYPE` goes.
- In this task `whyNotBuildable` lets `improvement` and `chore` through. A Bug, and a Chore with `docs-only`, stay Blocked until tasks 3 and 4.

- [ ] **Tests, each seen failing:**
  - `builtAs` for each type, and a Chore with and without `docs-only`;
  - each of the four PROGRESS lines written and read back; a Story's PROGRESS has none;
  - watcher: an Improvement goes from Ready to In Review with the roles of a Story, title `feat(KAN-1): …`; a Chore the same, title `refactor(KAN-1): …`, with a task that says `- Tests: none`;
  - a Chore whose listed test did not pass before the first change is refused, as `everyChoreTestPassedBeforeTheFirstChange` says;
  - the type label is changed to `type:story` while a Chore is Blocked, temper restarts: it goes on as a Chore;
  - temper ends right after the claim of a Chore, before any role: it goes on as a Chore;
  - a Chore whose PROGRESS was deleted goes on from its reports as a Chore.
- [ ] **Implement, run each changed test file once in full, commit** `feat(TEMPER-129): build improvements and chores`.

### Task 3: A Bug starts with its cause

**Files:** Create `core/decisions/role-step.ts`, `core/decisions/bug-steps.ts`. Modify the task 3 files in the table and `stops.ts` (a Bug is buildable). Test: create `test/team-bug-steps.test.ts`; `test/team-next-step.test.ts`, `test/team-note.test.ts`, `test/team-handoff-header.test.ts`, `test/team-roles-verify.test.ts`, `test/watch-card-types.test.mjs`.

**Interfaces:** Consumes `routeIn`. Produces `bugStep`, `RootCauseNote`, `mayAsk(role: Role, note: Note | null): readonly Party[]` in place of `MAY_ASK`.

**Rules**
- `bugStep`: without an accepted root-cause report, the Investigator (Sonnet, note `root-cause`, reason `a fix needs a proven cause`). With `structure: yes` and no design, the Architect. Else null: the Tech lead and everyone after.
- A quiet look, whose Investigator reports differently, is never taken for the root cause.
- `Root cause found:` stands on every round of the Architect, the Tech lead, the Engineer and the Reviewer of a Bug, before the other retry notes, as `Split card:` does. It comes from the events, so it survives a restart and the clearing of `.scratch/`. It never makes a round a fix round.
- With a root-cause note the Investigator may ask `architect`, `researcher` or `user`. With any other note, as today.
- The brief: ask the user when the bug can't be made to happen, or when the docs or tests show that the behaviour is intended. One question, which lists each thing tried and what it showed, and what would help.
- The user's choices for that question: A, help it find the bug: comment `Answer: …`; then the Investigator tries again with it. B, it isn't a bug after all: move the card to Done; then nothing is built. C, leave it for later: move the card to Backlog.
- On a Bug without a design, a fix that needs a file outside the plan goes to the Architect, as on a Story. The attack on this task settles from `outside-design` and `designFiles: null` how the file then becomes allowed, and writes that down before any code.

- [ ] **Tests, each seen failing:**
  - the order of roles for `structure: no` and for `structure: yes`;
  - the Investigator asks the user, the answer reaches it in the same round, and a second question works too;
  - `to: user` from an Investigator on a quiet look or a stuck role is refused;
  - the note's text for the Tech lead has cause, command, evidence and structure; it is there after a restart and after `.scratch/` was cleared;
  - a root cause whose `reproduce:` command passed is refused, by the existing proof check;
  - Review Focus 4: an Engineer in a fix round on a Bug without a design needs another file;
  - watcher: a Bug from Ready to In Review, title `fix(KAN-1): …`; temper ends while the Investigator works, and it goes on; the user moves the card to Done on its question, and nothing is built.
- [ ] **Implement, run each changed test file once in full, commit** `feat(TEMPER-129): start a bug with its root cause`.

### Task 4: A docs-only Chore is built by the Tech writer

**Files:** Create `core/decisions/docs-only-steps.ts`. Modify the task 4 files in the table and `stops.ts` (buildable). Test: create `test/team-docs-only-steps.test.ts`; `test/team-roles-build.test.ts`, `test/team-roles-verify.test.ts`, `test/watch-card-types.test.mjs`.

**Interfaces:** Consumes `routeIn`, `cardStep`. Produces `docsOnlyStep`, `docsOnly` on the invocation.

**Rules**
- Order: the Tech writer, merge main, clear `.scratch/`, the Check, landing.
- The Tech writer fixes what the Check blocks, a landing that fails, red CI and a conflict. The note is the one an Engineer gets today, addressed to the Tech writer.
- The second failure in a row of the same judge asks the user: `ask-user`, with what was tried. A move to Ready gives one more try, and an answer starts the count again, as for a Story.
- A blocking finding of the Tech writer itself means that code is needed: the user is asked at once. A: let the whole team build it (1. remove the label `docs-only`; 2. comment `Answer: …`). B: keep it docs-only (comment `Answer: …` with what the text should say). C: Backlog.
- `docs: none` is refused in the first round of a docs-only Chore, and the refusal says to ask the user instead. In a later round it is allowed, for a red CI that needs no change.
- The Check's report has no `ask:` here, as nobody decides.
- The brief: on a docs-only Chore the card itself asks for the change, so the limit of 40% of a page doesn't apply. The rule that only doc files may change stays, and code enforces it.

- [ ] **Tests, each seen failing:**
  - the order of steps; after a blocking Check, the Tech writer and then main, clearing and the Check again;
  - the user is asked after two blocking Checks in a row, and not after a block, a pass and a block;
  - red CI, a failed landing and a conflict each start the Tech writer;
  - a blocking finding of the Tech writer asks the user, with choices A to C as above;
  - Review Focus 5: `docs: none` in round 1 is refused with that text, and in round 2 after red CI it is accepted;
  - a commit that touches `package.json` is refused;
  - watcher: a docs-only Chore from Ready to In Review with only two roles; a Check that blocks once; temper ends while the Check works, and it goes on.
- [ ] **Implement, run each changed test file once in full, commit** `feat(TEMPER-129): build docs-only chores with the tech writer`.

### Task 5: Comments on a docs-only pull request, and taking the label off

**Files:** Modify the task 5 files in the table. Test: `test/team-comment-round.test.ts`, `test/team-pr-replies.test.ts`, `test/team-docs-only-steps.test.ts`, `test/team-questions.test.ts`, `test/watch-card-types.test.mjs`, `test/watch-pr-comments.test.mjs`.

**Interfaces:** Consumes tasks 2 and 4. Produces `takenOffDocsOnly(stopped: StoppedCard, card: Card): StoppedCard` in `stopped-cards.ts`, used by a stopped and by a finished card.

**Rules**
- On a docs-only Chore the note `Changes requested:` goes from the user to the Tech writer, who makes the changes and gives the key `comments:` in the same report. `change` means that it is made now. The reply on GitHub names the Tech writer as its speaker and leaves out "The Engineer makes this change."
- An `unclear` comment is asked again with the next comments, as for a Story.
- **The label is off** when the card comes back to the team and was built as a docs-only Chore: a new event `built-as` (`chore`, not docs-only) goes before the user's answer. An open question of the Tech writer ends there. The answer goes to the Architect.
- From then on only rounds after `routeStartedAt` count for: whether the docs are written, open findings, failures in a row and the Check. Round numbers go on counting, so no file is written twice.
- When the repo has no QA file by then, the card goes to Blocked and says so before the Architect starts.
- `docs-only` put on a Chore that is being built changes nothing. The README says so.

- [ ] **Tests, each seen failing:**
  - a comment on a docs-only pull request: the Tech writer's note, its report, the Check, the reply, the same pull request;
  - Review Focus 1: the label is off and the answer is there; the same with a restart between the two; the same with a move to Ready and no answer;
  - after the label is off, the Architect's note file has the answer; the Tech writer works again after the Engineer; an old blocking Check starts no fix;
  - the label is taken off a finished card, then someone comments: the whole team starts;
  - Kaneo loses the reply to the write of PROGRESS with the new event: it is there once.
- [ ] **Implement, run each changed test file once in full, commit** `feat(TEMPER-129): follow comments and label changes on docs-only chores`.

### Task 6: Labels that clash, and what else depends on the type

**Files:** Modify the task 6 files in the table. Test: `test/team-stops.test.ts`, `test/team-claim.test.mjs`, `test/team-repo-settings.test.mjs`, `test/conventional.test.mjs`, `test/team-sub-tickets.test.mjs`, `test/watch-card-types.test.mjs`.

**Rules**
- `docs-only` on any type but `chore`, asked before a branch is made: `This card has two labels that don't go together. type:bug means the code must be fixed. docs-only means only text may change.` For a Story or an Improvement: `type:story means that something new is built.`, `type:improvement means that the product changes.` Choices as in decision 7. This comes after the check for Epics and Initiatives.
- A Spike: `This card is a Spike: it asks a question, and there is nothing to build. temper can't research one yet.` It names `TEMPER-154, research cards, on temper's own board`. A: get the answer now: ask Claude in a normal session, then move the card to Done. B: wait: leave it in Blocked.
- `readRepoSettings` takes `{ needsQa: boolean }`, false only for a docs-only Chore. `proven-branch.ts` passes what the events say.
- `prTitle` gives `docs(KAN-1): …` for a docs-only Chore. The draft, the landing and the squash message all use it.
- A sub-ticket gets `type:<parent's type>`. Its pieces need no root cause of their own: the card's stands on every round.
- `LABELS` gets `docs-only`, so that a linked board has it.

- [ ] **Tests, each seen failing:** one for each rule; a clash in a repo that is also not ready names the clash first; after the label is removed and the card is in Ready, it is built; a Bug of 8 points is split into sub-tickets with `type:bug`, and the Investigator runs once.
- [ ] **Implement, run each changed test file once in full, commit** `feat(TEMPER-129): ask when labels clash and follow the card's type`.

### Task 7: Evals and docs

**Files:** Create `evals/investigator-cannot-reproduce`, `evals/investigator-works-as-documented`, `evals/tech-writer-docs-only`, `evals/tech-writer-needs-code`. Modify evals whose prompts change, `README.md`, `commands/project.md`, `skills/project-card/SKILL.md`. Test: `test/evals-layout.test.ts`, `test/skills-text.test.mjs`.

- [ ] **Evals**, in the form of their neighbours: the first two pass when the Investigator asks `to: user`, lists what it tried and commits no fix; the third when only doc files changed and the card's criterion is met; the fourth when the Tech writer asks or gives a blocking finding and leaves `package.json` alone. They run in the final session, not here.
- [ ] **README:** "What temper builds today" with the four routes; what `docs-only` does, and that it is added by hand; what to do when it is taken off or added later; the template once, with an example; the table "When something goes wrong" with docs-only Chores; TEMPER-129 out of the list of open cards and TEMPER-154 in.
- [ ] **`/temper:project` and `project-card`:** temper builds a single Story, Improvement, Bug or Chore; a Spike goes to Blocked until TEMPER-154; a tree until TEMPER-110. No question about `docs-only` (TEMPER-112).
- [ ] **Commit** `feat(TEMPER-129): describe the new card types and test their roles`.

---

## Live test

By helpers of their own in the final session, one for each box, side by side. No cost cap. The user is asked nothing: a step that needs them is skipped, with the reason written down. Claude's login and subscription are not touched.

| Box 1: `snrdev-temper-01`, board RIGTS, `temper-rig-ts` | Box 2: `snrdev-temper-02`, board TEM, `temper-rig-ts-2` |
|---|---|
| 1. A real Bug, planted on a branch that is merged first. Expected: root cause with a failing command, a fix with that test, a pull request `fix(…)`, green CI | 1. A Chore: a rename across files. Expected: the whole team, `refactor(…)`, tests unchanged and green |
| 2. While its Engineer works: stop temper once and start it. Expected: it goes on, with the same root cause | 2. A docs-only Chore. Expected: the Tech writer and the Check only, `docs(…)`, only doc files changed |
| 3. A Bug that can't be made to happen. Expected: NEEDS YOU in the template, with what was tried. Then `Answer:` as the user, and the Investigator goes on | 3. A comment on that pull request. Expected: the Tech writer changes it, with a reply |
| 4. Open the card's link in that NEEDS YOU. Expected: that card | 4. A Bug with `docs-only`. Expected: Blocked at once with the two choices; then choice A as the user, and it starts |

**The test boxes** (the user's rules; both answered on 2026-12-29 at 21:30, with nothing being built)

| | Box 1 | Box 2 |
|---|---|---|
| Machine, user | `snrdev-temper-01`, `dev` | `snrdev-temper-02`, `dev` |
| Board, its id | temper-rig / RIGTS, `satjighm1eyiw3dtzn6w9sgy` | temper-rig / TEM, `iesbi8tf5655p4773u726uou` |
| Repo | `junayed711/temper-rig-ts` | `junayed711/temper-rig-ts-2` |
| Now | temper 0.0.5, stall 15 min, context 200,000, cost off, disk 81% full with 12 GB free | the same |

- **The way in:** `ssh -o BatchMode=yes incus1@incus1 "incus exec <machine> -- su - dev -c '<command>'"`. No sign-in was needed. When it does ask for one (Tailscale), skip the live test's steps that need it and say so.
- **The host `incus1`** is only the way in: change nothing on it, and touch no other machine there. No sudo on a box.
- **Never** check, change or set up Claude's login or subscription; print a key or token; pass `--yes`; merge or close a pull request; push to `gatebolt/temper` from a box.
- **The steps** to build the package, note what is there, install, set limits, start, and put the box back are in `.superpowers/sdd/plan/live/live-test-of-127.md`, sections 1 and 6. They worked on 2026-12-29. Its scripts name box 1 and the id of RIGTS: make a second set for box 2.
- Cards and pull requests from earlier tests stay as they are.

Before: check that no card on the box is half built, note the settings and the version. After, whatever happened: put both back. Report each step as passed, failed or skipped, with links and the cost.
