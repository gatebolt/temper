# Comments on a finished pull request: Implementation Plan (part 2 of 2)

The header, "Handing back to temper", Global Constraints and working rules are those of `plan.md`. Built after part 1 is merged, on its own branch from main; before it starts, its interfaces are checked against what part 1 really built.

**Goal:** Ordinary comments on a finished pull request reach the team, and the pull request says who does what, what changed and how it ended.

## How a task is built and tested

Decided by the user on 2026-12-26, as task 7 took over three hours, and two thirds of its building went into test runs. It wins over every other line about tests in this plan.

1. **Before any code,** a fresh reviewer attacks the task's design on paper: for each step that writes, what if Kaneo or GitHub fails or loses the reply, the user moves the card at that moment, temper restarts, or one card fails for ever? The design is corrected first.
2. **In a round,** the builder runs only the test files with its new or changed tests, and those that test the same behaviour directly: a few minutes.
3. **The wide set** (every test file that names a changed file) runs once for each task, by the controller, beside the last review. What fails goes to the builder with the review's findings.
4. **Only serious findings start a fix round,** at most two. Minor ones go on the list for the whole-branch review.
5. **Test files run 14 at a time** on this Mac: `PATH="$(dirname "$(xcrun -f git)"):$PATH" fnm exec --using=26 node --test --test-concurrency=14 test/<file> ...`.
6. **The card documents the testing:** what ran, with numbers, what the reviews found, and what was not run.

## Code design

```
upkeep of a finished pull request
   └─► new comments? (GitHub) ──► "commented" in the card's events ──► the Tech lead answers each one
                                                                         │
                         change ──► Engineer, Reviewer, QA, Check, landing
                         no change, unclear ──► landing again
   at each of these: replies.ts writes the text ──► GitHub, once, with a hidden mark
```

| File | Its one job | Lines |
|---|---|---|
| new `lib/githost/conversation.ts` | read a pull request's comments and their authors' rights, and post one | 70 |
| new `lib/team/core/pull-request/new-comments.ts` | which comments are for the team and not answered yet (pure) | 40 |
| new `lib/team/core/pull-request/replies.ts` | the text of each reply and its hidden mark (pure) | 80 |
| new `lib/watch/pr-comments.ts` | take new comments to the team, or say that temper restarted | 80 |
| `core/decisions/history.ts`, `loops.ts`, `next-step.ts`, `step-notes.ts`, `roles/tech-lead.ts`, `types.ts` | the event, the note `Changes requested:`, the Tech lead's answers, the round after it | 120 |
| `role-phases.ts`, `closing.ts`, `pr-upkeep.ts`, `finished-cards.ts` | post at the right moments | 70 |
| `README.md`, `scripts/eval-*` | docs, one eval | 30 |

**Planned: about 490 lines of code. Times 2.5: about 1,225.**

```ts
export type PrComment = { id: string; author: string; text: string; place: { file: string; line: number | null } | null };
// CardEvent gains   { kind: 'commented'; comments: readonly [PrComment, ...PrComment[]] }
// the Tech lead's report on it gives, for each comment, in this shape:
// comments:
// - P1 — change — the button's text becomes "Download"
// - P2 — no change — the design asks for a CSV file
// - P3 — unclear — which of the two buttons do you mean?
```

## Sessions

| Session | Tasks |
|---|---|
| 5 | 10 to 12 |
| 6 | 13 to 15 |
| 7 | gates, whole-branch review on the most capable model, evals, live test, pull request |

### Task 10: Read and write a pull request's conversation (planned: 70 lines)
Tests against the fake `gh`: ordinary comments, a review's text, comments on lines with file and line; more than 100; a bot; an author with read rights only; rights asked once for each author; a lost answer to a post. Nothing is read when `updated_at` has not changed.

### Task 11: The Tech lead reads the comments, and the team acts (planned: 140 lines)
Tests of the next step: one change among three comments; none; a change that needs the design; a comment left out or doubled is refused; the user's round starts every count at 0; three rounds of comments never bring the card to the user; new comments during the round come in the next one.

### Task 12: What the pull request says (planned: 80 lines)
Tests of the exact texts in decision 4: quoted comment, role, commit, "Don't merge yet", "Ready to merge", stopped with the reason and what is needed. A quote holding `-->` or a mention can't break the mark or notify anybody. Redacted before it is cut.

### Task 13: Take new comments to the team (planned: 100 lines)
Tests on the watcher with fakes: a comment on a pull request in review; two within one poll; one by temper itself; one while the team works; the pull request merged meanwhile; the card in Done or Backlog; after a restart, one reply and no more.

### Task 14: Reply at the right moments (planned: 70 lines)
Tests: after the Tech lead, after the Engineer, when ready, when stopped; GitHub down at each of these; the same reply never twice; a repo without drafts.

### Task 15: The whole way, the README and the eval (planned: 30 lines)
A whole-watcher test from comment to "Ready to merge"; the eval `tech-lead-three-comments`; the README.
