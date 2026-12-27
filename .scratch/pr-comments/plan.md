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
   at each moment: replies.ts writes the text ─► Memo.prReplies ─► posted at the end of the card's next upkeep, once, by its mark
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
| new `lib/watch/pr-comments.ts` | take new comments to the team, say when it is ready or that temper restarted, post waiting replies | C | 140 | 140 |
| new `lib/team/pull-request-replies.ts` | which reply is owed after a role's report or a stop, and the queue | C | 66 | 66 |
| `finished-cards.ts`, `watch/card-speaker.ts`, `core/ticket/story-changes.ts`, `core/decisions/history.ts`, `lib/land.ts` | comments send a finished card back as a failure does | C | 50 | 46 → 62, 82 → 84, 213 → 214, 246 → 248, 754 |
| `core/pull-request/new-comments.ts`, `replies.ts` | every open promise counts; a waiting reply counts as posted; the texts of a restart and a stop | C | 15 | 31 → 36, 123 |
| `lib/upkeep.ts`, `watch/pr-upkeep.ts`, `watch/types.ts`, `watch/options.ts`, `role-phases.ts`, `closing.ts` | call the two new modules at the right moments | C | 36 | 294 → 298, 165 → 172, 148 → 153, 189 → 191, 145 → 148, 187 → 190 |
| `README.md`, `evals/tech-lead-three-comments/` | docs, one eval | C | 28 | |

Paths that start with `core/` are under `lib/team/`, and bare names are in `lib/team/`. No file passes 400 lines, so none needs a split. `card-build.ts` goes from 371 to 375 in task C, and `core/ticket/needs-you.ts` from 57 to 65. `core/decisions/stops.ts` (354) doesn't change.

**Planned: about 850 lines of code (A 245, B 270, C 335, shared docs in C). Times 2.5: about 2,125.** C grew from 305 when its design was attacked. The earlier 490 left out the mark, the note's rules and examples, the replies that wait when GitHub is down, and the way back to the team. Tests are not counted.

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
export type Moment = 'read' | `changed-${string}` | 'ready' | `stopped-${number}` | 'restarted'; // stopped-<when, in milliseconds>
export type ReplyMark = { moment: Moment; ids: readonly string[]; unclear: readonly string[] }; // `unclear`: those of `ids` that got a question; [] but in `read`
export type PrReply = { mark: string; text: string }; // `text` ends with `mark`
export function markText(mark: ReplyMark): string;
export function markIn(text: string): ReplyMark | null;
export function isByTemper(text: string): boolean;

// lib/team/core/pull-request/new-comments.ts (A)
export type Promised = { ids: readonly string[]; isChanged: boolean };
export function newComments(all: readonly PrComment[], taken: readonly string[]): PrComment[]; // a `stopped` mark answers nothing
export function promisedComments(all: readonly PrComment[]): Promised | null; // every `read` that is not closed yet
export function isPosted(all: readonly PrComment[], reply: PrReply): boolean;
export function openQuestions(all: readonly PrComment[]): PrComment[]; // the newest `read` mark that names the comment has it as unclear

// lib/team/core/pull-request/replies.ts (A). Every text given must be redacted already: it is cut to size here.
type Comments = readonly PrComment[];
export function readReply(comments: Comments, answers: readonly CommentAnswer[]): PrReply;
export function changedReply(comments: Comments, change: { summary: string; commit: string }): PrReply;
export function readyReply(promised: Promised, questions: Comments): PrReply; // questions: the comments whose question is still open
export function stoppedReply(comments: Comments, stop: { at: number; ticket: string; happened: string; needed: string }): PrReply;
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
// All three work from one set: the comments that the Tech lead's last report on comments called unclear, then every comment since that report. P1, P2 mean the same in the note, the report and the replies.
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

- `<moment>` is `read`, `changed-<commit, 7 characters>`, `ready`, `stopped-<when, in milliseconds>` or `restarted`. The ids are those of the round's comments, in order. In a `read` mark, an id with `?` after it (`comment-3?`) is a comment that the Tech lead called unclear; a mark without any `?` asks nothing. So each reply has a mark of its own, and the same mark is never posted twice.
- A comment is temper's when it starts with `🔧 temper:`, or when it starts with `>` and its last line is a whole mark. Only a whole mark on the last line names ids. A comment by temper is never new. A `stopped` mark names comments but doesn't answer them, so after a restart they are new. `newComments`, `promisedComments` and `isPosted` read marks only from comments that are `isByTemper`.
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
9. A card that the user moves while a role works says so on the pull request, but not in Done or Ready. When the team is done and landing or the checks are under way, a move says nothing there: the team hasn't stopped. If wrong: one more call.
10. Replies that wait for GitHub are kept in memory only. After a restart, `placeLostReply` or `readyReply` closes what was promised, and what has no reply gets `restartedReply`. If wrong: a field in `prs.json`.
11. Comments on a project's pull request are not read (TEMPER-110). If wrong: one condition.
12. The rules for reading comments go in the rules block, as the Tech lead's brief has 499 of its 500 words. If wrong: move the text.
13. What the user asks for in a comment is part of the card and wins where it differs from it, for QA, the Check and the Reviewer of the whole card. If wrong: one rule text.
14. The answer to an "unclear" comes with a pointer to the Tech lead's earlier reports and notes on disk, not with their text in the new note. If wrong: earlier questions go in the note.
15. Comments that nobody has read keep `ready-to-merge` out of the events, although the pull request is ready. If wrong: one condition.
16. `stopped-<when>` has the time of the stop, not a count: it needs no memory and no clean-up, and can't come back when a card is let go and followed again. If wrong: one number.
17. A waiting reply counts as posted when temper works out what is new or promised. If wrong: one function.
18. "Ready to merge" is worked out in one place, from the pull request, at the poll after the checks are green. If wrong: one call in `upkeep.ts`.
19. Replies are posted after a card's upkeep, not before, so that a "Ready to merge" that upkeep has just made untrue is never posted. If wrong: the order of two lines.
20. No reply is ever given up because GitHub refuses it: it waits, and the log says so once. Without the right to post, all later ones would fail too, and they come in order once the token is right. If wrong: one condition.
21. A stop reply says what is needed in one of three fixed sentences and points to NEEDS YOU, as its options can hold paths and commands of the VM. If wrong: one table. For the same reason it gives only the first line of what happened. If wrong: one function.
22. In Done, waiting replies are kept, not dropped, in case the card comes back. If wrong: one condition.
23. Without a `changed` reply, "Ready to merge" says only that the team is done, not that nothing was changed: a fix that no comment asked for, or a reply lost at a restart, leaves no `changed` there. With one, "have passed the change" is always true: a change reaches landing only through the Reviewer, QA and the Check. If wrong: one text.
24. A question of the Tech lead without an answer is told in the last reply, in place of "Ready to merge." (decision 4; found in the live test, 2026-12-27). It doesn't hold the pull request back: no decision asks for that, and the user may merge without answering. If wrong: one text.
25. Which questions are open is worked out from the pull request alone, by the `?` in the newest `read` mark that names the comment, so it survives a restart. A comment that the user deletes takes its question with it. If wrong: one function.
26. temper doesn't guess whether a later comment is the answer. An unclear comment comes back in the Tech lead's next note, before the new ones, and the Tech lead answers it again: change, no change, or still unclear. So a comment about something else doesn't hide an open question. It never starts a round by itself. If wrong: the question is asked again in each round until it is answered; the cure is one condition in `newestSet`.
27. A comment that came while the team worked is read at the next poll, about a minute after landing, not before the pull request leaves draft. "Ready to merge" isn't posted in that minute, and one more read in landing would only make the gap smaller. If wrong: one read in `lib/land.ts`.

**The last reply with an open question** (rulings 24 to 26). The comments are quoted first, redacted and cut like every quote:

```
> the text in the readme is not right

🔧 temper: the Reviewer, QA and the Check have passed the change. The Tech lead's question about the comment above is still open. Answer it in a new comment, or merge without an answer.
```

- Without a `changed` reply it starts with "the team is done." With several: "The Tech lead's questions about the comments above are still open. Answer them in a new comment, or merge without an answer."
- "Ready to merge" stands only in a reply with no open question. The mark is `ready` in both cases, so it closes the round and is posted once.
- Code: `reply-mark.ts` (write and read `?`), `replies.ts` (`readReply` fills `unclear`, `readyReply`), `new-comments.ts` (`openQuestions`; `promisedComments` names each id once, as two open rounds can share one), `watch/pr-comments.ts` (`sayReady` gives `readyReply` the redacted open questions), `core/decisions/comment-round.ts` (`newestSet` puts the last set's unclear comments first), `core/rules-beyond-keys.ts` (`earlierAnswersRule`: "A comment that you called unclear is in your note again, before the new ones. If they answer your question, decide now. If not, say unclear and ask again."), README. About 45 lines; no file comes near 400.

| The case | What the pull request says at the end |
|---|---|
| only an unclear comment | the team is done, and the question is open |
| the answer in a new comment | a new round quotes both comments; then "Ready to merge." |
| a later comment about something else | the Tech lead asks again, and the last reply names the question |
| a restart while the card waits for the checks | the same last reply, from the marks |
| a restart while a role works | `placeLostReply`, as before |
| a stop | `stoppedReply`, as before; the question is named once the team is done |
| the `read` reply was lost at a restart | nobody saw the question, so none is open; the comments get `restartedReply` |
| the answer comes just before the last reply | the reply can still say "open"; the next poll takes the answer up |

Known limits: an unclear comment that the user deletes still comes back in the Tech lead's next note, so the question can be asked once more; the last reply leaves it out. After a restart, an answer gets "temper has restarted", and the last reply still calls its question open and asks for a new comment, until TEMPER-126. A `read` mark written before the `?` existed (pull request #48) names no open question. For about a minute after landing, a comment written during the work is unread while the pull request is out of draft and the card says that the user merges it. An approval with a text such as "LGTM" is a comment, so it starts a round. The proof of a failing test counts only in the plan's test files, as in every fix of the whole card: with a new test file the Engineer gives the reason instead. A comment is not read while its card is in Testing, Blocked, Backlog or Done. A `changed` reply can name a commit that GitHub gets a little later, when a push fails and the post doesn't. "Have passed the change" speaks of the team's change, not of commits that the user pushed later. When replies could not be posted before a restart, a change that was made can get "temper has restarted". When a pull request whose round is over breaks before its "Ready to merge" was posted, or breaks after a restart, only the card says so. With a token of a GitHub App temper wouldn't see its own replies: it needs the user's.

## Sessions

Regrouped by the user on 2026-12-26: six tasks became three. The old numbers stand in brackets.

| Session | Work | Ends with |
|---|---|---|
| E | tasks A and B | a handover on TEMPER-125. No gates, no push, no pull request |
| F | task C, then typecheck, lint and the full test suite in place of C's wide set (user, 2026-12-26) | a handover on TEMPER-125 |
| G | whole-branch review on the most capable model, evals, live test, gates on the final code | the pull request |

When a session's context is compacted: finish the step in progress, write the handover and stop.

### Session G, step by step

Agreed with the user on 2026-12-26, so that the slow steps run once. In part 1 the full suite ran three times at about 20 minutes, the type check first ran at the very end, and the session was compacted during the live test.

Read the newest handover on TEMPER-125 first. Then go by this order: it wins over the order in `temper:work-feature` B5 to B7, but no check is left out.

1. **Start:** `git fetch`. When main has moved, merge it in now, before the review.
2. **Whole-branch review** by a fresh helper on the most capable model, from 46788d42 to the head. It also decides every line of `minor-findings.md`.
3. **One wave of fixes,** at most two rounds, with the closely related tests only. Then `temper:check`'s panel, and its fixes: at most two rounds.
4. **Side by side, once the code stands still:**
   - the evals on this Mac: `pnpm evals` on Node 26, on the user's subscription, never in CI;
   - the live test, by a helper of its own from `live-test.md`. The session doesn't follow it step by step: it reads the report, and looks at the real pull request and card itself.
   Don't run the full suite beside the evals: both load the Mac.
5. **All gates once, on the final code:** the Gates line of `.claude/temper.md`, on Node 26, with the test suite as plain `pnpm test`. When a fix comes after this, run them again. A fix in `lib` after the live test: say on the card what the live test didn't see, or repeat that part.
6. **The pull request,** with a short text: one sentence, 3 or 4 bullets, one line on the gates. The rulings and the test record go on the card. The user merges.
7. **CI:** when a job takes over 240 seconds, raise the number of splits in `ci.yml` (now 16).

8. **At the end, say on TEMPER-139 and in the handover what this order saved,** with times: how often the full suite ran, when type and lint errors were found, and whether the session was compacted. TEMPER-139 brings the order into temper's own skills, and waits for this.

When the session is compacted: finish the step, write the handover, and stop, also in the middle of the live test.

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
| `readyReply`, no `changed` reply known | `🔧 temper: the team is done. Ready to merge.` |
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

### Task C: Take comments to the team, reply at the right moments, and the whole way (old 13, 14 and 15, planned: 335 lines)

**Files**
- New: `lib/watch/pr-comments.ts`, `lib/team/pull-request-replies.ts`, `evals/tech-lead-three-comments/`
- Change: `lib/land.ts`, `lib/upkeep.ts`; `lib/team/finished-cards.ts`, `role-phases.ts`, `closing.ts`, `core/ticket/story-changes.ts`, `core/decisions/history.ts`; `lib/watch/card-speaker.ts`, `pr-upkeep.ts`, `types.ts`, `options.ts`; `README.md`
- Change, built in task A: `core/pull-request/new-comments.ts`, `replies.ts`
- Tests: new `test/watch-pr-comments.test.mjs`, `test/team-pr-replies-build.test.mjs`; `test/team-pr-new-comments.test.ts`, `test/team-pr-replies.test.ts`, `test/upkeep.test.mjs`, `test/watch-upkeep.test.mjs`, `test/land.test.mjs`, `test/team-finished-card.test.mjs`

**Consumes:** all that A and B produce. `host.conversation` has the three calls, and each throws a `HostError` when GitHub fails. `readReply` throws when a comment has no answer. `stoppedReply` doesn't escape `ticket`. Also `heldCard` in `test/helpers/finished-card.mjs`; `takeUp`, which already takes the newest branch and makes the draft.

**Changes to what task A built.** Where task A's section above says otherwise, this wins.
- `promisedComments`: every `read` that no later `ready` or `restarted` closes is promised, not only the newest. `ids` has the ids of all of them, in order. `isChanged`: a `changed` came after the oldest of them. The old test "what is promised is the newest set of comments read, and whether a change came after it" becomes "what is promised is every set of comments read and not closed": both sets, `isChanged: true`.
- `newComments`: a `stopped` mark doesn't make its comments known. The other moments do.
- `withWaiting` is new.
- `stoppedReply`: `nth` becomes `at`, the time of the stop in milliseconds, so the mark is `stopped-<at>`. `STOP` in `test/team-pr-replies.test.ts` changes with it.
- `readyReply` without a change says "the team is done." in place of "nothing was changed."
- `restartedReply` says "temper has restarted, so it can't act on this.", without "since it finished this pull request": the pull request can be half-built. `RESTARTED` in the same test changes.

**Produces**

```ts
// lib/team/core/decisions/history.ts
export type WorkForTeam = Extract<CardEvent, { kind: 'landing-failed' | 'commented' }>;
// lib/team/core/pull-request/new-comments.ts
// The waiting replies come after the posted comments, as if they were posted already.
export function withWaiting(posted: readonly PrComment[], waiting: readonly PrReply[]): PrComment[];
// lib/team/core/ticket/story-changes.ts, in place of whatBroke and waitsForFix
export function whyBackToTeam(work: WorkForTeam): string;             // for comments: 'there are new comments on the pull request'
export function goesBackToTeam(work: WorkForTeam, next: Step): Pick<CardStory, 'now' | 'next'>; // for comments: '…, and the team will read them'
// lib/team/finished-cards.ts, in place of markToFix and failureToFix
export function markToGoOn(finished: FinishedCard, work: WorkForTeam): void;
export function workToGoOn(finished: FinishedCard): WorkForTeam | null; // the last event, when isToFix is on and it is work
export function takenComments(events: readonly CardEvent[]): string[];  // the ids in every `commented`
// lib/watch/card-speaker.ts: sendToFix becomes
  sendToTeam(card: Card, work: WorkForTeam): Promise<boolean>; // land.ts and upkeep.ts give { kind: 'landing-failed', failure }
// lib/watch/types.ts: Memo gains, by card id
  prReplies: Map<string, PrReply[]>;                                    // oldest first: not posted yet
  conversationsRead: Map<string, { updatedAt: string; isReadAgain: boolean }>;
// lib/team/pull-request-replies.ts. A Build is an OnCard.
type OnCard = { o: CycleOptions; m: Memo; card: Card };
export function replyAfterRole(on: OnCard, events: readonly CardEvent[]): void;  // the last event is the role's report
export function replyAfterBlock(on: OnCard, events: readonly CardEvent[], needs: NeedsYou): void;
export function replyAfterMove(on: OnCard, events: readonly CardEvent[], column: string): void;
export function redactedComments(comments: readonly PrComment[], o: CycleOptions): PrComment[]; // never the ids
export function queueReply(m: Memo, cardId: string, reply: PrReply): void; // not when the same mark waits already
// lib/watch/pr-comments.ts
export type PrComments = {
  takeNew(card: Card, rec: PrRecord): Promise<boolean>;                 // true: the card is on its way to the team
  sayPlaceLost(card: Card, rec: PrRecord): void;
};
export function prComments(o: CycleOptions, m: Memo, ctx: Ctx, speaker: CardSpeaker): PrComments;
export function postReplies(o: CycleOptions, m: Memo, ctx: Ctx, rec: PrRecord): void;
```

`upkeepPr` takes `CardSpeaker & PrComments`; `upkeepOne` makes the speaker once and spreads both. `prComments` only binds: its steps are functions of the module. `lib/team/**` already imports from `lib/watch/**` (`closing.ts`, `role-phases.ts`), and the shared reply functions live in `lib/team`, so no new direction is needed.

**Three rules that everything below uses**
1. **A reply that waits counts as posted.** `takeNew` and `sayPlaceLost` always read `withWaiting(comments, prReplies of the card)`. So a comment is never answered twice, and a `read` that GitHub has not taken yet is promised already. Only `postReplies` asks what is really on GitHub.
2. **temper knows a card** when `isHeld(card)`, or when `m.build` is for it. A card in `prs.json` that temper doesn't know was lost by a restart.
3. **The conversation is read** when `updated_at` is not the same as at the last two polls. It is noted in `conversationsRead` last, only when everything read was dealt with and nothing was sent to the team. So after any failure it is read again.

**When: the watcher**
- `takeNew` is called in `upkeepPr` right after `finishSending`, before main is merged, so for records in `ci` or `review`. Only for kind `ticket`. In this order:
  1. A card that temper knows, but that isn't in `finishedCards` or isn't in In Progress or In Review (`isFollowed`): false. GitHub isn't asked and nothing is noted.
  2. `unread` is `commentsToRead(events) ?? []` of the held card; none after a restart. With nothing unread and rule 3 saying no: false.
  3. Read the comments. `newComments(all, taken)` works on them as GitHub gave them; `taken` is `takenComments(events)`, and `[]` after a restart. Then redact the new ones: `author`, `text` and `place`, never `id`.
  4. Held, with anything unread or new: return what `sendToTeam` says for `[...unread, ...new]`. Note nothing.
  5. After a restart, with anything new: queue `restartedReply`.
  6. The record is in `review` and `promisedComments` is not null: queue `readyReply`.
  7. Note `updated_at`. False.
- **"Ready to merge" has this one place (step 6).** When upkeep gives `review`, `keepOrLetGo` deletes the card's entry in `conversationsRead`, so the next poll reads the pull request whatever `updated_at` says. A failure of GitHub there is read again. `upkeep.ts` itself makes no reply. It can't be said with a comment still unread or new, as step 4 comes first.
- `sayPlaceLost` is called in `upkeepPr` where a record in `building` or `blocked` or a card with `ready-to-land` is skipped. It does something only for kind `ticket`, phase `building`, no `ready-to-land` label (landing goes on with that card after a restart), and a card that temper doesn't know. By rule 3 it reads the comments, queues `placeLostReply` when `promisedComments` is not null, then `restartedReply` for the redacted `newComments(all, [])` when there are any, and notes `updated_at`.
- `postReplies` is called in `upkeepAll` for each record after its upkeep, also when that threw. With nothing waiting it asks nobody. It looks up the record again, as upkeep changes its phase:
  - no record, as the pull request has ended: what waits is dropped.
  - the card is in Done by `ctx.cards`: nothing is posted, and what waits is kept.
  - the record is not in `review`: a waiting `ready` is dropped (`markIn`). It comes again by step 6 when it is true again.
  - then it reads the comments once and goes through what waits, in order: `isPosted`, or else `post`. Each one leaves `prReplies` as soon as that is done. The first failure of any kind ends it: one `noteOnce`, and the rest waits for the next poll. It never throws.
- A failure of GitHub in `takeNew` or `sayPlaceLost` goes through to `upkeepThrew` and counts there like any other call of upkeep.
- `keepOrLetGo` also deletes `conversationsRead` when the record is gone.

**When: the card's events**
- `markToGoOn` always turns `isToFix` on. A failure replaces a last event that is a failure. Of comments, only those whose id is in no event are added; with none left no event is added, and the card still goes to the team for the unread ones.
- A send can fail, or be dropped by `dropFix`, after `commented` was added. So `markReadyToMerge` adds no `ready-to-merge` while `commentsToRead` is not null. Then `nextStep` gives the Tech lead and `openComments` the comments, with no `stopped` or `retried` added.

**When: the team**
- `replyAfterRole` runs in `endRole`, when `afterReport` gives `progress`, with those events, as `build.progress` doesn't have the new one yet. It does something only when the last event is a `round` and `openComments(events)` is not null:
  - the report has the key `COMMENTS.key`: `readReply`.
  - the Engineer's report has the key `COMMIT.key`: `changedReply` with the last commit in it.
  - anything else, such as the Tech lead's decision after failed fixes, its answer to a question, or a round of the Reviewer: no reply.

  The commits go to GitHub at the start of the next poll, before the reply.
- A stop reply is made after `block()` went through, once, from the `needs` that the card got: `replyAfterBlock` in `blockAndHold` just before `hold`, with `build.progress.events`; and in `CardSpeaker.block`, only in the branch that blocks, with the events of the card in `finishedCards`, or `[]`.
- `replyAfterMove` runs in `endAs` for `leave`, just before `hold`. Nothing for Done and Ready: in Ready the next poll goes on by itself.
- All of them say nothing when `openComments` is null. `at` is `o.now()`.

| Stop | `happened` | `needed`, after "What is needed, on the card KAN-1: " |
|---|---|---|
| `wayOn` is `answer` | `inPublic` of the redacted `happened` | `a comment there that starts with "Answer:", as its NEEDS YOU says` |
| `ready` | the same | `put right what its NEEDS YOU names, then move it to Ready` |
| `none` | the same | `its NEEDS YOU says what you can do` |
| moved by the user | `the card was moved to <column>` | `move it to Ready, and the team goes on` |

The options of NEEDS YOU are not quoted, as they can hold a path on the VM and git commands. Of `happened`, only the first line is, as the lines after it hold what a role, git, a gate or GitHub said. `inPublic(happened)` is new in `core/ticket/needs-you.ts`, beside `inOneLine`, which stays for the log:
- one line: that line, as it is;
- more lines, and the first ends with `:`: the first line and ` see the card`;
- more lines, and the first ends otherwise: the first line and ` See the card.`

So a first line may hold only what everybody may read. Two kinds of stop break that today, and are put right where they are written:
- `whatFailed` in `card-build.ts` gives the place of a role's log on the VM in its first line. It now says only `temper could not put all of the history of <worker> on the card`. A new `whereItsLogIs(phase): string[]` gives `its log is kept at <path>` or `there is no copy of its log` for the phase `saving`, and nothing for the others. `waitOrEnd` puts it in the details, after the reason; `goOnWithout` puts it after the reason, with `; ` between them.
- The two stops for red CI in `lib/upkeep.ts` speak of "the comment above", which is on the card. That sentence starts on a line of its own (`\n` in place of the space before "The end of its log" and "The comment above").

**Redaction.** Ids and marks are matched on the raw comments before anything is redacted, and ids are never redacted, so a secret can't break the match. The report and the stop are redacted (`redactedAll`, `redacted`) before they go to `replies.ts`, and comments once more, as a secret can have become known since. A finished `PrReply` is never redacted again, as that could change its mark.

**For the tests.** The fake `gh` needs `permissions: { owner: 'admin' }`, or temper's own replies aren't seen. A test that adds a comment must change `updatedAt` too. `state.fail` can break reading (`api repos/o/app/issues/1/comments?per_page=100`) and posting (`api repos/o/app/issues/1/comments`) apart. A restart is a new `opts` object, as the memo hangs on it. `test/upkeep.test.mjs` gives `takeNew` and `sayPlaceLost` beside `finishSending`. Tests that call `sendToFix` call `sendToTeam` with `{ kind: 'landing-failed', failure }`.

**New comments (old 13):**
- a comment on a pull request in review brings the card to In Progress, the pull request to draft and the Tech lead to work
- two within one poll are one round; one by temper itself starts none
- one while the team works is not read, and starts the next round once the card is finished again
- nothing but `updated_at` is read from the third poll without a change on
- Kaneo fails while the card is sent: it is sent at the next poll, with the same comments once
- GitHub fails while the comments are read: they are read at the next poll
- the pull request is merged or closed meanwhile: the card ends as today, and no reply is posted
- the card in Done or Backlog: nothing is read; back from Backlog, the comment is taken up
- a send that is dropped after `commented` was added: `markReadyToMerge` adds no `ready-to-merge`; the Tech lead gets the comment at the next poll though `updated_at` is the same, and its reply is posted
- the same with a newer comment: both are in one note, each once
- `markToGoOn` with comments that are all in the events adds no event and turns `isToFix` on
- a held card in Testing: GitHub isn't asked; the comment is taken up once the card is back
- a held card that the user moved to Testing just before the send: no reply, and the comment is taken up once the card is back, though `updated_at` is the same
- a secret in a comment's text and one in its file name: neither is in the events, the note, the card or the reply, and the comment is not new again at the next poll
- a secret that is part of an id or of a mark changes neither
- commits that the user pushed are in the branch before the Tech lead starts

**After a restart:**
- a new comment on a pull request in review gets one reply and no more, also after a second restart
- a round that was half done is closed once with `placeLostReply`
- while the Tech lead works, before its reply: the comment gets one `restarted`, also after a second restart
- a comment written while the Engineer works: `placeLostReply` for the round and `restarted` for the comment, each once; from the third poll on only `updated_at` is read
- a card with `ready-to-land`: no `restarted`, and one `ready` at the end
- a comment that has only a `stopped` reply gets one `restarted`
- the post fails and a second comment comes: each comment is quoted once
- GitHub fails as the place is lost: the reply comes once, at the next poll that works

**Replies (old 14):**
- after the Tech lead, after each Engineer round with a commit, when ready, when stopped, in that order
- a decision after two failed fixes in a comment round gives no `read` reply, and the card goes on
- the Tech lead's answer to the Engineer's question in a comment round gives no reply
- GitHub down at each of these: the build goes on, and the replies come in order once it is back
- a post whose answer was lost (`postAnswerLost`): the next poll reads the comments again, finds the mark and drops the reply; GitHub has it once after three polls
- posts fail from the Tech lead's report until the checks are green: `read`, `changed` and `ready` all come, in order
- GitHub fails for the comments only at the poll after the checks are green: `ready` comes once, and the events have one `ready-to-merge`
- the post of `ready` fails and a new comment comes: no "Ready to merge" until the second round is done, and then one that names both comments
- the post of `ready` fails and main is merged in: `ready` comes once, after the checks are green again
- upkeep throws, and a reply that waits is posted all the same
- in Done nothing is posted; out of Done again, what waited is
- stopped twice in one round: two replies, from the build and also from upkeep (CI red on main too, twice)
- moved to Backlog while a role works: the stop reply names the column; moved to Ready or Done, or to Done during landing: none
- a stop because others pushed: neither the worktree's path nor a git command is in the reply
- a stuck role: "The Engineer (the whole card, round 2) got stuck. This is the command that failed, and its error: see the card.", without the command, its path and its error
- Kaneo refuses for good to take a role's history, in a comment round: the stop reply has no path; NEEDS YOU has the log's place in its details
- `inPublic`: one line, a first line with a colon, and one with a full stop
- a comment that needs no change, then red CI at the poll at which `ready` is queued: the Engineer fixes it, and the last reply is "the team is done. Ready to merge."
- a change whose `changed` reply still waits when temper restarts, with `ready-to-land` on the card: `read`, then "the team is done. Ready to merge."
- ready once, also when main is merged again later
- a repo without drafts: "Don't merge yet" on the pull request and in STATUS
- a secret in a comment, a summary or a stop is not in the reply

**The whole way, the README and the eval (old 15):**
- the whole watcher, from a comment to "Ready to merge", with the exact comments on the pull request
- the same with nothing to change: it ends with "the team is done. Ready to merge."
- a change, and during the work a comment that needs none: one "Ready to merge" at the end, which says "have passed the change" and names both
- an "unclear", then the user's answer "the top one": the Tech lead's start message names both folders, the earlier report and note are there in the worktree, and the change is made
- the eval `tech-lead-three-comments`: a change, no change, unclear
- the README: how to comment, whose comments count, that an edit doesn't, what each reply means, what happens after a restart, and that the first start with this version answers the old comments on every open pull request once with "temper has restarted"

**Fix round 1, after review 1.** The rules are above; this is all that changes, about 20 lines.
- Code: `core/pull-request/replies.ts` (one text), `core/ticket/needs-you.ts` (`inPublic`), `lib/team/pull-request-replies.ts` (`inPublic` for `inOneLine`), `lib/team/card-build.ts` (`whatFailed`, `whereItsLogIs`), `lib/upkeep.ts` (two line breaks).
- README, the table of replies. The row `… Ready to merge.`: "The team is done, and GitHub's checks have passed, if the repo has any." The row `the team has stopped`: "The card needs you. The reply says in one line what happened. The card's NEEDS YOU has the rest, and what you can do." The sentence below the table: "The Tech lead's reply ends with "Don't merge yet." when a change will be made. So does a reply that the team has stopped or lost its place."
- Tests that change:
  - `test/team-pr-replies.test.ts`: the text of `readyReply` without a change.
  - `test/watch-pr-comments.test.mjs`: the constant `NOTHING_CHANGED` becomes `TEAM_IS_DONE` with the new text, used in "with nothing to change, only the Tech lead works" and "an unclear comment is asked about, …"; and the comment by temper itself that quotes the old text.
  - `test/team-pr-replies-build.test.mjs`: "a stop gives what happened on one line, without secrets" expects `It failed: see the card. What is needed`, with the secret now in the first line, so that redaction is still tested. "in upkeep, as CI is red on main too, says so each time" also expects `starts no fix. See the card. What is needed`, and no "comment above".
  - `test/team-build-failures.test.mjs`: "that the ticket refuses for good says in NEEDS YOU what is missing" expects `on the card: too large; its log is kept at `.
- New tests, in `test/team-pr-replies-build.test.mjs`:
  - "a stuck role gives neither its command nor a path"
  - "a role whose history the card refuses gives no path of its log" (through the watcher: Kaneo answers 413 to a STATUS that has `The Tech lead: `)
  - "what happened is told by its first line, and points to the card when there is more" (the three cases of `inPublic`)
  - "that the team is done, when only red CI was fixed after a comment that needs no change"
  - "that the team is done, when the reply about the change was lost at a restart"
- Commit: `fix(TEMPER-125): say only what is true and public on the pull request`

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
