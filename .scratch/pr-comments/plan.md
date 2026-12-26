# Comments on a finished pull request: Implementation Plan (part 2 of 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

The header, "Handing back to temper" and Global Constraints are those of `plan-part-1.md`. The spec is `.scratch/pr-comments/spec.md`, with `decisions.md` beside it, which wins. Part 1 is merged (PR #70, 46788d42); this part is built on its own branch from main, `feat/TEMPER-125-pr-comments`.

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
upkeep of a finished pull request (lib/watch/pr-comments.ts)
   └─► conversation.ts (GitHub) ─► new-comments.ts ─► "commented" in the card's events
                                                          │
                       the Tech lead reads them ("Changes requested:") and answers each one
                                                          │
          a change ─► Engineer on the whole card ─► Reviewer ─► main merged ─► QA ─► Check ─► landing
          only "no change" or "unclear" ──────────────────────────────────────────────────► landing
   at each moment: replies.ts writes the text ─► Memo.prReplies ─► posted at the next poll, once, by its mark
```

"Now" is the length on main at 46788d42, "then" what is expected.

| File | Its one job, or the change | Task | Lines | Now → then |
|---|---|---|---|---|
| new `lib/githost/conversation.ts` | read a pull request's comments by people with write access, and post one | A | 75 | 75 |
| `lib/githost/github.ts` | `GitHost` gains `conversation`, made from its own `run` and `everyPage` | A | 10 | 373 → 383 |
| new `lib/team/core/pull-request/reply-mark.ts` | write the hidden mark, and read it back | A | 40 | 40 |
| new `lib/team/core/pull-request/new-comments.ts` | which comments are new, and which were promised something | A | 30 | 30 |
| new `lib/team/core/pull-request/replies.ts` | the text of each reply | A | 95 | 95 |
| `core/types.ts` | `PrComment`, `CommentAnswer` (A); the note's shape (B) | A, B | 20 | 151 → 171 |
| new `core/roles/comment-answers.ts` | the report key `comments`: its rule, its check, its reader | B | 45 | 45 |
| new `core/decisions/comment-round.ts` | what the events say about the newest set of comments | B | 40 | 40 |
| `core/decisions/history.ts`, `questions.ts`, `loops.ts` | the event; it starts the counts at 0 | B | 15 | 235, 169, 154 → +5 each |
| `core/decisions/next-step.ts` | the Tech lead's step and the Engineer's step | B | 28 | 328 → 356 |
| `core/decisions/step-notes.ts`, `core/note.ts` | the note `Changes requested:` | B | 40 | 205 → 228, 108 → 125 |
| `core/roles/tech-lead.ts`, `core/roles/engineer.ts`, `core/rules-beyond-keys.ts` | keys, rules and one example report each | B | 90 | 111 → 145, 273 → 305, 178 → 202 |
| `round.ts`, `scripts/eval-shapes.ts` | this report can't change the plan; the note's shape in evals | B | 12 | 359 → 362 |
| new `lib/watch/pr-comments.ts` | take new comments to the team, post waiting replies, say that temper restarted | C | 110 | 110 |
| new `lib/team/pull-request-replies.ts` | which reply a build owes after a role's report or a stop | C | 60 | 60 |
| `finished-cards.ts`, `watch/card-speaker.ts`, `core/ticket/story-changes.ts` | comments send a finished card back as a failure does | C | 45 | 46, 82, 213 |
| `lib/upkeep.ts`, `watch/pr-upkeep.ts`, `watch/types.ts`, `watch/options.ts`, `role-phases.ts`, `closing.ts` | call the two new modules at the right moments | C | 45 | 294, 165, 148, 189, 145, 187 |
| `README.md`, `evals/tech-lead-three-comments/` | docs, one eval | C | 45 | |

Paths that start with `core/` are under `lib/team/`, and bare names are in `lib/team/`. No file passes 400 lines, so none needs a split. `card-build.ts` (371) and `core/decisions/stops.ts` (354) don't change.

**Planned: about 820 lines of code (A 245, B 270, C 305, shared docs in C). Times 2.5: about 2,050.** The earlier 490 left out the mark, the note's rules and examples, the replies that wait when GitHub is down, and the way back to the team. Tests are not counted.

**Interfaces**

```ts
// lib/team/core/types.ts (A)
export type PrComment = {
  id: string;                                        // 'comment-12', 'review-12' or 'line-12': three lists, three number ranges
  author: string;
  text: string;
  place: { file: string; line: number | null } | null; // null: not on a file. line null: on the whole file
};
export type CommentAnswer = { n: number; kind: 'change' | 'no change' | 'unclear'; words: string }; // n from 1: P1 is the first comment
// (B) added to Note:
  | { reason: 'changes-requested'; comments: [RequestedChange, ...RequestedChange[]] }
export type RequestedChange = Omit<PrComment, 'id'> & { n: number; decided: string | null }; // null: the Tech lead still has to decide

// lib/githost/conversation.ts (A)
export type Conversation = {
  updatedAt(number: number): string;
  comments(number: number): PrComment[];             // oldest first; temper's own replies are among them
  post(number: number, text: string): void;
};
type GhCalls = { read(args: string[]): string; write(args: string[], input: string): string; everyPage<T>(route: string): T[] };
export function conversationOn(repo: string, gh: GhCalls): Conversation;
// lib/githost/github.ts (A): GitHost gains
  conversation: Conversation;

// lib/team/core/pull-request/reply-mark.ts (A)
export type Moment = 'read' | `changed-${string}` | 'ready' | `stopped-${number}` | 'restarted';
export type ReplyMark = { moment: Moment; ids: readonly string[] };
export type PrReply = { mark: string; text: string }; // `text` ends with `mark`
export function markText(mark: ReplyMark): string;
export function markIn(text: string): ReplyMark | null;
export function isByTemper(text: string): boolean;

// lib/team/core/pull-request/new-comments.ts (A)
export type Promised = { ids: readonly string[]; isChanged: boolean };
export function newComments(all: readonly PrComment[], taken: readonly string[]): PrComment[];
export function promisedComments(all: readonly PrComment[]): Promised | null;
export function isPosted(all: readonly PrComment[], reply: PrReply): boolean;

// lib/team/core/pull-request/replies.ts (A). Every text given must be redacted already: it is cut to size here.
type Comments = readonly PrComment[];
export function readReply(comments: Comments, answers: readonly CommentAnswer[]): PrReply;
export function changedReply(comments: Comments, change: { summary: string; commit: string }): PrReply;
export function readyReply(promised: Promised): PrReply;
export function stoppedReply(comments: Comments, stop: { nth: number; ticket: string; happened: string; needed: string }): PrReply;
export function restartedReply(comments: Comments): PrReply;   // new comments that temper can't act on
export function placeLostReply(promised: Promised): PrReply;   // a change that temper lost its place in

// lib/team/core/decisions/history.ts (B): CardEvent gains
  | { kind: 'commented'; comments: readonly [PrComment, ...PrComment[]] }

// lib/team/core/roles/comment-answers.ts (B)
export const COMMENTS: KeyRule;                      // key 'comments', a list
export function commentAnswersIn(handoff: DoneHandoff): CommentAnswer[]; // [] when the report has none
export function commentAnswersProblem(handoff: DoneHandoff, note: Note | null): string | null;

// lib/team/core/decisions/comment-round.ts (B)
export type PlacedChanges = { at: number; changes: [RequestedChange, ...RequestedChange[]] };
// All three work from one set: every comment since the Tech lead's last report on comments. P1, P2 mean the same in the note, the report and the replies.
export function commentsToRead(events: readonly CardEvent[]): readonly PrComment[] | null; // the Tech lead has not answered them
export function changesToMake(events: readonly CardEvent[]): PlacedChanges | null; // `at`: the Tech lead's report. null: none asked for
export function openComments(events: readonly CardEvent[]): readonly PrComment[] | null; // no ready-to-merge since they came
```

The Tech lead's report, after the usual starting lines (`to: watcher`, `about: the whole card, round <r>`):

```
comments:
- P1 — change — the button's text becomes "Download"
- P2 — no change — the design asks for a CSV file
- P3 — unclear — which of the two buttons do you mean?
done
```

**What `commented` does in each reader of the events**

It is only ever added to a finished card, so no question is open and no round is running then. "The user's round starts every count at 0" means:

| What | After `commented` |
|---|---|
| fix rounds, senior decisions, landing failures (`streakOf` in `loops.ts`) | `commented` counts as the user's answer does: the failures, decisions and files sent up before it no longer count. The newest failure itself stays in the streak, also when it is older than the comments, so that it can still be fixed (`answeredAt` in `streakOf`) |
| question counts (`talkIn`) | `askedAbout: []`, `goingOn: NEW_ROUND`; what waits is left as it is |
| round numbers (`nextRoundNumber`) and with them the Engineer's model | go on counting: they name files and reports, so they must stay unique |
| finished tasks, plan, design | stay finished and unchanged |
| QA, Check | run again only when code changed (`lastChangeAt`): after a change, or when others' commits or main came in at the take-up |
| landing | always runs again. The Tech lead's notes are taken out of the branch first (`clear-scratch`) |
| `turnAfter` | the Tech lead's step is taken to ask for a change, so STATUS says that the Engineer is next |

`passed` in `next-step.ts` fills `comments` for this note with one `change` for each comment, so that `turnAfter` finds the Engineer.

`nextStep` asks in this order, after the check that there is a plan: `commentsToRead` → the Tech lead; `taskStep`; `changesToMake` later than the Engineer's last round on the whole card → the Engineer; then as today. A failure after that is a fix round as today.

**A change that touches a finished task** is work on the whole card, like a fix after landing. No task is opened again, so the rules for finished tasks are never asked.
- The Engineer: `task: 'card'`, the next round number, the note `Changes requested:` with the Tech lead's words and the comments. It may touch every file in the design, and every task's test files count as proof.
- The Reviewer: `task: 'card'`, the range from that round's start commit to its end; after a blocked review, from the first round since the last clean one (`roundsToReview`).
- QA tries the whole card at level 1 after main is merged in. The Check reads the whole branch against main.
- QA, the Check and the Reviewer of the whole card get one more rule: the Tech lead's reports with a `comments` key are part of the card, and win where they differ from it.
- A file outside the design: the Tech lead asks the Architect before it answers. The Engineer asks the Architect too, as on a first build: `outside-design` is not offered with this note, as it needs a failure to belong to.

**A comment round that asks, stops, is held, tried again or moved** needs nothing new: the Tech lead's step is worked out from the same list, with the same round, below the answer. An `unclear` is never a question on the card. In Done nothing more is posted.

**The hidden mark** is the last line of each reply:

```
<!-- temper:pr-reply <moment> <id> <id> -->
```

- `<moment>` is `read`, `changed-<commit, 7 characters>`, `ready`, `stopped-<n>` or `restarted`. The ids are those of the round's comments, in order. So each reply has a mark of its own, and the same mark is never posted twice.
- A comment is temper's when it starts with `🔧 temper:`, or when it starts with `>` and its last line is a whole mark. Only a whole mark on the last line names ids. A comment by temper is never new. `newComments`, `promisedComments` and `isPosted` read marks only from comments that are `isByTemper`.
- The account doesn't tell them apart, as both use the user's. Marks count only from people with write access, so a stranger's mark does nothing.
- A quoted mark starts with `>`, and a mark with words after it is not the last line: neither is a mark. Words before a pasted reply make it the user's comment. Someone with write access who writes a whole mark by hand only silences the comments that it names.
- Quoted text goes on one line with its markup escaped (`asPlainText`), so it can't hold the last line or open an HTML comment.
- An edited comment keeps its id, so it doesn't count as new.

**GitHub.** Read in this order:
1. `GET repos/{repo}/pulls/{n}`: `updated_at`, before the comments. When it equals the one of the last two polls, nothing else is read. So a comment that comes within the same second as a read is found at the next poll.
2. `GET repos/{repo}/pulls/{n}/reviews`: those with text and not `PENDING`. The token is the user's, so the user's own unsent review is in the list.
3. `GET repos/{repo}/issues/{n}/comments`, and `GET repos/{repo}/pulls/{n}/comments` with `path`, and `line: null` when `subject_type` is `file` (GitHub gives those `line: 1`); else `line`, or `original_line` when `line` is null, as on an outdated comment. A line comment counts only when its `pull_request_review_id` is null or is that of a review in step 2's answer that is not `PENDING`. One left out by this is found at the next poll, as `updated_at` was read first.
4. `GET repos/{repo}/collaborators/{login}/permission`, once for each author in a read: `permission` is `admin` or `write` (GitHub gives `maintain` as `write`). HTTP 404 means no rights: it is recognised by `(HTTP 404)` in the thrown error's `stderr`, which `HostError` keeps. `conversation.ts` imports nothing from `github.ts`. Authors that are null or of type `Bot` are left out before this.

All lists go through `everyPage` with `per_page=100`, and are put in order by `submitted_at` or `created_at`; the sort is stable and compares time only. A reply is posted with `POST repos/{repo}/issues/{n}/comments`, its body on stdin.

Sources: [issue comments](https://docs.github.com/en/rest/issues/comments), [reviews](https://docs.github.com/en/rest/pulls/reviews), [review comments](https://docs.github.com/en/rest/pulls/comments), [permission of a user](https://docs.github.com/en/rest/collaborators/collaborators), [rights of a fine-grained token](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens): "Pull requests" is enough for all but the permission, which needs "Metadata: read". GitHub also wants push access for that one, which the watcher's token has.

Not in the docs:
- When `updated_at` changes. On cli/cli, 2026-12-26, no comment, line comment or review was newer than its pull request's `updated_at`, and none of 73 edited ones; the live test must confirm it.
- That a deleted account gives 404, and whether the list of line comments has those of an unsent review.

**Why it is split this way**

- **Readable:** one file for what GitHub says, one for the mark, one for the texts, one for what the events say. "Who works next" stays one function over one list.
- **Testable:** everything but `conversation.ts` and Task C's two modules is data in, data out.
- **Predictable:** a reply is posted only when its mark is not on the pull request, whatever failed before. Posting never holds up a build.
- **Ready for TEMPER-126:** the event is plain data.

## Rulings

1. A change is work on the whole card, never a new task. If wrong: the Tech lead's keys and one step.
2. An edited comment is not new; the README says to write a new one. If wrong: the mark also names each text's digest.
3. Marks count from anybody with write access, so that they still count when the token's account changes. If wrong: one condition.
4. One `changed` reply for each Engineer round with a commit, until the pull request is ready. If wrong: one condition.
5. A blank line between a quote and `🔧 temper:`, unlike in decision 4's example, as GitHub shows the next line inside the quote without it. If wrong: one character.
6. The Tech lead may not change the plan in this round. If wrong: two optional keys.
7. Round numbers and models go on counting. If wrong: one function.
8. A change by the Engineer that needs a file outside the design is a question to the Architect. If wrong: a loop for `outside-design` without a failure.
9. A comment round that the user holds in Backlog says so on the pull request; one moved to Done says nothing. If wrong: one condition.
10. Replies that wait for GitHub are kept in memory only. After a restart, `placeLostReply` closes what was promised. If wrong: a field in `prs.json`.
11. Comments on a project's pull request are not read (TEMPER-110). If wrong: one condition.
12. The rules for reading comments go in the rules block, as the Tech lead's brief has 499 of its 500 words. If wrong: move the text.
13. What the user asks for in a comment is part of the card and wins where it differs from it, for QA, the Check and the Reviewer of the whole card. If wrong: one rule text.
14. The answer to an "unclear" comes with a pointer to the Tech lead's earlier reports and notes on disk, not with their text in the new note. If wrong: earlier questions go in the note.
15. Comments that nobody has read keep `ready-to-merge` out of the events, although the pull request is ready. If wrong: one condition.
16. `stopped-<n>` counts every stop of the card, not only those since the comments. If wrong: one count.

Known limits: an approval with a text such as "LGTM" is a comment, so it starts a round. The proof of a failing test counts only in the plan's test files, as in every fix of the whole card: with a new test file the Engineer gives the reason instead. A comment is not read while its card is in Blocked, Backlog or Done.

## Sessions

Regrouped by the user on 2026-12-26: six tasks became three. The old numbers stand in brackets.

| Session | Work | Ends with |
|---|---|---|
| E | tasks A and B | a handover on TEMPER-125. No gates, no push, no pull request |
| F | task C | a handover on TEMPER-125 |
| G | gates, whole-branch review on the most capable model, evals, live test | the pull request |

When a session's context is compacted: finish the step in progress, write the handover and stop.

### Task A: Read and post a pull request's comments, and the reply texts (old 10 and 12, planned: 245 lines)

**Files**
- New: `lib/githost/conversation.ts`, `lib/team/core/pull-request/reply-mark.ts`, `new-comments.ts`, `replies.ts`
- Change: `lib/githost/github.ts`, `lib/team/core/types.ts` (`PrComment`, `CommentAnswer`)
- Tests: new `test/githost-conversation.test.mjs`, `test/team-pr-new-comments.test.ts`, `test/team-pr-replies.test.ts`; `test/helpers/fake-gh.mjs` gains the four lists, the permission, `updated_at` and a post whose answer is lost

**Consumes:** `run`, `everyPage` and `draftFailureKind` in `github.ts`; `asPlainText` (`core/markdown.ts`), `inertOnGithub` (`core/ticket/review-record.ts`), `cutTo` (`core/ticket/needs-you.ts`), `oneLine` (`lib/watch/text.ts`).

**Produces:** the interfaces marked (A). `draftFailureKind` now serves `post` too, so it is renamed `refusedUnlessOutOfReach`. `post` throws a `HostError` of kind `transient` when GitHub is out of reach and `refused` otherwise.

**The conversation (old 10)**, against the fake `gh`:
- an ordinary comment, a review's text and a comment on a line come oldest first, each with its own kind of id
- a review without text gives nothing itself, but its line comments count
- a review not sent yet gives nothing, and neither do its line comments, nor those of a review that is not in the list of reviews just read
- three comments of the same second keep GitHub's order
- an outdated line comment has its original line; one with `subject_type: 'file'` has none, though the fake gives it `line: 1` and `original_line: 1`, as GitHub does
- all of 101 comments are read, in each of the three lists
- a bot, a deleted account, an author with read rights and one that GitHub answers 404 for are left out; `admin` and `write` count
- rights are asked once for each author; any other failure there is thrown
- `updatedAt` makes one request
- a post sends the text on stdin; no answer is `transient`, HTTP 403 is `refused`

**What is new (old 10)**, pure:
- a comment is new until a mark or `taken` names it
- temper's replies are never new: by the start alone, and by the mark when a quote stands first
- a mark that is quoted, or has words after it, names nothing; words before a pasted reply make it a new comment, and change nothing in `promisedComments`
- `\r\n` and blank lines after the mark make no difference
- `promisedComments` gives the ids of the newest `read`, and whether a `changed` came after it; null once a `ready` or `restarted` names them; a `stopped` leaves them promised

**What the pull request says (old 12)**, exact texts:

```
> The button should say "Download"

🔧 temper: Tech lead: the button's text becomes "Download". The Engineer makes this change.

> lib/export/csv.ts:12: Why not JSON?

🔧 temper: Tech lead: no change needed: the design asks for a CSV file.

> Move the button

🔧 temper: Tech lead: which of the two buttons do you mean? Please answer in a new comment.

Don't merge yet.
```

| Reply | Text before the mark |
|---|---|
| `readReply` | as above; `Don't merge yet.` only when there is a change |
| `changedReply` | `🔧 temper: Engineer: <summary> (<commit>).` |
| `readyReply`, changed | `🔧 temper: the Reviewer, QA and the Check have passed the change. Ready to merge.` |
| `readyReply`, not changed | `🔧 temper: nothing was changed. Ready to merge.` |
| `stoppedReply` | `🔧 temper: the team has stopped: <happened>. What is needed, on the card <ticket>: <needed>. Don't merge yet.` |
| `restartedReply` | each comment quoted, with a blank line after each quote, then `🔧 temper: temper has restarted since it finished this pull request, so it can't act on this. Make the change on the branch yourself, or make a new card for it.` |
| `placeLostReply` | `🔧 temper: temper has restarted and lost its place in this change. The card says what you can do. Don't merge yet.` |

- each text above, with one comment and with three
- a role's words that end in a full stop, or in `?`, get no second one
- a quote is cut at 300 characters and a role's words at 1,000, before the markup is escaped; the answers at 60,000, and `Don't merge yet.` and the mark are added after that cut
- the answers in reverse order give the same reply: `readReply` follows the order of `comments` and finds each answer by its `n`
- `-->`, a code fence (``` or `~~~`), a new line, a lone `\r`, `@name`, `&commat;name`, `&num;1` and `#12` in a comment or in a role's words can't break the mark, end the quote or notify anybody
- contract: for every reply, `markIn(text)` gives the moment and ids that went in, and `isByTemper(text)` is true
- contract: a reply that is among the comments again is `isPosted`, and one for another commit or stop is not

**Commits**
1. `feat(TEMPER-125): read and post the comments on a pull request`
2. `feat(TEMPER-125): write what the pull request says about each comment`

### Task B: The Tech lead reads the comments, and the team acts (old 11, planned: 270 lines)

**Files**
- New: `lib/team/core/roles/comment-answers.ts`, `lib/team/core/decisions/comment-round.ts`
- Change, in `lib/team/core/`: `types.ts`, `note.ts`, `rules-beyond-keys.ts`, `decisions/history.ts`, `questions.ts`, `loops.ts`, `next-step.ts`, `step-notes.ts`, `roles/tech-lead.ts`, `roles/engineer.ts`; also `lib/team/round.ts` and `scripts/eval-shapes.ts`
- Tests: new `test/team-comment-round.test.ts`; `test/team-questions.test.ts` (random histories), `test/team-note.test.ts`, `test/team-note-examples.test.ts`, `test/team-roles-planning.test.ts`, `test/team-roles-build.test.ts`, `test/team-round.test.mjs`; `test/helpers/follow-card.ts` learns the event and the report

**Consumes:** `PrComment` and `CommentAnswer` from A.

**Produces for C:** the event `commented`, `commentAnswersIn`, `openComments`. C adds the event, and never looks for the Tech lead's answers in any other way.

**The note.** `changes-requested`, first line `Changes requested:`. To the Tech lead it is `from: user`; to the Engineer it is `from: tech-lead` and holds only the changes. Both are `about: the whole card, round <r>`.

```
comments:
- P1 by junayed on lib/a.ts:12
  comment: The button should say "Download"
  decided: the button's text becomes "Download"
```

`on ...` and `decided:` are left out when there is none. A comment's later lines are indented (`listLines`).

**The Tech lead's report.** With this note `comments` is its only key, with items `<id> — change|no change|unclear — <one sentence>`. Refused: a comment left out, given twice or not in the note; any other key, `plan` too. `planningFilesProblem` in `round.ts` also looks at this report, so a plan or design changed without a word is refused; the same goes for the Engineer in this round. The rule that tells how to write a plan's tasks is left out for this note. Rules text:

> Answer each comment of the note once, under comments. Your sentence is shown on the pull request, so write it for the reader. Say change when any file must change, a doc such as the readme too, and say what the result is. The Engineer makes every change in this round, also one in a doc. Say no change when nothing must change, and give the reason. Say unclear when you can't tell what is meant: your sentence is then the question, and do not ask the user in any other way. When a change needs a file that the design doesn't name, ask the Architect before you answer. Leave the plan as it is.

A second paragraph of the same rule, with the card's scratch folder filled in (`scratchDir`). The files are no longer in the branch by then, but they stay in the worktree:

> A comment can answer a question that you asked in an earlier round, or refer to an earlier comment. So before you answer, list `<scratch folder>/handoffs/`. Your earlier reports are named `card.tech-lead.r<round>.<session>.md`, and those about comments have a `comments` key. The file with the same name in `<scratch folder>/notes/` has the comments that the report answers. P1 there is not the P1 of your note.

**The rule for QA, the Check, and the Reviewer when the task is the whole card** (`changesAskedForRule` in `rules-beyond-keys.ts`), with the folder and key filled in:

> People can ask for changes on the pull request once the card is built. A report of the Tech lead in `<scratch folder>/handoffs/` then has a `comments` key. Each line there that says "change" is part of the card. Where it differs from the card or the design, it wins, and a newer report wins over an older one.

**The Engineer's report.** Its keys for this note are `[COMMIT, ...failedOrWhyNot(note), TEST_PASSED]`, and for a chore `[COMMIT, TEST_PASSED]`. `isFixRound` is true for this note, so `no-failing-test` for the whole round is allowed. `outside-design` and `nothing-to-fix` are not offered, and `designProblem` says "ask the Architect" here. Rules text:

> Make each change that the note lists, also one in a doc. When one needs a file that the design doesn't name, ask the Architect.

**Tests of the next step** (`test/team-comment-round.test.ts`):
- comments on a finished card bring the Tech lead, with all of them in the note, also when landing passed but CI had not
- one change among three: the Engineer on the whole card with that one alone, then Reviewer, main merged, QA, scratch cleared, Check, landing
- none to change: scratch cleared, then landing; no Engineer, Reviewer, QA or Check
- none to change, but others' commits came in: QA and Check run first
- the Reviewer gets the range of this round alone, also after an earlier fix of the whole card
- the Tech lead asks the Architect, and goes on in the same round with the answer and the comments
- the Engineer asks the Architect for a file, and goes on in the same round
- stopped, then an answer or a retry: the same role, round and note again
- after two failed fixes and a decision before the comments, the first failure after them is a plain fix: for the Reviewer, QA, the Check and landing. Only landing with no `ready-to-merge` before the comments tests the new code in `loops.ts`; the others are true today
- a landing failure, then comments, then "no change": the failure is fixed, and nothing throws
- comments that were never read are in the next note too, with the newer ones
- three questions before the comments don't count after them
- three rounds of comments, each with a change, never ask the user
- a second set of comments is a round of its own, and the first set is not in its note
- finished tasks stay finished
- `turnAfter` the Tech lead's step is the Engineer
- `openComments` is null after `ready-to-merge`, and not after a stop
- random histories with `commented` at any finished point, also right after a landing failure and twice in a row, show every comment to the Tech lead, and never throw, get stuck or go round for ever

**Tests of the note and the reports:**
- the note's text for both readers, with a comment of several lines
- each refusal above, and the three kinds accepted
- a plan changed in this round is refused
- contract: the rules block shows an example that is accepted for this note, for both roles (`noteOfTheExample` takes `comments` from the example's note)
- the Tech lead's rules name both folders of the card, with this note only
- the rule for QA, the Check and the Reviewer is there for the whole card, and not for a task's Reviewer; the sentences about docs are in both roles' rules

**Commits**
1. `feat(TEMPER-125): let the tech lead answer each comment on a pull request`
2. `feat(TEMPER-125): build the changes that comments ask for`

### Task C: Take comments to the team, reply at the right moments, and the whole way (old 13, 14 and 15, planned: 305 lines)

**Files**
- New: `lib/watch/pr-comments.ts`, `lib/team/pull-request-replies.ts`, `evals/tech-lead-three-comments/`
- Change: `lib/land.ts`, `lib/team/finished-cards.ts`, `role-phases.ts`, `closing.ts`, `core/ticket/story-changes.ts`; `lib/watch/card-speaker.ts`, `pr-upkeep.ts`, `types.ts`, `options.ts`; `lib/upkeep.ts`; `README.md`
- Tests: new `test/watch-pr-comments.test.mjs`, `test/team-pr-replies-build.test.mjs`; `test/upkeep.test.mjs`, `test/watch-upkeep.test.mjs`, `test/land.test.mjs`, `test/team-finished-card.test.mjs`

**Consumes:** all that A and B produce, with the signatures above, which are those that were built. `host.conversation` has the three calls, and each throws a `HostError` when GitHub fails. `readReply` throws when a comment has no answer, which an accepted report rules out. `stoppedReply` doesn't escape `ticket`. Also `heldCard` in `test/helpers/finished-card.mjs`; `takeUp`, which already takes the newest branch and makes the draft.

**Produces**

```ts
// lib/team/finished-cards.ts, in place of markToFix and failureToFix
export type WorkForTeam = Extract<CardEvent, { kind: 'landing-failed' | 'commented' }>;
// A newer failure replaces only a failure. Of comments, only those whose id is in no event yet are added, and no event when there are none.
export function markToGoOn(finished: FinishedCard, work: WorkForTeam): void;
export function workToGoOn(finished: FinishedCard): WorkForTeam | null;
// lib/watch/card-speaker.ts: sendToFix becomes
  sendToTeam(card: Card, work: WorkForTeam): Promise<boolean>; // land.ts and upkeep.ts give { kind: 'landing-failed', failure }
// lib/watch/types.ts: Memo gains
  prReplies: Map<string, PrReply[]>;                                    // by card id, oldest first: not posted yet
  conversationsRead: Map<string, { updatedAt: string; isReadAgain: boolean }>;
// lib/team/pull-request-replies.ts
export function replyAfterRole(build: Build, event: CardEvent): void;   // puts it in prReplies
export function replyAfterStop(build: Build, needs: NeedsYou): void;
// lib/watch/pr-comments.ts
export type PrComments = {
  takeNew(card: Card, rec: PrRecord): Promise<boolean>;                 // true: the card is on its way to the team
  sayReady(card: Card, rec: PrRecord): void;
  sayPlaceLost(card: Card, rec: PrRecord): void;
};
export function prComments(o: CycleOptions, m: Memo, ctx: Ctx, speaker: CardSpeaker): PrComments;
export function postReplies(o: CycleOptions, m: Memo, ctx: Ctx, rec: PrRecord): void;
```

**When**
- `postReplies` runs for each record before its upkeep. It reads the comments, posts in order what is not there by its mark, and drops what is. A failure is one note in the log, and the rest waits for the next poll. It never throws. In Done, or once the pull request has ended, what waits is dropped.
- `takeNew` is called in `upkeepPr` after `finishSending` and before main is merged, for records of kind `ticket` in `ci` or `review`. In this order:
  1. `unread` is `commentsToRead(finished.progress.events) ?? []` of the held card. This doesn't ask GitHub, and doesn't depend on `updated_at`.
  2. With nothing unread, and `updated_at` the same at the last two polls: false.
  3. Read the comments. `newComments(all, taken)` works on them as GitHub gave them; `taken` is every id in the held card's `commented` events.
  4. Redact the new ones: `author`, `text` and `place`, never `id`.
  5. Held, with anything unread or new: `sendToTeam` with `[...unread, ...new]`. Not held, after a restart, and anything new: `restartedReply`, and upkeep goes on. A held card in another column is not a restart: false, and nothing is said.
  6. Last, note `updated_at` in `conversationsRead`, but not when a new comment was neither sent nor given a reply: it must be read again at the next poll.
- **Unread comments and `ready-to-merge`.** A send can fail, or be dropped by `dropFix`, after `commented` was added. So `markReadyToMerge` adds no `ready-to-merge` while `commentsToRead` is not null. Then `nextStep` gives the Tech lead and `openComments` the comments, with no `stopped` or `retried` added.
- **Redaction.** Ids and marks are matched on the raw comments before anything is redacted, and ids are never redacted, so a secret can't break the match. A finished `PrReply` is never redacted again, as that could change its mark.
- `replyAfterRole` runs in `endRole`, once for each report: `readReply` after the Tech lead's, `changedReply` after an Engineer round with a commit, both only while `openComments` is not null. `openComments` gets the events with the new one added, as `build.progress` doesn't have it yet. The commit is the last one in the report's `commit`. The commits go to GitHub at the start of the next poll, before the reply.
- `replyAfterStop` runs in `endAs` after the card is told: for `block`, and for `leave` to any column but Done. `nth` is the number of `stopped` events on the card, plus 1. `CardSpeaker.block` does the same for a stop at landing or in upkeep. `happened` is `inOneLine`, `needed` is the first option.
- `sayReady` runs when upkeep gives `review`, and whenever `takeNew` has read a pull request in `review` and found nothing new: `readyReply` when `promisedComments` is not null. The second is for a `read` reply that GitHub took late. It reads the pull request, not the events, so it also works after a restart.
- `sayPlaceLost` runs in `upkeepPr` where a record in `building` is skipped, when temper neither holds nor builds the card: `placeLostReply` when `promisedComments` is not null.
- A reply whose mark waits in `prReplies` already is not added again.
- Summaries, answers and stops are redacted (`redactedAll`) before they go to `replies.ts`, and comments once more, as a secret can have become known since: again without their ids.

**New comments (old 13):**
- a comment on a pull request in review brings the card to In Progress, the pull request to draft and the Tech lead to work
- two within one poll are one round; one by temper itself starts none
- one while the team works is not read, and starts the next round once the card is finished again
- nothing but `updated_at` is read from the third poll without a change on
- Kaneo fails while the card is sent: it is sent at the next poll, with the same comments once
- the pull request is merged or closed meanwhile: the card ends as today, and no reply is posted
- the card in Done or Backlog: nothing is read; back from Backlog, the comment is taken up
- Kaneo fails while a comment is sent, and the send is dropped; the checks then turn green: no `ready-to-merge` in the events, the Tech lead gets the comment at the next poll though `updated_at` is the same, and its reply is posted
- the same with a newer comment: both are in one note, each once
- a held card that the user moved to Testing just before the send: no reply, and the comment is taken up once the card is back, though `updated_at` is the same
- a secret in a comment's text and one in its file name: neither is in the events, the note, the card or the reply, and the comment is not new again at the next poll
- a secret that is part of an id or of a mark changes neither
- commits that the user pushed are in the branch before the Tech lead starts
- after a restart: one reply and no more, also after a second restart; a round that was half done is closed once

**Replies (old 14):**
- after the Tech lead, after each Engineer round with a commit, when ready, when stopped, in that order
- GitHub down at each of these: the build goes on, and the replies come in order once it is back
- a post whose answer was lost (`postAnswerLost`): the next poll reads the comments again, finds the mark and drops the reply; GitHub has it once after three polls
- GitHub down from the Tech lead's report until the checks are green: `read`, `changed` and `ready` all come, in order
- stopped twice in one round: two replies; ready once, also when main is merged again later
- a repo without drafts: "Don't merge yet" on the pull request and in STATUS
- a secret in a comment, a summary or a stop is not in the reply

**The whole way, the README and the eval (old 15):**
- the whole watcher, from a comment to "Ready to merge", with the exact comments on the pull request
- the same with nothing to change
- an "unclear", then the user's answer "the top one": the Tech lead's start message names both folders, the earlier report and note are there in the worktree, and the change is made
- the eval `tech-lead-three-comments`: a change, no change, unclear
- the README: how to comment, whose comments count, that an edit doesn't, what each reply means, what happens after a restart

**Commits**
1. `feat(TEMPER-125): take comments on a finished pull request to the team`
2. `feat(TEMPER-125): say on the pull request what the team does`
3. `feat(TEMPER-125): test comments the whole way and describe them`

## Stories

| Stories | Task |
|---|---|
| 46, 48, 53, 54, 55 | C |
| 47, 56, 57, 64 | A; C uses it |
| 49, 50, 51 | B; the texts in A |
| 52, 58 | B |
| 59, 60, 61, 62, 63, 65, 66 | the texts and marks in A, the moments in C |
| 67, 70 | part 1; the new event keeps 70 true |
| 68, 69 | C |
