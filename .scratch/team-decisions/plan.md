# Team decision logic Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One pure function that decides what the team does next on a card, plus the format changes it needs so that it never guesses.

**Architecture:** The formats in `lib/team/core/` gain a header (`from`, `to`, `about`), new note reasons and a few role keys. A new folder `lib/team/core/decisions/` holds the logic: `decide` sends each event to one handler, handlers ask `nextStep` what the card needs, and every start and block goes through one module. Nothing outside `lib/team/core`, `lib/team/briefs`, `evals` and `scripts/eval-*` changes.

**Tech Stack:** TypeScript run by Node 26 (`node --test`), no new dependency.

**Spec:** `.scratch/team-decisions/spec.md`; exact file examples: `examples.md` and `examples-2.md` beside it.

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

## Code design

```
                      decisions/decide.ts      event → one handler
                              │
     ┌──────────────┬─────────┼─────────┬──────────────┐
session-end.ts  quiet-sessions.ts  questions.ts  failures.ts  board-events.ts
     └──────────────┴─────────┼─────────┴──────────────┘
                              ▼
                      next-action.ts       start, block, carry on (every start and block)
                              │
        ┌───────────────┬─────┴─────────┬───────────────┐
  pipeline.ts     split-card.ts    display.ts     escalate.ts
        │                                               │
  step-notes.ts   models.ts                             │
        └───────────────┬───────────────────────────────┘
                  card-history.ts      questions over the card's finished handoffs
                        │
                  decisions/types.ts ──► the formats (types, note, header, may-ask, split)

  user-moves.ts and exits.ts stand alone: they turn a card's comments and a process's end into events.
```

Arrows point one way; there are no cycles, and nothing imports I/O.

| File | Its one job | ~lines |
|---|---|---|
| `core/header.ts` (new) | the `from`, `to`, `about` lines: write, read, check | 80 |
| `core/may-ask.ts` (new) | who each role may ask | 20 |
| `core/split.ts` (new) | read the Tech lead's `split:` pieces | 50 |
| `core/restart.ts` (new) | the text of a restart: answer, retry, refused handoff | 40 |
| `core/types.ts`, `note.ts`, `handoff.ts`, `rules*.ts`, `roles/*` (change) | the formats, as today | +200 |
| `decisions/types.ts` | facts, counters, events, actions, settings | 140 |
| `decisions/card-history.ts` | what the finished handoffs say, in order | 100 |
| `decisions/models.ts` | which model runs each session | 40 |
| `decisions/pipeline.ts` | the next step for a card | 150 |
| `decisions/step-notes.ts` | the note a step's role is given | 90 |
| `decisions/escalate.ts` | when a fix loop needs someone senior, then the user | 70 |
| `decisions/next-action.ts` | start a session, block the card, carry on with who is waiting | 130 |
| `decisions/questions.ts` | send a question, bring back an answer | 90 |
| `decisions/session-end.ts` | what a session's end leads to | 150 |
| `decisions/failures.ts` | stuck roles, the Investigator's report, failed landings | 110 |
| `decisions/quiet-sessions.ts` | looks at a quiet session | 90 |
| `decisions/split-card.ts` | whether a split is complete, and its action | 60 |
| `decisions/board-events.ts` | what the user's moves, answers and change requests lead to | 90 |
| `decisions/decide.ts` | the entry: event to handler, no-rule block | 60 |
| `decisions/display.ts` | labels, comments, the Blocked note | 130 |
| `decisions/user-moves.ts` | the card's column and comments to an event | 50 |
| `decisions/exits.ts` | a finished process to how it ended | 40 |

**Contracts**
- `decide(facts, counters, event, settings): Decision`. Total and pure.
- `facts.handoffs`: every accepted `done` handoff, in the order the sessions ended. "Is it later than" is a position in this list, never a comparison of round numbers.
- `facts.freshSessionId`: the caller gives a new id each call; a start carries it, and the counters hold it before anything is spawned. At most one session starts per decision.
- `event.session-ended.result`: the caller runs `readHandoff`, and for an Architect or Tech lead also `readDesign` or `readPlan`; any refusal arrives here as a `Refusal`.
- `counters.waiting`: a stack of sessions to carry on with. Questions, blocks, pauses and parking all push; answers and moves pop.

**Why this split, against TEMPER-98 §10**
- *Readable:* each file answers one question named by its file. The story of a card is `pipeline.ts`, read top to bottom.
- *One job:* no file over ~150 lines, no function over ~40.
- *Testable:* plain data in, plain data out. Every scenario is a call to `decide`.
- *Predictable:* handlers are a table keyed by event, so TypeScript refuses an event without one. No rule means a block with the reason.
- *Separation:* no Kaneo, git, Claude flag or file path here. `exits.ts` reads typed fields that Claude Code documents, not error wording.
- *Coupling:* the formats know nothing of the decisions. Slice 7 adds project events by adding handlers and `nextStep` stages.
- *Right-sized:* a list and a stack. No state-machine library, no classes.

**Old code:** nothing is replaced. `lib/watch/` is untouched; slice 6 switches over.

**Decisions made here, for the user to see**
1. An Architect or Tech lead that is only answering gives `answer:`, and its normal keys only when it changed the design or the plan.
2. When the base is merged before QA, that is its own action with its own event (`base-merged` or `conflict`), so a failed merge never leaves QA recorded as running.
3. A login, billing or account error pauses the watcher and tells the user, like a broken tool that affects every card.
4. Looking at a quiet session that itself fails counts as a look with no progress.
5. A product fault found before there is a plan goes to the user, since there is no Engineer to fix it yet.

## Global Constraints

- `lib/team/core/**` imports no Node built-in and none of board, kaneo, session, safe-git, githost. ESLint enforces it.
- Caps: 400 lines a file, 60 a function, complexity 12. No eslint-disable, no re-export shims, no `any`, no non-null assertions.
- Code reads without comments. A comment only gives a reason the code cannot.
- A file name says what the file does without opening it (user, at the start of the build).
- `decide` never throws and never changes its inputs.
- Fixed values: 3 questions a task, 3 a card (settings), 2 hops, 2 tries, 3 looks with no progress, 15 quiet minutes (setting), same finding after 2 rounds, any after 3, 5 points.
- Test files are `test/team-*.test.ts`, run with `node --test <file>` on Node 26 (`eval "$(fnm env)" && fnm use 26`).
- Commits: `feat(TEMPER-107): <lowercase what>`, subject only, at most 80 characters, no body, no trailer.
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- When `lib/team/briefs/**`, a role's rules or `evals/**/invocation.json` change, run `node scripts/eval-prompts.ts` and commit what it writes.

## Review Focus

1. The same session's end arrives twice, as after a watcher restart: the second changes nothing and uses no try. (Task 6)
2. A session crashes after it was given an answer: the retry still carries the answer. (Task 8)
3. The user answers and moves the card to Ready together: one start, with the answer. (Task 7)
4. A change request arrives while a round is running: it is not marked handled, and starts a round later. (Task 10)
5. The Tech lead's answer adds a task to the plan mid-build: finished tasks stay finished and the new one is built. (Task 8)

---

### Task 1: Notes that say who, to whom and about what

**Files:**
- Create: `lib/team/core/header.ts`, `lib/team/core/restart.ts`
- Modify: `lib/team/core/types.ts`, `note.ts`, `rules.ts`, `roles/*.ts` (example notes), `scripts/eval-case.ts`, `scripts/eval-shapes.ts`, `evals/*/invocation.json`
- Test: `test/team-note.test.ts`, `test/team-header.test.ts`, `test/team-restart.test.ts`, `test/team-start-message.test.ts`, `test/eval-scripts.test.ts`

**Interfaces — Produces:**
```ts
// types.ts
export type Party = Role | 'watcher' | 'user';
export type About = { role: Role | null; task: TaskRef; round: number };
export type NoteHeader = { from: Party; to: Role; about: About };
type Findings = [Finding, ...Finding[]];
export type Note = NoteHeader & (
  | { reason: 'root-cause' } | { reason: 'investigate'; problem: string }
  | { reason: 'quiet-session'; quietMinutes: number; runningNow: string | null; log: string; lastLook: string | null }
  | { reason: 'fault-found'; cause: string; evidence: string[] }
  | { reason: 'question'; questions: string[] }
  | { reason: 'decision-needed'; why: string; findings: Finding[] }
  | { reason: 'review-blocking'; task: TaskRef; round: number; findings: Findings }
  | { reason: 'docs-blocking' | 'check-blocking'; findings: Findings }
  | { reason: 'qa-failed'; level: QaLevel; failures: [string, ...string[]] } | { reason: 'qa-level'; level: QaLevel }
  | { reason: 'changes-requested'; changes: [string, ...string[]] }
  | { reason: 'land-failed'; detail: string } | { reason: 'ci-failed'; log: string }
  | { reason: 'conflict'; files: [string, ...string[]] }
);
export type Restart = NoteHeader & (
  | { reason: 'answer'; questions: string[]; answer: string }
  | { reason: 'retry' | 'handoff-refused'; attempt: 1 | 2; why: string; savedCommit: string | null }
);
export type NoteFile =
  | { note: null; restarts: readonly []; notePath: null }
  | { note: Note | null; restarts: readonly Restart[]; notePath: string };
// Invocation: a reviewer has reviewRange `${string}..${string}`; every other role has null.
// header.ts
export function aboutText(about: About): string;     // "engineer, task 2, round 1" | "the whole card, round 1"
export function headerLines(header: { from: Party; to: Party; about: About }): string[];
// restart.ts
export const RESTART_PREFIXES: Record<Restart['reason'], string>; // 'Answer:' 'Retry:' 'Handoff refused:'
export function restartText(restart: Restart): string;
// note.ts
export function noteText(note: Note | null, restarts?: readonly Restart[]): string; // restarts first, blank line between, the note last
export function noteFirstLine(note: Note | null, restarts?: readonly Restart[]): string;
```
`answer` and `wip-saved` leave `Note`. New prefixes: `Quiet session:`, `Fault found:`, `Decision needed:`, `Changes requested:`. `Review blocking` on the card reads `Review blocking on the whole card, round <r>:`.

- [ ] **Step 1: Write the failing tests.** In `team-note.test.ts`, one table row per reason with its whole text. These three are exact:
```ts
test('a quiet session note', () => assert.equal(noteText({ reason: 'quiet-session', from: 'watcher', to: 'investigator',
  about: { role: 'engineer', task: 2, round: 1 }, quietMinutes: 15, runningNow: 'node --test test/import.test.ts, for 14 minutes',
  log: '~/.claude/projects/x/3f2a.jsonl', lastLook: null }), [
  'Quiet session:', 'from: watcher', 'to: investigator', 'about: engineer, task 2, round 1', 'quiet for: 15 minutes',
  'running now: node --test test/import.test.ts, for 14 minutes', 'log: ~/.claude/projects/x/3f2a.jsonl', 'last look: none'].join('\n')));
test('an answer repeats its question', () => assert.equal(restartText({ reason: 'answer', from: 'architect', to: 'engineer',
  about: { role: null, task: 2, round: 1 }, questions: ['Own file?'], answer: 'yes' }), [
  'Answer:', 'from: architect', 'to: engineer', 'about: task 2, round 1', 'question: Own file?', 'answer: yes'].join('\n')));
test('a refused handoff keeps the original job underneath', () => {
  const text = noteText(reviewNote, [refused]);
  assert.match(text, /^Handoff refused:\n[^]*attempt: 2 of 2\nwhy: tests is missing\n\nReview blocking on task 2, round 1:\n/);
  assert.match(text, /- blocking: R1 /);
});
```
Also: several questions become a `question:` key with `- ` items; `savedCommit` prints `saved work: <sha>`, and no line when null; a `findings` list is printed only when not empty; `findingIdsOf` still reads the job note.
- [ ] **Step 2:** `node --test test/team-note.test.ts test/team-header.test.ts test/team-restart.test.ts` → FAIL, `header.ts` not found.
- [ ] **Step 3: Implement.** The note section of `rulesBlock` appears whenever `notePath` is not null. `eval-shapes.ts` gets one field check per new reason, plus `restarts`, `from`, `to`, `about`.
- [ ] **Step 4:** Update every `invocation.json` that has a note, give all of them `restarts`, run `node scripts/eval-prompts.ts`, then `node --test test/team-*.test.ts test/eval-scripts.test.ts test/evals-layout.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): give every note a from, to and about`.

### Task 2: Handoffs that say who, to whom and about what

**Files:**
- Create: `lib/team/core/may-ask.ts`
- Modify: `lib/team/core/header.ts`, `handoff.ts`, `done-handoff.ts`, `types.ts`, `rules.ts`, every `roles/*.ts` example, `lib/team/briefs/shared.md`, `briefs/researcher.md`
- Test: `test/team-header.test.ts`, `test/team-handoff.test.ts`, `test/team-roles-*.test.ts`, `test/team-start-message.test.ts`, `test/team-briefs.test.ts`

**Interfaces — Produces:**
```ts
export const MAY_ASK: Record<Role, readonly Party[]>;   // may-ask.ts; the table in examples.md §2
export type QuestionHandoff = HandoffName & { kind: 'question'; to: Party; questions: string[] };
// header.ts
export function expectedAbout(name: Pick<HandoffName, 'task' | 'round'>, note: Note | null): About;
export function replyTo(role: Role, context: RoleContext): Party;
```
Rules: `from` is the role in the file name. `about` is the note's, for `question`, `investigate`, `quiet-session` and `decision-needed`; otherwise the session's own task and round with no role. `to` on a done handoff is the asker for a `question` note, `user` for a spike's Researcher with no note, otherwise `watcher`; on a stuck handoff `watcher`; on a question one of `MAY_ASK[role]`. The three are the first keys, in that order.

- [ ] **Step 1: Write the failing tests.** Exact refusals:
```ts
'from: architect, but this is the engineer\'s handoff'
'to: expected "to: watcher"'
'about: expected "about: task 2, round 1"'
'a handoff starts with from, to and about'
'to: a reviewer asks one of architect, tech-lead, researcher: user'
```
Plus: for every role, its examples read back as done, a stuck handoff and a question handoff parse with the header, and `rulesBlock` prints the three exact lines for that session; for every role and party, a question is accepted exactly when `MAY_ASK` lists it.
- [ ] **Step 2:** `node --test test/team-header.test.ts test/team-handoff.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `otherEndingsSection` says who this role may ask. In `shared.md`, "name who should answer it" becomes the `to:` line; `researcher.md` loses "The role that asked keeps working while you look". Keep both inside their word budgets.
- [ ] **Step 4:** Regenerate the eval prompts; `node --test test/team-*.test.ts test/eval-scripts.test.ts test/evals-layout.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): give every handoff a from, to and about`.

### Task 3: The keys the decisions need

**Files:**
- Create: `lib/team/core/split.ts`
- Modify: `roles/architect.ts`, `roles/tech-lead.ts`, `roles/check.ts`, `roles/investigator.ts`, `roles/reviewer.ts` (example range), `rules-beyond-keys.ts`, `briefs/{architect,tech-lead,check,investigator,reviewer}.md`
- Test: `test/team-split.test.ts`, `test/team-roles-planning.test.ts`, `test/team-roles-verify.test.ts`

**Interfaces — Produces:**
```ts
export type SplitPiece = { points: 1 | 2 | 3 | 5; name: string; criteria: string[] };
export const SPLIT_PIECE_LINE = '<points> points — <name> — C1, C2';
export function readSplit(items: readonly string[], criteria: readonly string[]): SplitPiece[] | Refusal;
```
- Architect and Tech lead, on a `question` or `decision-needed` note: `answer` required, their normal keys optional but all or none.
- Tech lead: `points` over 5 needs `split` and forbids `plan` and `tasks`; 5 or less needs `plan` and `tasks` and forbids `split`.
- Check: `ask` (`architect|tech-lead`) required when `verdict: blocking`, refused when clean. Investigator: `ask` required on `path: C`, refused on A and B.
- Investigator on a `quiet-session` note: `look` (`working|stuck`), `progress` (`yes|no`, required when working, refused when stuck), `cause`, `evidence`.
- `readSplit` refuses fewer than 2 pieces, a piece over 5, an unknown criterion and one in two pieces. A singular `1 point` is accepted.

- [ ] **Step 1: Write the failing tests:** one accept and one exact refusal for each rule above, the examples from `examples.md` §2, §6 and `examples-2.md` §8 word for word, and that each session's rules block shows the example matching its note. The Reviewer's second-round example now has the task's whole range, `9b2e0d1..7a3c9e2`, and a test that a `still` finding in a file the fix did not touch is accepted when that file is in the task's range.
- [ ] **Step 2:** `node --test test/team-split.test.ts test/team-roles-planning.test.ts test/team-roles-verify.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Texts: `tech-lead.md` writes the split instead of asking, and asks the user only when no split covers every criterion in pieces of 5 or less; `investigator.md` gains the look as its third job, saying `progress: no` when it cannot tell; `check.md` says how to choose `ask`; `architect.md` says how to answer; `reviewer.md` says the range is the whole task.
- [ ] **Step 4:** Regenerate the eval prompts; run the team and eval tests → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): add the answer, ask, look and split keys`.

### Task 12: Clearer test keys, and a summary on every handoff (built straight after Task 3)

Asked for by the user on 2026-12-22, for slice 5.

**Files:**
- Modify: `lib/team/core/types.ts`, `header.ts`, `handoff-lines.ts`, `handoff-header.ts`, `handoff.ts`, `rules.ts`, `roles/*.ts`, `lib/team/briefs/*.md`, `evals/**` (scaffold helpers, graders, prompts), `scripts/eval-*.ts` where they name the keys
- Test: every `test/team-*.test.ts` and eval test that names the keys

**Interfaces — Produces:**
```ts
export type HandoffName = { task: TaskRef; role: Role; round: number; sessionId: string };      // unchanged
// DoneHandoff, StuckHandoff and QuestionHandoff each gain:  summary: string
```
- The Engineer's `red:` is now `test-failed-before-code:` and `tests:` is now `test-passed-after-code:`. Same shapes, proofs and checks. The start message says beside each key what it means: "this test was run before the code was written, and it failed"; "this test was run after the code was written, and it passed".
- `summary:` is the fourth line of every handoff, done, stuck or question: one plain sentence saying what the role did and how it came out, then each ruling on the same line. Missing, empty or written as a list is refused, saying what is expected.
- It replaces "the last line you print is your summary" in `shared.md`, and "Say anything else in your summary line" in `rules.ts` points at the key.
- No old name is left, and no old name is accepted: `red:` and `tests:` are unknown keys.

- [ ] **Step 1: Write the failing tests:** each kind of handoff without `summary` is refused; each kind returns it; an Engineer's handoff with `red:` or `tests:` is refused as an unknown key; the rules block shows both meanings and the summary line; every role example has a summary.
- [ ] **Step 2:** `node --test test/team-handoff.test.ts test/team-roles-build.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Rename grader files that carry an old key's name. Check with a search of `lib/team`, `evals`, `scripts` and `test/team-*` that neither old key is left.
- [ ] **Step 4:** Regenerate the eval prompts; run the team and eval tests → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): name the test keys clearly and add a summary line`.

### Task 4: Decision types, models and how a session ended

**Files:**
- Create: `lib/team/core/decisions/types.ts`, `models.ts`, `exits.ts`
- Test: `test/team-models.test.ts`, `test/team-exits.test.ts`

**Interfaces — Produces:**
```ts
// types.ts
export type ReviewRange = `${string}..${string}`;
export type SessionPlan = { role: Role; task: TaskRef; round: number; model: Model; reason: string;
  note: Note | null; restarts: readonly Restart[]; reviewRange: ReviewRange | null };
export type Session = SessionPlan & { sessionId: string };
export type Waiting = { session: SessionPlan; because: string };      // because: why it stopped, for its Retry note
export type ChangeRequest = { id: string; text: string };
export type CardFacts = {
  type: CardType; labels: readonly string[]; criteria: readonly string[]; base: string; headCommit: string;
  handoffs: readonly DoneHandoff[]; plan: readonly PlanTask[] | null;
  qaFile: 'present' | 'missing' | { comesFrom: string };
  dependsOnBlocked: boolean; isSplitPiece: boolean;
  costUsd: number; costLimitUsd: number | null; freshSessionId: string };
export type Counters = {
  running: Session | null; looking: Session | null; waiting: readonly Waiting[];
  stopping: { because: string; then: 'retry' | 'wait' } | null;
  failures: readonly string[];                      // causes of this step's failed tries
  looksWithoutProgress: number; lastLook: string | null;
  questions: { card: number; tasks: Record<string, number> };
  investigated: boolean; faults: number; landingFailures: number;
  freshFrom: number;                                // handoffs before this index predate the user's last answer
  decidedLoops: readonly LoopKey[];
  taskStarts: Record<string, string>; handledChangeRequests: readonly string[];
  limitSaid: boolean; split: boolean; closed: boolean };
export type LoopKey = `review:${TaskRef}` | 'docs' | 'qa' | 'check' | 'fault' | 'landing';
export const NEW_CARD: Counters;
export type SessionEnd = { kind: 'finished' } | { kind: 'died'; error: string } | { kind: 'stopped' }
  | { kind: 'usage-limit'; resetsAt: number | null } | { kind: 'outage' } | { kind: 'no-access'; error: string };
export type Event =
  | { kind: 'claimed' } | { kind: 'moved-to-ready' } | { kind: 'answered'; answer: string } | { kind: 'parked' } | { kind: 'closed' }
  | { kind: 'session-ended'; sessionId: string; end: SessionEnd; result: Handoff | Refusal | null; savedCommit: string | null; costUsd: number }
  | { kind: 'quiet'; minutes: number; runningNow: string | null; log: string }
  | { kind: 'base-merged' } | { kind: 'conflict'; files: [string, ...string[]] }
  | { kind: 'land-failed'; detail: string } | { kind: 'ci-failed'; log: string }
  | { kind: 'changes-requested'; requests: [ChangeRequest, ...ChangeRequest[]] };
export type Action =
  | { kind: 'start'; session: Session } | { kind: 'stop'; sessionId: string }
  | { kind: 'merge-base' } | { kind: 'ready-to-land'; reviewRecord: string }
  | { kind: 'split'; pieces: readonly SplitPiece[]; reviewFrom: string }
  | { kind: 'block'; text: string } | { kind: 'done' } | { kind: 'comment'; text: string }
  | { kind: 'label' | 'unlabel'; name: string }
  | { kind: 'pause'; until: number | null; reason: string } | { kind: 'wait'; reason: string };
export type Decision = { actions: readonly [Action, ...Action[]]; counters: Counters };
export type TeamSettings = { questionsPerTask: number; questionsPerCard: number; quietMinutes: number };
// models.ts
export const ROLE_MODEL: Record<Exclude<Role, 'engineer' | 'reviewer'>, Model>;
export function engineerModel(planned: Model, round: number): Model;   // round 1 as planned, one step up each round
export function reviewerModel(engineer: Model): Model;                 // Haiku → Sonnet, Sonnet → Opus, Opus → Opus
export const CARD_FIX_MODEL: Model;                                    // 'Sonnet'
// exits.ts
export type ProcessEnd = { stoppedByWatcher: boolean; resultIsError: boolean | null; errorText: string;
  apiError: string | null; apiStatus: number | null; rateLimit: { status: string; resetsAt: number | null; errorCode: string | null } | null };
export function sessionEnd(end: ProcessEnd): SessionEnd;
```
`exits.ts` reads the documented fields only (`SDKRateLimitEvent`, `SDKAssistantMessageError`, `api_error_status`, https://code.claude.com/docs/en/agent-sdk/typescript). Order: a good result is `finished`; stopped by the watcher; `rejected` or `rate_limit` is `usage-limit`, but `credits_required` is `no-access`; `overloaded`, `server_error` or a status of 500 and over is `outage`; `authentication_failed`, `oauth_org_not_allowed`, `account_on_hold`, `billing_error`, `cloud_credential_error` are `no-access`; anything else `died`.

- [ ] **Step 1: Write the failing tests:** a table for each function covering every line above, plus: a good result after a `rejected` event is `finished`; an error text that says "rate limit" with no typed field is `died`; `resultIsError: null` (no result) is `died`.
- [ ] **Step 2:** `node --test test/team-models.test.ts test/team-exits.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run them → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): add the decision types, models and session ends`.

### Task 5: The next step for a card

**Files:**
- Create: `lib/team/core/decisions/card-history.ts`, `pipeline.ts`, `step-notes.ts`
- Test: `test/team-pipeline.test.ts`, `test/helpers/team-cards.ts`

**Interfaces — Consumes:** Task 4's types and models. **Produces:**
```ts
export type Step = { kind: 'run'; plan: SessionPlan } | { kind: 'merge-base' } | { kind: 'land' }
  | { kind: 'ask-spike'; handoff: DoneHandoff } | { kind: 'impossible'; reason: string };
export function nextStep(facts: CardFacts, counters: Counters, baseMerged?: boolean): Step;
export const DOCS_ONLY = 'docs-only';
export function isDocsOnly(facts: CardFacts): boolean;     // a chore with the label
// card-history.ts
export function lastOf(handoffs, role: Role, task: TaskRef): { at: number; handoff: DoneHandoff } | null;
export function finishedTasks(facts: CardFacts): PlanTask[];          // last review clean and after its last build
export function blockingRun(handoffs, role, task, from: number): DoneHandoff[]; // the unbroken run of blocking results at the end
// test/helpers/team-cards.ts
export function card(changes?: Partial<CardFacts>): CardFacts;
export function done(role: Role, task: TaskRef, round: number, fields?, findings?, previous?): DoneHandoff;
```
A handoff that only answers a question or a decision completes no step: the design step needs a `design` key, the plan step a `plan` key, the root cause a `reproduce` key.

Order, each step needed when its last good handoff is missing or older than what it judges:
1. Spike: Researcher, then `ask-spike`.
2. Bug: Investigator with `root-cause`; Architect only on `structure: yes`. Others: Architect. Docs-only: skip to 5.
3. Tech lead. Done with no readable plan is `impossible`.
4. Each plan task in order: Engineer, Reviewer of that round; blocking means Engineer at round + 1.
5. Tech writer, after the last task review. Blocking `W` findings: Engineer on the card, Reviewer, Tech writer.
6. QA, after the last Engineer card round and Tech writer; `merge-base` first unless `baseMerged`. Failed criteria: Engineer on the card; failed docs: Tech writer; both: in that order; then QA again. Skipped for docs-only and when the QA file comes from another card.
7. Check, last of all. Blocking: Engineer on the card, or the Tech writer when docs-only.
8. `land`.

Notes: the Engineer gets blocking findings only; a later-round Reviewer, Tech writer or Check gets all of its own last findings; first QA gets `qa-level` 1, later QA `qa-failed`. A Reviewer's range is `taskStarts[task]..headCommit`.

- [ ] **Step 1: Write the failing tests:** one test per numbered line and per note rule; every one of the 5 card types from its first step; a stale review of an older round never completes a newer one; a task-2 build does not reopen task 1; bug 1: `the Engineer of a fix round is given the findings` for each of review, docs, QA and Check.
- [ ] **Step 2:** `node --test test/team-pipeline.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `nextStep` is a list of stage functions, each `Step | null`; the first that answers wins.
- [ ] **Step 4:** Run it → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): work out the next step for a card`.

### Task 6: decide, from claim to landing

**Files:**
- Create: `lib/team/core/decisions/decide.ts`, `next-action.ts`, `session-end.ts`, `display.ts`, `board-events.ts`
- Test: `test/team-decide-walk.test.ts`, `test/team-display.test.ts`, `test/helpers/team-walk.ts`

**Interfaces — Consumes:** Task 5. **Produces:**
```ts
export function decide(facts: CardFacts, counters: Counters, event: Event, settings: TeamSettings): Decision;
// next-action.ts: the only place that makes a start or a block
export function start(facts, counters, plan: SessionPlan, actions?: Action[]): Decision;
export function block(facts, counters, blocked: Blocked, resume: Waiting | null): Decision;
export function nextAction(facts, counters, baseMerged?: boolean): Decision;   // whoever waits on top, else nextStep
// display.ts
export type Blocked = { from: Party; about: About | null; why: string[]; options: string[]; recommended: number };
export function blockedText(blocked: Blocked): string;
export function roleComment(session: Session, end: { costUsd: number; summary: string | null; how: string }, totalUsd: number): string;
export function reviewRecord(handoffs: readonly DoneHandoff[]): string;  // every review and check, minor findings included
export function labelChanges(labels: readonly string[], prefix: string, name: string | null): Action[];
```
- `start` checks the cost limit first, records `running` with `facts.freshSessionId`, the task's start commit when a fix loop opens, and the `role:` label. `block` clears that label. A handler with no rule blocks with `decide has no rule for <event>: <why>`.
- `claimed`: a missing QA file blocks a card whose steps include QA; a card that depends on a Blocked one waits; a running session waits.
- An ended session id that is neither `running` nor `looking` is a `wait`. A good handoff counts however the process ended, and is added to `facts.handoffs` when the caller has not yet.
- The role comment's `summary` is the handoff's `summary:` line, or null when there is no readable handoff.
- Labels: `role:<role>`, `tasks:<finished>/<total>`, `points:<n>`.

- [ ] **Step 1: Write the failing tests.** `team-walk.ts` gives `walk(card, script)`: it feeds each start's own `ROLE_SPECS` example text through `readHandoff` and back into `decide`, and returns the sessions started. Then:
```ts
for (const [type, roles] of Object.entries({
  story: 'architect tech-lead engineer reviewer tech-writer qa check',
  improvement: 'architect tech-lead engineer reviewer tech-writer qa check',
  chore: 'architect tech-lead engineer reviewer tech-writer qa check',
  bug: 'investigator tech-lead engineer reviewer tech-writer qa check',
})) test(`a ${type} goes from claim to landing`, () => assert.equal(walk(type).roles.join(' '), roles));
```
with the docs-only Chore (`tech-writer check`), a Bug with `structure: yes`, a Spike up to its block and through its answer to `done`; Review Focus 1 (`a second end of one session changes nothing`); bug 20 (`a card moved to Ready still waits on a Blocked card`); each cost, QA-file and no-rule block; label tests, including the Investigator's.
- [ ] **Step 2:** `node --test test/team-decide-walk.test.ts test/team-display.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Handlers are `{ [K in Event['kind']]: Handler<K> }`; events of later tasks go to the no-rule block until then.
- [ ] **Step 4:** Run them → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): decide each step from claim to landing`.

### Task 7: Failed tries, pauses and the user's moves

**Files:**
- Create: `lib/team/core/decisions/user-moves.ts`
- Modify: `session-end.ts`, `board-events.ts`, `next-action.ts`
- Test: `test/team-decide-retries.test.ts`, `test/team-user-moves.test.ts`

**Interfaces — Produces:**
```ts
export type CardOnBoard = { column: string; labels: readonly string[]; blockedAt: string | null;
  comments: readonly { authorId: string; text: string; createdAt: string }[] };
export function userEvent(card: CardOnBoard, userId: string): Event | null;
```
- Died, refused or missing handoff: first time the same session again (fresh id) with a `retry` or `handoff-refused` restart, attempt 2, its earlier answers kept, an older retry dropped; second time `block`, listing both causes, with the session waiting.
- `stopped` by the watcher: the same session again, attempt unchanged, no failure counted. Usage limit or outage: `pause`, session waiting, said once until another end; `claimed` then carries on. `no-access`: `pause` and `block`.
- `answered` clears `failures`, `questions`, `decidedLoops`, `faults`, `landingFailures`, `investigated`, sets `freshFrom`. `moved-to-ready` keeps the last failure, so the role gets one try.
- `parked` stops the running session and waits; `closed` stops it and nothing starts again.
- `userEvent`: on a Blocked card the user's latest `Answer:` after `blockedAt` wins over any column move; never on a `watchdog` card; only `userId` counts; an empty `Answer:` is none.

- [ ] **Step 1: Write the failing tests** for each line above, plus: bug 5 (`two unusable plans block, and an answer or a move starts the Tech lead again`); bug 11 (`a pause is in the counters`); Review Focus 3; a card whose `docs-only` label was removed starts the Architect with the answer.
- [ ] **Step 2:** `node --test test/team-decide-retries.test.ts test/team-user-moves.test.ts` → FAIL.
- [ ] **Step 3: Implement.** On going on, a waiting Tech writer or Check with no plan on a card that is no longer docs-only is dropped, and its answer goes to the next step.
- [ ] **Step 4:** Run them and `test/team-decide-walk.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): retry once, pause on limits and follow the user's moves`.

### Task 8: Questions, answers and loops that do not converge

**Files:**
- Create: `lib/team/core/decisions/questions.ts`, `escalate.ts`
- Modify: `session-end.ts`, `display.ts`
- Test: `test/team-decide-questions.test.ts`, `test/team-decide-escalate.test.ts`

**Interfaces — Produces:**
```ts
export function ask(facts, counters, question: { asker: SessionPlan; to: Party; questions: string[]; note: Note }, settings): Decision;
export function bringAnswer(facts, counters, answer: { from: Party; text: string }): Decision;  // pops the asker
export function escalation(facts, counters, loop: LoopKey): 'continue' | 'expert' | 'user';
```
- To the user instead of the expert when: the count passes its cap; the chain already has 2 hops; the expert is already in the chain.
- An expert's done handoff with a role waiting brings its answer: `answer`, or the Researcher's `recommendation`.
- Loops: a review or docs finding `still` blocking in its second round, or 3 blocking results in a row; a second QA failure in a row; a second blocking Check in a row. First: `decision-needed` to the Tech lead, or to the Check's `ask`, with the next fix session waiting and its findings intact. After a decision, the next failure goes to the user. A clean result clears the loop.
- Comments: `Engineer asked the Architect: …`, `Architect answered the Engineer: …`.

- [ ] **Step 1: Write the failing tests** for each line, plus: the chain Engineer → Architect → Researcher and back; bug 3 (`a blocking review with new findings each round stops at 3`); Review Focus 2 and 5; an asker that is a round-2 Reviewer still has its findings to answer after the answer.
- [ ] **Step 2:** `node --test test/team-decide-questions.test.ts test/team-decide-escalate.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run them and the walk → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): route questions and settle loops`.

### Task 9: Stuck and quiet sessions

**Files:**
- Create: `lib/team/core/decisions/failures.ts`, `quiet-sessions.ts`
- Modify: `session-end.ts`
- Test: `test/team-decide-failures.test.ts`, `test/team-decide-quiet-sessions.test.ts`

**Interfaces — Produces:**
```ts
export function investigate(facts, counters, stuck: SessionPlan, handoff: StuckHandoff): Decision;
export function actOnReport(facts, counters, report: DoneHandoff): Decision;
export function lookAtQuiet(facts, counters, event, settings): Decision;
export function actOnLook(facts, counters, ended): Decision;
```
- Stuck: Investigator with `investigate`; stuck again before a step completes: the user. A done step clears `investigated`.
- Path A: `block`; `every card` also `pause`, and the block says why. B: `fault-found` to the Engineer of that task or card at the next round, second time `decision-needed` to the Tech lead, then the user; with no plan, a docs-only card or someone else waiting, the user. C: `decision-needed` to `ask`, the stuck role waiting.
- Quiet: under `quietMinutes` or already looking: `wait`. Else start an Investigator in `looking`, `running` untouched. `progress: yes` resets the count; `no`, or a look that failed, adds one, and the fourth counts as stuck. Stuck: `stop`, then the end counts as a failed try with the cause. A look that ends after its session did is ignored; a session that ends while looked at stops the look.

- [ ] **Step 1: Write the failing tests** for each line, plus: bug 4 (`a session that hangs every time blocks after two tries`); a session looked at 8 times with progress is never stopped; bug 19 (`a tool broken for every card says why on the card`).
- [ ] **Step 2:** `node --test test/team-decide-failures.test.ts test/team-decide-quiet-sessions.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run them, the walk and the failures tests → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): investigate stuck roles and look at quiet ones`.

### Task 10: Splits, landings and change requests

**Files:**
- Create: `lib/team/core/decisions/split-card.ts`
- Modify: `failures.ts`, `board-events.ts`, `session-end.ts`
- Test: `test/team-decide-split.test.ts`, `test/team-decide-landing.test.ts`

**Interfaces — Produces:**
```ts
export function splitProblem(pieces: readonly SplitPiece[], facts: CardFacts): string | null;
export function splitCard(facts, counters, pieces): Decision;
```
- A criterion is finished when every task covering it is. Each unfinished one is in exactly one piece; a finished one is in none. A problem is a refused handoff. `reviewFrom` is the unfinished task's start commit, else `headCommit`. After the split every event but `closed` waits. On a split piece, the user.
- `land-failed`, `ci-failed`, `conflict`: Engineer on the card with that note, `ready-to-land` off; the second since the user's last answer goes to the Tech lead, the third to the user.
- `changes-requested`: only requests not yet handled; one Engineer round for all of them; handled only in a decision that starts it.

- [ ] **Step 1: Write the failing tests** for each line, plus: bug 18 (`each landing failure's note has its own first line`); bug 23 (`a card is split once`); bug 10 and Review Focus 4; after each landing round the Reviewer, QA and Check run again.
- [ ] **Step 2:** `node --test test/team-decide-split.test.ts test/team-decide-landing.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Handlers now cover every event.
- [ ] **Step 4:** Run every `test/team-*.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-107): split big cards and fix what fails to land`.

### Task 11: Total, never stuck, and joined up

**Files:**
- Test: `test/team-decide-total.test.ts`, `test/team-decide-joins.test.ts`
- Modify: whatever the tests show is wrong

- [ ] **Step 1: Write the tests.**
  - *Total:* build a set of states by walking every card type and stopping at each step, with a fault added at each (crash, refusal, stuck, question to each allowed person, quiet, block). Run every event against every state. Each decision has at least one action, does not throw, leaves its deep-frozen inputs unchanged, and starts at most one session.
  - *Unknown:* an event kind that does not exist, cast in, blocks with `no rule`.
  - *Never stuck for good:* for every state whose decision blocks, `answered` and `moved-to-ready`, with an outside cause (tool, QA file, cost limit) put right, each start a session, land or finish the card.
  - *Never for ever:* from every state, 60 events chosen by a seeded generator that always fails, always asks or always blocks end in a block, never in more than 40 starts without one.
  - *Joins:* for every start in the sweep, `startMessage` with the real briefs builds a message, its note's first line is in `NOTE_PREFIXES` or `RESTART_PREFIXES`, and the role's matching example handoff reads back as accepted for that session.
- [ ] **Step 2:** `node --test test/team-decide-total.test.ts test/team-decide-joins.test.ts`. Every failure is a real gap: fix the owning module, with a named test there.
- [ ] **Step 3:** Run every `test/team-*.test.ts` and the eval tests → PASS.
- [ ] **Step 4: Commit** `test(TEMPER-107): prove decide is total and never stuck`.
