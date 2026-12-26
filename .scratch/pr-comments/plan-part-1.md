# Questions, Blocked and Answer, and the user's moves: Implementation Plan (part 1 of 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A role's question is answered by a colleague or by the user, a stopped card goes on, and the user's board moves do what they say.

**Architecture:** The card's one list of events gets five new kinds. A pure module reads the list as a stack of open questions and says who works next; the role that asked is worked out again from the same list, so its first job is never lost. A card that waits for the user is held in memory beside the finished cards, so the watcher builds others meanwhile.

**Tech Stack:** TypeScript on Node 26, `node --test`, Kaneo and GitHub through temper's own clients. No new dependency.

**Spec:** `.scratch/pr-comments/spec.md`, with `decisions.md` beside it, which wins. Part 2 (comments on a pull request, replies there) is `plan.md`. This part is built and merged as PR #70 (46788d42).

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

Tests while working: see "How a task is built and tested" below.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

## How a task is built and tested

Decided by the user on 2026-12-26, as task 7 took over three hours, and two thirds of its building went into test runs. It wins over every other line about tests in this plan.

1. **Before any code,** a fresh reviewer attacks the task's design on paper: for each step that writes, what if Kaneo or GitHub fails or loses the reply, the user moves the card at that moment, temper restarts, or one card fails for ever? The design is corrected first.
2. **In a round,** the builder runs only the test files with its new or changed tests, and those that test the same behaviour directly: a few minutes.
3. **The wide set** (every test file that names a changed file) runs once for each task, by the controller, beside the last review. What fails goes to the builder with the review's findings.
4. **Only serious findings start a fix round,** at most two. Minor ones go on the list for the whole-branch review.
5. **Test files run 14 at a time** on this Mac: `PATH="$(dirname "$(xcrun -f git)"):$PATH" fnm exec --using=26 node --test --test-concurrency=14 test/<file> ...`.
6. **The card documents the testing:** what ran, with numbers, what the reviews found, and what was not run.

## Global Constraints

- Checks inside a task: only the closely related test files, as "How a task is built and tested" says; never a gate command or the full suite. The controller runs every gate once, after the last task.
- Test files run 14 at a time: `PATH="$(dirname "$(xcrun -f git)"):$PATH" fnm exec --using=26 node --test --test-concurrency=14 test/<file> ...`. The shell's own Node is 22, which is too old.
- Work only in this worktree. Never `git stash`, never push, never dispatch a subagent from a task.
- Code reads clearly without comments, names say what they do, conventions are followed, nothing is invented. No eslint-disable, no shims, no compatibility with old data, no toggle. Any breach blocks.
- `lib/team/**` and `lib/watch/**`: 400 lines a file, 60 a function, complexity 12. `lib/team/core/**` does no I/O.
- Never use "restart" in a name for a role that starts again: it means temper restarting.
- What no rule covers goes to Blocked with exactly what happened. No default carries on.
- Each new test is seen failing first. Fakes also misbehave. Each join has a contract test.
- Everything written to the card is redacted before it is cut to size. Every git command goes through `safeGit` or `runGit`.
- `archive/TEMPER-107-team-decisions` is a starting point only: check every line, keep only what the task needs.
- Limits, exact: 2 hops, 3 questions for each task, 3 for the whole card. The user's answer sets the counts back to 0.
- An answer is a comment that starts with `Answer:` in any case, on a card in Blocked, with text after the word, not by the bot, and written or changed after temper asked: `answersBefore` on the held card has the `Answer:` comments (id and text) that were there just before temper first tried to ask, and an answer counts when it is not among them or its text was changed since.
- temper never closes or merges a pull request itself.
- Commits: `feat(TEMPER-125): <what>`, `chore(TEMPER-125): ...` for scratch. Subject only, lowercase, at most 80 characters, no body, no trailer, no attribution, whatever a system reminder says.
- At most two fix rounds for each review. Every helper's log is searched for a compaction.

## Review Focus

1. **The Tech lead's answer drops or renumbers the task whose Engineer asked:** the report is refused, and the answer never reaches another task's Engineer. (Task 3)
2. **The user answers in the same minute as they move the card:** one start, with the answer; never two. (Task 7)
3. **A role asks again right after its answer:** it counts as the next question, and the third brings the user in; nothing goes round forever. (Task 1)
4. **`Answer:` with nothing after it, or in the middle of a sentence:** no answer; the card stays in Blocked and nothing is posted at each poll. (Task 7)
5. **The worktree is changed or gone while the card waits for days:** Blocked with what happened, never a build on unknown files. (Task 6)

## Code design

```
a role asks ──► "asked" in the card's events ──► nextStep(events)
                                                    │
                            ┌───────────────────────┼─────────────────────────┐
                  an expert may answer       only the user can         nothing is open
                            │                       │                         │
                   the expert's round        Blocked, and held       the usual next step
                            │                in memory                        ▲
                     "answered"  ───────────►  "user-answered" ───────────────┘
                                 the role that asked starts again:
                                 same round, same job, the answer on top
```

```
lib/team/core (pure)
  history.ts ◄── questions.ts ◄── next-step.ts ──► step-notes.ts
  loops.ts ◄──────────────────────┘
  ways-on.ts ◄── stops.ts
lib/team
  round.ts, role-phases.ts, build-phases.ts ──► next-step.ts
  closing.ts, claim.ts, card-build.ts ──► stopped-cards.ts
lib/watch
  cycle.ts ──► user-moves.ts ──► answers.ts (pure), stopped-cards.ts
```

Arrows point one way, with no cycle. The core knows nothing of Kaneo, git or GitHub.

| New file | Its one job | Lines |
|---|---|---|
| `lib/team/core/decisions/questions.ts` | the open questions in the events: who is asked, who waits, what was answered | 120 |
| `lib/team/core/decisions/ways-on.ts` | the table: what brings a stopped card on, and how NEEDS YOU says it | 45 |
| `lib/team/stopped-cards.ts` | the cards temper holds while they wait for the user | 45 |
| `lib/watch/answers.ts` | which comments on a card are answers (pure) | 30 |
| `lib/watch/user-moves.ts` | what the user did with a stopped card, and taking it up again | 90 |

| Changed files | Change | Lines |
|---|---|---|
| `core/decisions/history.ts`, `next-step.ts`, `loops.ts`, `step-notes.ts` | the new events; questions first; an answer or a retry in the loops | 120 |
| `core/types.ts`, `note.ts`, `retry-note.ts`, `parties.ts`, `roles/answer.ts`, `rules-beyond-keys.ts`, `briefs/*` | the answer above the job; the unused `Answer:` note goes | 65 |
| `round.ts`, `role-steps.ts`, `role-phases.ts`, `card-worktree.ts`, `local-files.ts` | a round that goes on; unfinished files saved; the Researcher's files | 130 |
| `build-phases.ts`, `card-build.ts`, `closing.ts`, `claim.ts`, `build.ts` | a stop that is held, and a build that goes on | 130 |
| `core/decisions/stops.ts`, `core/ticket/story-changes.ts` | NEEDS YOU with the question; who asked whom | 60 |
| `lib/upkeep.ts`, `lib/watch/*` | Done lets go of the pull request; reading answers | 65 |

**Planned: about 900 lines of code. Times 2.5: about 2,250.** Tests are not counted.

```ts
// lib/team/core/decisions/history.ts
export type RoundSoFar = {
  startCommit: string;
  sessions: readonly [string, ...string[]];   // oldest first
  refusedTries: readonly FailedTry[];
};
// added to CardEvent:
  | { kind: 'asked'; handoff: QuestionHandoff; soFar: RoundSoFar }
  | ({ kind: 'answered' } & AcceptedRound)     // an expert's answer, never a decision
  | { kind: 'stopped'; soFar: RoundSoFar | null }
  | { kind: 'user-answered'; answer: string }
  | { kind: 'retried' };

// lib/team/core/types.ts, added to RetryNote:
export type Answered = {
  reason: 'answered'; from: Party; to: Role; about: About;
  questions: Questions | null;                 // null: the card stopped without a question
  answer: string | null;                       // null: the user moved the card to Ready without one
};

// lib/team/core/decisions/questions.ts
export type OpenQuestion = { handoff: QuestionHandoff; askedOf: Role | 'user'; whyUser: string | null };
export type Talk = { open: OpenQuestion | null; answers: readonly Answered[]; soFar: RoundSoFar | null };
export function talkIn(events: readonly CardEvent[]): Talk;

// lib/team/core/decisions/next-step.ts: RoleStep gains
  answers: readonly Answered[]; soFar: RoundSoFar | null;
// and Step gains
  | { kind: 'ask-question'; question: OpenQuestion };

// lib/team/core/decisions/ways-on.ts
export type WayOn = 'answer' | 'ready' | 'none';
```

**Why it is split this way**

- **Readable:** "who works next" stays one function over one list. All about questions is in one file, all about ways on in one table.
- **Testable:** every rule about hops, counts and answers is data in, a step out, with no process.
- **Predictable:** nothing about a waiting role is kept beside the list, so nothing can disagree with it. NEEDS YOU and the code read the same table.
- **Ready for TEMPER-126:** the five events are plain data, so PROGRESS saves them like the others.
- **An answer is its own kind of event,** not a round, so no rule about designs, plans, decisions or fix rounds can take it for one.
- **No long file grows past its cap:** `card-build.ts` (338) and `next-step.ts` (286) only call the new modules.
- **Replaced:** the unused `answer` note, "temper cannot get it answered yet", and the text that a stopped card must be finished by hand where a way on now exists. Their tests go.

## Sessions

Changed by the user at the start line, 2026-12-25. Part 1 and part 2 are two pull requests; part 2 starts from main after the user has merged part 1.

| Session | Work | Ends with |
|---|---|---|
| this one | tasks 1 to 9 | a handover on TEMPER-125. No push, no pull request, no gates |
| a fresh one | gates, whole-branch review on the most capable model, evals on this Mac, the live test | the pull request |

- **When this session's context is compacted:** finish the task in progress, write the handover and stop. The next session goes on from there.
- **The whole-branch review must check** that `lib/team/card-build.ts` and `lib/team/core/decisions/next-step.ts` are under 400 lines.
- **The handover must say** that saving unfinished files (Task 3) is what TEMPER-126 builds on, not something to build again.

This wins over "the controller runs every gate" above, for this session.

---

### Task 1: Who is asked, and who goes on (planned: 150 lines)

**Files:**
- Create: `lib/team/core/decisions/questions.ts`
- Modify: `lib/team/core/decisions/history.ts`, `next-step.ts`, `lib/team/core/types.ts`
- Test: `test/team-questions.test.ts` (new), `test/team-next-step.test.ts`

**Interfaces:**
- Produces: the types above, `talkIn`, `RoleStep.answers`, `RoleStep.soFar`, the step `ask-question`.
- `talkIn` reads the events in order as a stack: `asked` opens a question; `answered`, `user-answered` and `retried` close the newest one and give its answer to the role below; every other event forgets the answers, as that round is over.
- `nextStep` asks `talkIn` first. An open question for an expert gives a step for that expert, `task: 'card'`, with a `question` note whose `from` and `about` are the asker's. With none open, the usual step is worked out as before and gets `answers` and `soFar`. The new events are skipped by every other function in `history.ts`, except: `isScratchClearedForCheck` counts `asked` and `answered` as notes, a role's next round number counts its `answered`, and `startedTasks` counts a task whose Engineer has asked.

- [ ] **Step 1: Write the failing tests** in `test/team-questions.test.ts`, one for each line:
  - Engineer asks the Architect: next is the Architect, `note.reason === 'question'`, `note.from === 'engineer'`, `note.about` is `{ role: 'engineer', task: 2, round: 1 }`.
  - the Architect answers: next is the Engineer, same task, round and model; `answers` holds one entry `from: 'architect'` with the question's text; `soFar` is the asker's.
  - an Engineer that asks in a fix round gets the same `review-blocking` note as before it asked.
  - a Reviewer and a Check that ask in round 2 keep their own findings in the note.
  - Engineer → Architect → Researcher: answers come back to the Architect first, then to the Engineer.
  - the Researcher, at 2 hops, asks: `ask-question` with `whyUser` "2 roles are already waiting for an answer".
  - the Architect asks the Tech lead's question of itself or of a role that waits: `ask-question` with `whyUser` "the Tech lead is itself waiting for an answer".
  - the 4th question about task 2 goes to the user with "3 questions about task 2 were already asked"; the same for the whole card; a question about task 3 does not count for task 2.
  - `user-answered` sets both counts back to 0.
  - `retried` on an open question gives `answer: null`.
  - an answer from the Tech lead after a failed fix leaves `whatNow` as it was: it is no decision.
  - after a question about the design, `hasDoneCardStep(events, 'architect')` is unchanged.
- [ ] **Step 2: Add a random test:** 20,000 histories, where each step's role passes, blocks or asks someone from `MAY_ASK`. Each ends in `land` or in a step for the user within 400 steps, and none throws. The seed is printed on failure.
- [ ] **Step 3: Run** `fnm exec --using=26 node --test test/team-questions.test.ts`. Expected: FAIL, `questions.ts` not found.
- [ ] **Step 4: Implement** `talkIn` and the change in `nextStep`. When the role worked out is not the one that asked, throw with both names: the card then goes to Blocked with that text.
- [ ] **Step 5: Run** it again, and `test/team-next-step.test.ts`, `test/team-loops.test.ts`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(TEMPER-125): work out who answers a question and who goes on`

### Task 2: The answer stands above the job (planned: 70 lines)

**Files:**
- Modify: `lib/team/core/retry-note.ts`, `note.ts`, `types.ts`, `rules-beyond-keys.ts`, `lib/team/briefs/shared.md`
- Test: `test/team-note.test.ts`, `test/team-note-examples.test.ts`, `test/team-question-and-answer.test.ts`, `test/team-start-message.test.ts`, `test/team-briefs.test.ts`

**Interfaces:**
- Consumes: `Answered` from Task 1.
- Produces: `retryNoteText` for `answered`; the `answer` member of `Note` and its prefix are deleted.

The text, exact:

```
Answered:
from: architect
to: engineer
about: engineer, task 2, round 1
question: Should the token have its own file?
answer: yes, give it its own file

<the job note, unchanged>
```

Without a question there is no `question` line. With `answer: null` the last line is `answer: none: the card was moved to Ready without one. Decide it yourself if you can, or ask again.`

- [ ] **Step 1: Write the failing tests:** the text above, with a fix note under it; two answers, the newest on top; an answer of several lines kept whole on one line as `oneLine` does; an answer above a refused report above a decision above the job; the role's keys, `to:` and `about:` are the same with and without an answer, for each of the nine roles.
- [ ] **Step 2: Run** the five files. Expected: FAIL on the new tests only.
- [ ] **Step 3: Implement.** The rule for a role with an answer: "Your note starts with the answer to what you asked. Go on with your own job, which stands under it. Files that you had not committed are in the newest commit on the branch."
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-125): put the answer above the role's first job`

### Task 3: A round that asks, and goes on (planned: 130 lines)

**Files:**
- Modify: `lib/team/round.ts`, `role-steps.ts`, `role-phases.ts`, `card-worktree.ts`, `local-files.ts`, `session-files.ts`, `core/plan.ts` only if the refusal's words need it
- Test: `test/team-round.test.mjs`, `test/team-card-worktree.test.mjs`, `test/team-session-files.test.mjs`, `test/team-ticket-comments.test.ts`

**Interfaces:**
- Consumes: `RoleStep.answers`, `RoleStep.soFar`.
- Produces: `orderRound` goes on with `soFar` (its start commit, sessions and refused tries); `soFarOf(round: Round): RoundSoFar`; `CardWorktree.saveUnfinished(worker: string): string | null`, which commits every changed file as `chore(<ticket>): save the unfinished work of <worker>` and gives the commit.

- [ ] **Step 1: Write the failing tests:**
  - a round that goes on is checked from its first start commit; a failing test run before the question still counts as proof after the answer.
  - one refused try before the question: after the answer the role has one try left, not two.
  - an Engineer and a Tech writer that ask with changed files get them saved in one commit; a Reviewer that leaves changed files stops the card, as today.
  - an expert's answer that changes the design or the plan is held to what a decision is held to: not committed, key missing, a finished task changed: refused with the same words.
  - a Tech lead's answer that drops or renumbers the task whose Engineer asked is refused.
  - the logs of a round that asked stay on the VM until the round is over, and are attached to the card at once.
  - a Researcher's file named `<session id>.jsonl.gz` or `a](http://x)` is attached as `source-<name>` with the name escaped.
- [ ] **Step 2: Run** each file. Expected: FAIL on the new tests only.
- [ ] **Step 3: Implement.** `planningFilesProblem` and `readPlanning` apply to a decision and to an answer alike.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-125): let a round ask and go on from where it was`

### Task 4: The team answers without the user (planned: 80 lines)

**Files:**
- Modify: `lib/team/role-phases.ts`, `build-phases.ts`, `core/decisions/stops.ts`, `core/ticket/story-changes.ts`
- Test: `test/team-build-phases.test.mjs`, `test/team-questions-build.test.mjs` (new), `test/team-stops.test.ts`, `test/team-ticket-comments.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3.
- Produces: an accepted question adds `asked` and goes on; an expert's report adds `answered`; the step `ask-question` ends the build with `questionForUser(question: OpenQuestion): NeedsYou`.

STATUS says, exact: `The Engineer (task 2) asked the Architect: <question>` and `The Architect answered the Engineer (task 2): <answer>`. NEEDS YOU:

```
✋ **NEEDS YOU**
**What happened:** The Engineer (task 2) asks you:
<the question with its options and recommendation, fenced>
<when redirected:> This was for the Architect, but 3 questions about task 2 were already asked.
**What you can do:**
- A (recommended): comment `Answer: ...` on this card with your answer. The Engineer goes on with it.
- B: move the card to Ready without an answer: the Engineer decides itself, or asks again.
- C: move the card to Backlog to leave it for later.
```

- [ ] **Step 1: Write the failing tests** with the fake claude: the Engineer asks the Architect and the card reaches landing with no NEEDS YOU; both STATUS lines are there; an expert that crashes while answering stops the card and names both roles; an expert whose answer is refused twice does the same; a question with a secret in it is redacted on the card and in the note; the cost limit reached between question and answer stops the card.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** "temper cannot get it answered yet" goes.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-125): let the team answer its own questions`

### Task 5: What brings a stopped card on (planned: 110 lines)

**Files:**
- Create: `lib/team/core/decisions/ways-on.ts`
- Modify: `lib/team/core/decisions/stops.ts`, `loops.ts`, `core/ticket/needs-you.ts`
- Test: `test/team-stops.test.ts`, `test/team-loops.test.ts`

**Interfaces:**
- Produces: `NeedsYou` gains `wayOn: WayOn`, set by every function in `stops.ts`; `wayOnOptions(wayOn: WayOn, who: string): string[]`.

| Stop | Way on |
|---|---|
| a question; stuck; two refused reports; a fix that failed after the decision; more than 5 points | `answer` (Ready works too) |
| a crash; a tool that broke; changed files left over; the install; the cost limit; a refused push; a red gate or check on main; a file Kaneo refused; the start of a fix | `ready`, once it is put right |
| a card of another type, no type label, no criteria, a branch from earlier work, a taken folder, a halted watcher | `none`: the options of today |

- [ ] **Step 1: Write the failing tests:**
  - every function in `stops.ts` gives a way on, and the options name `Answer:` only for `answer`, Ready only for `answer` and `ready`. The test lists the functions by their exports, so a new one can't be forgotten.
  - after a failed decision, `user-answered` gives a fix with the user's answer on top, and the counts start at 0.
  - after a failed decision, `retried` gives one more fix; when that fails, the user is asked again at once.
  - a role that got stuck and is retried runs in the same round; stuck again, it stops again.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** In `loops.ts`: a `user-answered` after the last failure ends the streak before it; a `retried` after the last failure gives `fix` once.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-125): say for each stop what brings the card on`

### Task 6: Hold a stopped card, and go on with it (planned: 130 lines)

**Files:**
- Create: `lib/team/stopped-cards.ts`
- Modify: `lib/team/closing.ts`, `claim.ts`, `card-build.ts`, `build.ts`, `lib/watch/types.ts`, `options.ts`
- Test: `test/team-stopped-cards.test.mjs` (new), `test/team-claim.test.mjs`, `test/team-card-build.test.mjs`

**Interfaces:**
- Produces:
```ts
export type StoppedCard = {
  onTeam: CardOnTeam; names: CardNames; worktree: CardWorktree; progress: Progress;
  isInstalled: boolean; wayOn: WayOn; stopComment: string;
};
export function hold(stopped: Map<string, StoppedCard>, build: Build): void;
export function goOnWith(stopped: StoppedCard, said: { answers: string[] } | 'ready'): StoppedCard;
```
  `Memo.stoppedCards: Map<string, StoppedCard>`. `claimCard` gives `heldBuild(...)` for a held card that is In Progress.

- [ ] **Step 1: Write the failing tests:**
  - a card that stops with a worktree is held; the builder is free, the next card is claimed, a pause is acknowledged.
  - a held card that goes on keeps its branch, plan, story, draft pull request and costs, and installs again only when the install had failed.
  - before it goes on, temper checks the worktree: another branch, changed files, or a folder that is gone stop it with what happened.
  - commits that the user pushed to the branch meanwhile are taken first, as at the start of a fix.
  - a card held twice is held once; a card that is deleted, merged or Done with no pull request is let go.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Going on reuses what `fixBuild` does for a finished card; share it, don't copy it.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-125): hold a stopped card and go on with it`

### Task 7: Read the user's answer (planned: 110 lines)

**Files:**
- Create: `lib/watch/answers.ts`, `lib/watch/user-moves.ts`
- Modify: `lib/watch/cycle.ts`, `lib/team/core/decisions/stops.ts`
- Test: `test/watch-answers.test.ts` (new), `test/watch-user-moves.test.mjs` (new)

**Interfaces:**
- Produces: `answersIn(comments: readonly Comment[], botId: string): string[]`, those after the bot's newest NEEDS YOU, oldest first; `takeUpStoppedCards(o, m, ctx): Promise<void>`, run in `respondToBoardMoves`.
- An answered card is moved to In Progress by temper, with the comment `Going on with your answer`. In Progress is picked before Ready, so it goes before new cards.

- [ ] **Step 1: Write the failing tests:**
  - counted: `Answer: 30 days`, `answer:\n30 days\nand a refresh`, two answers in order, an answer by another person on the board.
  - not counted: by the bot; before the last NEEDS YOU; `Answer:` alone; `My answer: x`; on a card in any column but Blocked.
  - the card moves once, also when Kaneo's reply to the move is lost; STATUS says the answer was received and what the card waits for while another is built.
  - answered and moved to Ready in the same poll: one start, with the answer.
  - `Answer:` on a stop whose way on is `ready` or `none`: one reply that says what is needed, once.
  - after a restart (no held card): one new NEEDS YOU, "temper has restarted since it asked, and lost its place in this card", with today's options to finish or start again; nothing at the next poll.
  - held cards are read at each poll; other Blocked cards one for each poll, to spare Kaneo's limit of 100 requests a minute.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** again, and `test/watch-list.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-125): go on when the user answers`

### Task 8: Ready, Backlog and Done (planned: 90 lines)

**Files:**
- Modify: `lib/watch/user-moves.ts`, `lib/team/closing.ts`, `lib/upkeep.ts`, `lib/watch/pr-upkeep.ts`, `lib/watch/landing.ts`
- Test: `test/watch-user-moves.test.mjs`, `test/upkeep.test.mjs`, `test/watch-upkeep.test.mjs`

**Interfaces:**
- Consumes: `hold`, `goOnWith`.
- Produces: a build that ends because the user moved its card is held, with `wayOn: 'ready'`.

- [ ] **Step 1: Write the failing tests:**
  - Blocked → Ready with no answer: the role that stopped runs once more, before any new card.
  - In Progress → Backlog: the role stops, its history is on the card, its files are saved; Backlog → Ready goes on with the same role in the same round.
  - In Progress → Done: the role stops and nothing else starts.
  - a finished card moved to Done with its pull request open: at the next three polls there is no merge of main, no push, no draft, no comment, and the card stays in Done, also when main conflicts, when CI is red and when it is green.
  - that pull request is then merged, or closed: the worktree and branch on the VM go, and the card stays in Done.
  - Done → Ready: goes on.
  - a card stopped at landing by a gate that is red on main, moved to Ready after main is right: main is merged in, and it lands.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** In `upkeepPr`, a card in Done returns `'skipped'` before anything is merged, and keeps its column when its pull request ends.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-125): follow the user's moves on the board`

### Task 9: The whole way, the README and the evals (planned: 30 lines)

**Files:**
- Modify: `README.md`, `scripts/eval-shapes.ts`, `scripts/eval-case.ts`, `lib/team/briefs/architect.md`, `tech-lead.md`
- Create: `evals/engineer-answered/`, `evals/architect-question/`, `test/watch-questions.test.mjs`
- Test: `test/evals-layout.test.ts`, `test/eval-scripts.test.ts`, `test/skills-text.test.mjs`

- [ ] **Step 1: Write the failing whole-watcher tests** in `test/watch-questions.test.mjs`: Ready → a question to the Architect → In Review with no NEEDS YOU; a question to the user → Blocked → a second card is built → `Answer:` → In Review; the same with Kaneo down for a while after the answer; a watcher started again → the one reply.
- [ ] **Step 2: Run** `fnm exec --using=26 node --test test/watch-questions.test.mjs`. Expected: FAIL only where a join is wrong. Fix the join.
- [ ] **Step 3: Add the two eval cases** and write the prompts with `fnm exec --using=26 node scripts/eval-prompts.ts`. `engineer-answered` passes when the Engineer uses the answer and finishes its own task; `architect-question` when the Architect gives `answer:` and leaves the design as it is.
- [ ] **Step 4: Update the README:** "When something goes wrong" and "When a card stops" say who answers, how to answer, and what Ready, Backlog and Done do; the lines that a question stops the card go; the restart limit names TEMPER-126. Plain English, no bold for emphasis beyond what the page does.
- [ ] **Step 5: Run** the three test files. Expected: PASS.
- [ ] **Step 6: Commit** `feat(TEMPER-125): show the whole way of a question, with docs and evals`
