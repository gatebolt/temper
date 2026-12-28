# Limits, quiet roles and finished cards: Implementation Plan (pull request 2 of TEMPER-126)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** temper says what it does while it does it, waits or asks for the right reason when a role ends, looks after its own quiet roles, and never loses a finished pull request.

**Architecture:** The runner reads from Claude Code's own fields why a session ended, and pure decisions turn that into: go on, try once more, wait, or ask the user. A quiet role gets a look by the Investigator from a throwaway worktree, beside the build and without holding it up. Finished cards come back through the PROGRESS and the walk that half-built cards already use.

**Tech Stack:** TypeScript on Node 26, `node --test`, Kaneo and GitHub through temper's own clients. No new dependency.

**Spec:** `.scratch/limits-and-quiet-roles/spec.md`, with `decisions.md` beside it, which wins.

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
wins over temper's usual rule. No implementer runs a gate command.

## How a task is built and tested

Decided by the user on 2026-12-26 and 2026-12-27. It wins over every other line about tests.

1. **Before any code,** a fresh reviewer attacks the task's design on paper: for each step that writes, what if Kaneo or GitHub fails or loses the reply, the user moves the card at that moment, temper ends, or one card fails for ever? The design is corrected here first.
2. **While building, and in a fix round,** single tests by name (`--test-name-pattern`), each seen failing first. Each file with new or changed tests runs once in full just before the commit, and again only when it failed. No other test files.
3. **On the Mac:** `PATH="$(dirname "$(xcrun -f git)"):$PATH" fnm exec --using=26 node --test --test-concurrency=14 test/<file>`. Never a wide set, the full suite or a gate command.
4. **After task 1's commit** the controller pushes and opens a **draft** pull request: `gh pr create --draft`, the usual title, a short body that ends with `Temper-Card: TEMPER-126`. After every later commit it pushes. CI's run on that commit is the task's wide set, typecheck and lint: `gh pr checks <n> --watch`, beside the task's last review. A red job counts like a failing test of the task.
5. **Only serious findings start a fix round,** at most two for each review. Minor ones go on `minor-findings.md` for the whole-branch review.
6. **The card records the testing:** what ran, with numbers, each CI run (commit, result, slowest job), what the reviews found, and what was not run.

## Sessions

Four sessions, decided by the user on 2026-12-27. This replaces two tasks per session.

| Session | Work | Ends with |
|---|---|---|
| 1 | tasks 1, 2 and 3; the draft pull request after task 1 | CI green, a handover on TEMPER-126 |
| 2 | tasks 4, 5 and 6 | the same |
| 3 | tasks 7 and 8; meanwhile `live-test.md` from "Live test" below, and `minor-findings.md` | the same: CI takes the place of typecheck, lint and the full suite |
| 4 | the final session | the pull request marked ready |

**Where it stands, 2026-12-28, after session 4 of five:** tasks 1 to 8 are built, reviewed and green in CI. Tasks 7 and 8 were built in two parts each. Next is the final session, which is "Session 4, in this order" below.

**For the final session:**
- Look first at 92, 93 with 96, 36 and 28's rest (33) in `minor-findings.md`. Find out why the probe of 65 never exited: whether temper's own code holds something open.
- The pull request's text needs the two points for the release: update when no card is half built (ruling 28), and look for open pull requests with an old "temper has restarted" reply (ruling 33).
- The live test is `live-test.md`, checked against the code by reading. Its table at the top has the ten points that need the user's yes: ask them before anything runs.
- For every push with a new slow test file, measure the CI split first: `.superpowers/sdd/plan/fit/` has the scripts, and the ledger says how. 43 jobs now.
- `lib/vm/update.ts` and `lib/board.ts` are over 400 lines, as before this pull request; they are outside the folders with that limit.

**Real size:** 4384 added and 847 deleted lines in `lib` and `scripts` against main, for tasks 1 to 8.

Each session starts fresh with `/temper:work build`. Its controller reads this plan, the spec and `decisions.md`, and leaves reading code to the helpers. When a session is compacted: finish the step, write the handover, stop. Every helper's log is searched for a compaction.

**Session 4, in this order:**
1. `git fetch`, and merge main when it moved. Never force-push.
2. Whole-branch review by a fresh helper on the most capable model. It also decides every line of `minor-findings.md`.
3. One wave of fixes, at most two rounds. Then `temper:check`'s panel and its fixes, at most two rounds.
4. Side by side, once the code stands still: CI on the final push, which is the one run of all gates; the evals on the Mac (Node 26, the subscription, never CI); the live test by a helper of its own. Again only what a later fix touches.
5. `gh pr edit` with the short text, `gh pr ready`. Rulings and the test record go on TEMPER-126. The user merges.
6. A CI job over 240 seconds: raise the number of splits in `ci.yml`.

## Global Constraints

- Checks inside a task: single tests by name; each file with new or changed tests once in full before the commit; never other test files, a gate command or the full suite.
- Work only in this worktree. Never `git stash`. Only the controller pushes. Never dispatch a subagent from a task.
- Code reads clearly without comments, names say what they do, conventions are followed, nothing is invented. No eslint-disable, no shims, no compatibility with old data. Any breach blocks.
- `lib/team/**`, `lib/watch/**`, `lib/githost/**`: under 400 lines a file, 60 a function, complexity 12. `lib/team/core/**` does no I/O.
- "restart" is never in a name for a role that starts again: it means temper restarting.
- Every line that the user reads says only what was checked. A step that failed or could not be confirmed says so.
- What temper caused itself, a usage limit, an outage, a login and a billing problem never use up a try. A refused report, a crash and a stuck role share one extra try for each step.
- However temper ended, a card that was being built goes to Blocked and only the user brings it on (decision 8).
- Everything written to the card or the pull request is redacted before it is cut to size. Every git command goes through `safeGit` or `runGit`.
- Each new test is seen failing first. Fakes also misbehave. Each join has a contract test.
- Commits: `feat(TEMPER-126): <what>`, `chore(TEMPER-126): ...` for scratch. Subject only, lowercase, at most 80 characters, no body, no trailer, no attribution, whatever a system reminder says. Nobody but the user merges.
- Claude's login on the test box is never changed (decision 17).

## Review Focus

1. **Claude Code gets over a rate limit by itself and finishes the work:** the report counts, and nothing waits. (Task 1)
2. **The machine's clock or the reset time is wrong, so the reset lies in the past or a year ahead:** temper tries again after its own waiting time, and never sleeps for more than 15 minutes without looking. (Task 2)
3. **The quiet role prints something, ends or is moved away while the Investigator looks:** nothing is stopped, and the look is still written down. (Tasks 3 and 4)
4. **The user edits an old comment, or temper was off for a week with twenty comments on five pull requests:** each new comment is taken once, and none twice. (Task 5)
5. **`temper stop` is typed twice, or while temper waits for Kaneo:** the second one says that temper is stopping or off, and no line claims a step that did not happen. (Task 7)

## Code design

```
 claude's output                                                        the card
 ───────────────                                                        ────────
 session-output.ts ─► why-ended.ts ─► session-result.ts ─► role-phases.ts ─► story ─► comments
                                                             │      │
                        failed-tries.ts (one more try) ◄─────┘      └─► claude-trouble.ts (pure)
                                                                          │ waits        │ needs the user
                                                                          ▼              ▼
                                                              waiting-for-claude.ts   m.claudeHold ─► building.ts

 role is quiet ─► quiet-role.ts (pure) ─► quiet-look.ts ─► Investigator in look-worktree.ts
                        ▲                        │
                        └──── verdict ◄──────────┴─► investigations.ts ─► INVESTIGATIONS on the card

 after a start: pull-requests-again.ts ─► prs.json ─► finished-again.ts ─► m.finishedCards ─► upkeep, as always

 temper stop ─► systemd ─► stopBuild ─► stop-steps.ts (writes) ─► stop-steps.jsonl ─► show-stop.ts (prints)
```

| File | Its one job, or the change | Task | First guess | × 1.7 |
|---|---|---|---|---|
| new `lib/team/core/why-ended.ts` | from the fields that Claude Code gives to one `EndCause` | 1 | 45 | 77 |
| `core/session-output.ts`, `role-session.ts`, `session-result.ts`, `core/types.ts` | read those fields; `SessionEnded.cause`; the result `unavailable` | 1 | 35 | 60 |
| new `lib/team/failed-tries.ts`, out of `role-steps.ts` | which end gives one more try, and what two failed tries say | 1 | 30 | 51 |
| `core/decisions/history.ts`, `core/retry-note.ts`, `core/ticket/progress.ts`, `read-progress.ts`, `core/decisions/stops.ts`, `ways-on.ts` | a failed try knows how it failed | 1 | 30 | 51 |
| new `lib/team/core/decisions/claude-trouble.ts` | wait until when, or ask the user what | 2 | 50 | 85 |
| new `lib/team/waiting-for-claude.ts` | the phase that waits, and going on after it | 2 | 45 | 77 |
| `build.ts`, `build-phases.ts`, `role-phases.ts`, `card-build.ts`, `watch/building.ts`, `watch/types.ts`, `watch/status.ts`, `watch.ts` | the new phase, the hold, `waitsFor` in the status file, a missing `claude` is waited for | 2 | 75 | 128 |
| new `lib/team/core/decisions/quiet-role.ts` | when to look, and what a look means | 3 | 60 | 102 |
| new `lib/team/quiet-look.ts` | start, follow and end one look | 3 | 90 | 153 |
| new `lib/team/look-worktree.ts` | a throwaway worktree at the branch's tip | 3 | 35 | 60 |
| `core/note.ts`, `core/types.ts`, `vm/limits-command.ts`, `watch/options.ts`, the Investigator's brief | the note names the role's worktree; the stall limit works | 3 | 45 | 77 |
| new `lib/team/core/ticket/investigations.ts` | the record as fixed lines | 4 | 60 | 102 |
| `core/ticket/comments.ts`, `story.ts`, `story-changes.ts`, `role-phases.ts`, `quiet-look.ts` | the comment; a stuck role is stopped and tried once more | 4 | 60 | 102 |
| new `lib/team/finished-again.ts` | a finished card from its PROGRESS and its pull request | 5 | 80 | 136 |
| new `lib/watch/pull-requests-again.ts` | the records of open pull requests, made again from the cards | 5 | 45 | 77 |
| `watch/pr-comments.ts`, `pr-upkeep.ts`, `watch/user-moves.ts`, `finished-cards.ts`, `temper-steps.ts` | use both; keep PROGRESS of a finished card up to date | 5 | 45 | 77 |
| `watch/card-speaker.ts`, `watch/pr-comments.ts`, `core/pull-request/*`, `pull-request-replies.ts`, `core/ticket/needs-you.ts`, briefs | comments while busy, the question, the rest of TEMPER-148 | 6 | 130 | 221 |
| new `lib/watch/stop-steps.ts`, new `lib/vm/show-stop.ts` | write each step of a stop; show it | 7 | 85 | 145 |
| new `lib/vm/waiting-cards.ts`; `vm/control.ts`, `drain.ts`, `update.ts`, `status.ts`, `paths.ts`, `card-build.ts`, `closing.ts`, `restored-card.ts` | what waits for the user; the texts; the walk in the log | 7 | 105 | 179 |
| new `lib/watch/beside-landing.ts`; the files named in task 8 | the smaller faults | 8 | 170 | 289 |
| **Total** | | | **1,320** | **about 2,250** |

**Contracts between the parts**

```ts
// core/why-ended.ts
export type Unavailable =
  | { kind: 'limit'; resetsAt: number | null } // ms since 1970
  | { kind: 'outage' }
  | { kind: 'login' }
  | { kind: 'billing' };
export type EndCause = Unavailable | { kind: 'crash' } | { kind: 'setup' } | null; // null: it ended well, or temper stopped it
export function whyEnded(ended: { endedWell: boolean; stoppedByWatcher: boolean; apiError: string | null; limit: LimitReport | null }): EndCause;

// core/types.ts, in SessionResult
| { kind: 'unavailable'; why: Unavailable }

// core/decisions/history.ts
export type FailedHow = 'refused' | 'crashed' | 'stuck'; // on every FailedTry

// core/decisions/claude-trouble.ts
export type Trouble = { kind: 'wait'; until: number; waitedFor: 'limit' | 'outage' } | { kind: 'ask-user'; needs: NeedsYou };
export function troubleWith(why: Unavailable, at: { now: number; triesSoFar: number; branch: string }): Trouble;

// watch/types.ts, in Memo
claudeHold: { cardId: string; why: 'login' | 'billing' } | null;
// watch/types.ts, in StatusFile
waitsFor: { what: 'limit' | 'outage' | 'login' | 'billing' | 'claude-missing'; until: string | null; ticket: string | null } | null;

// core/decisions/quiet-role.ts
export type Looks = { withoutProgress: number; lastLookAt: number | null; lastLook: string | null };
export type Verdict = { result: 'working' | 'no progress' | 'stuck' | 'failed'; cause: string; evidence: readonly string[] };
export function isTimeToLook(quiet: { now: number; lastActivityAt: number; quietMs: number }, looks: Looks): boolean;
export function afterLook(looks: Looks, verdict: Verdict, now: number): { looks: Looks; stopBecause: string | null };

// core/ticket/investigations.ts
export type Investigation = { at: number; role: Role; task: TaskRef; quietMinutes: number; running: string | null; verdict: Verdict; temperDid: string };
export function investigationLines(ticket: string, all: readonly Investigation[]): string[];
```

**Why it is split this way**
- *Readable without comments, short files:* `card-build.ts` (384), `round.ts` (371), `next-step.ts` (367) and `walk-the-chain.ts` (363) are nearly full, so each new behaviour has a file named after it, and those four only call it.
- *Clear names:* "unavailable" is Claude, "failed try" is the role, "look" is the Investigator beside a role, "again" is after a start of temper.
- *Parts that change on their own:* only `why-ended.ts` knows Claude Code's words. The decisions know four kinds.
- *One failing part never stops the rest:* a look has its own worktree, session and errors. What fails in it ends as `failed` in the record.
- *Nothing invented:* one more try, the "Cut off:" note, PROGRESS, the walk, NEEDS YOU, the ticket writer and the marks on GitHub exist and are used.

**Old code that goes:** `restartedReply` and the mark `restarted`; the question of `temper stop` and its refusal without a terminal; `NO_EFFECT_YET`; `inPublic`'s "see the card" for a question.

## Rulings

The user can overrule any of these. Those of the build are added here.

1. **The Investigator looks from a throwaway worktree of its own,** at the branch's tip. It has to commit its report, and a commit in the role's worktree would mix with the role's work. The note names the role's worktree, which it may read.
2. **A stuck role goes on through the same extra try as a crash.** The running temper has the proven list of steps already, so it doesn't walk the branch again. The walk stays for when temper has lost its place.
3. **A crash that happens twice waits for Ready, a report refused twice for `Answer:` or Ready.** When the two tries failed differently, the last one decides.
4. **Going on after a limit is an event of its own, `claude-back`,** as PROGRESS would else say "you moved the card to Ready".
5. **A restart during a wait Blocks the card,** as decision 8 says for every end of temper.
6. **A missing `claude` is waited for up to 10 minutes,** then the watcher stops as today.
7. **A new computer starts a new INVESTIGATIONS comment,** as for all of temper's comments (ruling 23 of pull request 1). The old one stays.
8. **At most 100 comments go into one round.** The rest go into the next, so that no reply passes GitHub's size limit.
9. **Left as it is, from TEMPER-148:** an unclear comment that the user deletes can be asked about once more. It costs one question, and finding out would cost a read of GitHub at each poll.
10. **The user's word gives a role its tries back, not the stop.** Else crash, limit, crash, limit could go on without the user. For every stop that exists today the outcome is the same. (attack on task 2, S8)
11. **A crash is its own way of failing in PROGRESS and in the note,** so nothing calls it a refused report. A PROGRESS in the old form is not read after the update, and the Architect looks first. (attack on task 1, S4)
12. **Files are saved before a second try only after a crash or a stuck role.** After a refused report they stay as they are, as today. (attack on task 1, S6)
13. **The words for a login problem are "Claude did not accept the sign-in on this machine", with the error,** as logging in again does not help with every such error. (attack on task 2, S11)
14. **No answer from Claude's service at all counts as an outage,** so that a machine without a network doesn't Block one card after another. Not seen for real yet. (attack on task 2, S16)
15. **Looks count in the card's cost, but the cost limit never holds one back,** as nobody else would find a hung role. A test of 8 hours gets about 32 looks. (attack on task 3)
16. **The Investigator can read the role's worktree and not write in it.** The guard refuses it, and its git takes no lock there. (attack on task 3, S5)
17. **Output between two looks starts the count of looks without progress again,** also when the role spoke only during the look. (attack on task 3, S4)
18. **A heartbeat of Claude Code during a long command is not output of the role.** Seen in a real session: one comes every 30 seconds, and a role with a hung command would else never be quiet.
19. **A look that Kaneo refuses for good is left off the card,** and the log says so, with where the look's own log is. A look must never Block a card. When Kaneo is only out of reach, the look goes on the card later. (review of task 3)
20. **After a role spoke during a look, the next look hears nothing of that look's finding,** as it was about something that is over. (review of task 3)
21. **CI runs the tests in 43 jobs, not 24.** The number changes with each slow test file, and is measured before each push. Two new test files put four slow files in one job, which passed the 5-minute limit.
22. **INVESTIGATIONS says what temper did and what for,** not what comes after, as the new session or the move to Blocked can still fail. STATUS and NEEDS YOU say how it went on. (attack on task 4, S1)
23. **"temper did" has a sixth line,** `stopped it, as temper stopped work on this card`, for a role that is stopped together with its look. (attack on task 4, S9)
24. **Each investigation is shown in a code fence,** with exactly the lines of decision 15, as Markdown would else change them. (attack on task 4, S8)
25. **A look that names a line which temper can't find is `failed`,** and does not count against the role. (attack on task 4, S7)
26. **When Kaneo's board can't be read at all, a stuck role is stopped at the first poll after that.** When only writing fails, it is stopped at once. (attack on task 4, S4)
27. **A stuck role that left its branch Blocks the card at once,** as after a crash. (attack on task 4)
28. **Half-built cards from before this version can't go on,** as their story files have no investigations and the rules forbid compatibility. Update when no card is half built. The pull request says so. (attack on task 4)
29. **Tasks 5 and 6 are built in two parts each,** 5a (same machine), 5b (new computer), 6a (act at once) and 6b (the words), as they are about 475 and 295 lines and not 213 and 221. (attacks on tasks 5 and 6)
30. **A finished card that waited for its fix goes on by itself after a restart.** No role was at work, so decision 8 does not apply. Once the fix has started, it does. (attack on task 5)
31. **A finished card is held again only when it has work, a comment without a mark, or a reply that is owed,** and is Blocked only when something has to be done on it and temper can't go on with it. (attack on task 5)
32. **Packages are installed again before the first fix after a restart.** (attack on task 5)
33. **The mark `restarted` is not read any more.** Each open pull request with an old "temper has restarted" reply starts one round of the Tech lead for nothing: look for them before the release. The pull request says so. (attack on task 5, S9)
34. **A reply of temper that the user deleted can come once more after a restart.** (attack on task 5)
35. **"Don't merge yet." is in every reply that says a comment was read,** as a repo without drafts has nothing else. (attack on task 6)
36. **There is a third text, "as soon as it can",** for a pause, a login or billing problem, a missing program or another card that waits. (attack on task 6, S4)
37. **The draft is made once for each such reply.** A pull request that the user marks ready by hand stays ready until a newer comment, or until the team starts. (attack on task 6, S1)
38. **A comment while the card waits for a fix joins that round,** and the Tech lead goes first. (attack on task 6)
39. **A waiting card that the user moves away gets the reply that the team has stopped.** (attack on task 6, S5)
40. **A file of the project keeps its path in the repo in a reply.** Folders of the machine, `~/…`, its host name and private addresses are taken out, in every word of the team and not only in questions. (attack on task 6, S9)
41. **The new rules for the roles are in the rules block, not in the briefs,** as two briefs are full. (attack on task 6, S10)
42. **A finished card whose steps can't be proven any more, as after a rebase onto main, goes on from the reports on its branch,** and the Architect looks first. Half-built cards are still refused then. (review of task 5b)
43. **Task 7 is built in two parts,** 7a (the watcher writes the steps of a stop) and 7b (the commands show them, and what waits for the user), as it is about 615 lines and not 324. (attack on task 7)
44. **A look of the Investigator and an install that a stop ends get lines of their own.** (attack on task 7)
45. **The last line of `temper stop` says how the card was really left:** moved by the user, deleted, not started, or waiting for an answer in place of Ready. (attack on task 7, S4)
46. **`temper stop` ends with exit code 0 also when something could not be saved or told,** as temper is off. The lines say what is missing. (attack on task 7)
47. **A second `temper stop` waits for the end and does not show the steps again.** (attack on task 7)
48. **A Blocked card that temper has no word of says "see the card",** also each card that was Blocked before this version. "Your own work" is not used. (attack on task 7, S10)
49. **An Initiative that is Blocked because of its cards is not in the list of what waits for the user.** (attack on task 7)
50. **`rotate --now` and `install --now` still end a card without showing steps,** as no story asks for it. (attack on task 7)
51. **Task 8 is built in two parts,** 8a (points 1 to 5) and 8b (points 6 to 11), as it is about 450 lines and not 289. (attack on task 8)
52. **A half-written file of Claude Code is deleted without a word,** unless it is tracked, staged or named in another file. It is half of a write that never happened. (attack on task 8)
53. **A card moved to Ready during a pause still moves to In Progress,** with STATUS saying that temper is paused. Only the user's own pause is told, as `temper update` ends its pause itself. (attack on task 8, S12)
54. **On a new computer only the line of an old STATUS or PROGRESS that still claims work is replaced.** Its steps, times and costs stay, as they are nowhere else. (attack on task 8, S3 and S4)
55. **A new card that temper had claimed, and that was cut off before its first PROGRESS, is still Blocked,** by decision 8. (attack on task 8)
56. **What is left to clean up after a merge is kept in `to-clean.json`,** not as a phase in `prs.json`, where ten places would take it for an open pull request. A branch that has moved since is not deleted. (attack on task 8, S7)
57. **A screenshot over the upload limit is not attached,** where it goes on the card in parts today. The card names its size and where it is. (attack on task 8)
58. **A role that could not be started for want of file descriptors uses the step's one more try,** though temper may be the cause: waiting could last for ever. (attack on task 8)
59. **A role that could not be started is a fourth way of failing, `not-started`,** beside refused, crashed and stuck, as no session ran. (review of task 8b)
60. **`temper start` names each board that it could not read,** in place of holding the whole list back. (review of task 7b)
61. **While an old key can't be deleted, no new one is made,** so that at most one key too many is alive. If Kaneo refuses every deletion for the last two hours of a key, that role loses the board. (fix of task 8b)
62. **A look that meets a login or billing problem does not stop the quiet role.** STATUS names the problem and how to fix it, `temper status` names the problem and the card, and the next look comes as before. Decision 10 wins over the spec's "as for any role", as a quiet role can be in a long test. A role that really hangs stays until the login is fixed. (whole-branch review, I1)
63. **The nightly update gives up when the card at work waits for a usage limit,** and tries again the next night. It would else hold the command lock until the reset, up to a week, and `temper start`, `resume` and `limits` would refuse. That night's run is recorded as failed, with the reason. It does the same when a quiet role can't be looked at before the reset. An outage and a `temper update` that the user typed wait as before. (whole-branch review, M3)
64. **A rate limit without a usable reset time is told as "Claude takes no requests now",** not as the user's usage limit: temper can't say until when, and tries again after its own waiting time. (attack on task 2; review panel)

## Tasks

The design of each task was attacked before its code. `design-corrections.md`, beside this plan, has what changed, and it wins over the text below.

### Task 1: Why a role ended, and one more try after a crash

**Files:**
- Create: `lib/team/core/why-ended.ts`, `lib/team/failed-tries.ts`
- Modify: `lib/team/core/session-output.ts`, `lib/team/role-session.ts`, `lib/team/session-result.ts`, `lib/team/core/types.ts`, `lib/team/role-steps.ts` (`verdictOn` moves out), `lib/team/round.ts` (`secondTry` takes the way it failed), `lib/team/core/decisions/{history,stops,ways-on}.ts`, `lib/team/core/retry-note.ts`, `lib/team/core/ticket/{progress,read-progress,story-changes}.ts`
- Test: create `test/team-why-ended.test.ts`, `test/team-crashed-role.test.mjs`; modify `test/team-session-output.test.ts`, `test/team-stops.test.ts`, the tests of PROGRESS

**Interfaces:**
- Consumes: the facts in `research/claude-errors.md`.
- Produces: `whyEnded`, `EndCause`, `Unavailable`, the result `unavailable`, `FailedHow`, and `verdictOn(round, result, errorText, branch)` from `failed-tries.ts`. Until task 2, `unavailable` stops the card like `died` today, with the kind in words.

- [ ] **Step 1: Failing tests of the cause** (`team-why-ended.test.ts`), one for each row, fed as lines of output through `sessionOutputReader()`:

```ts
limit:   assistant error 'rate_limit' + rate_limit_event { status: 'rejected', resetsAt: 1798513200 } → { kind: 'limit', resetsAt: 1798513200000 }
limit:   assistant error 'rate_limit' and no event → { kind: 'limit', resetsAt: null }
billing: 'rate_limit' + event with errorCode 'credits_required' → { kind: 'billing' }
billing: 'billing_error', 'account_on_hold'
login:   'authentication_failed', 'oauth_org_not_allowed', 'cloud_credential_error'
outage:  'overloaded', 'server_error'
setup:   'model_not_found'
crash:   'unknown', 'invalid_request', no error field at all, killed by a signal without a final report
null:    'rate_limit' followed by a later assistant message and a good result   // Review Focus 1
null:    stoppedByWatcher, whatever the error
null:    rate_limit_event { status: 'allowed' } in a session that ended well
```

- [ ] **Step 2:** see each fail; write `whyEnded` and let the reader keep `apiError` (forgotten at the next message of the main session, like `finalReport`) and the newest `rejected` limit. See them pass.
- [ ] **Step 3: Failing tests of the extra try** (`team-crashed-role.test.mjs`, whole watcher, fake sessions):
  - "a role that crashes once goes on from its saved work": the second session of the same round starts; its note starts with `Crashed:`, has `attempt: 2 of 2` and the error; the unfinished files are committed; nothing went to Blocked.
  - "a role that crashes twice is Blocked with both reasons": NEEDS YOU has `try 1:` and `try 2:` with both errors, and names Ready as the way on; a move to Ready starts the role again.
  - "a refused report and then a crash make two tries": Blocked, no third session.
  - "being stopped by temper uses no try": `temper stop` in a second try, then Ready: the role gets the try it had.
  - "PROGRESS keeps how a try failed": written and read back the same for `refused`, `crashed` and `stuck`, with quotes and line breaks in the reason.
- [ ] **Step 4:** see each fail; add `how: FailedHow` to `FailedTry`; the note's first lines are `Handoff refused:`, `Crashed:` and `Stuck:`; `saveUnfinishedWork` runs before the second try. See them pass.
- [ ] **Step 5:** each changed test file once in full; commit `feat(TEMPER-126): tell why a role ended and try once more after a crash`.
- [ ] **Step 6 (controller):** push; open the draft pull request; CI green.

### Task 2: Wait for Claude, or ask the user

**Files:**
- Create: `lib/team/core/decisions/claude-trouble.ts`, `lib/team/waiting-for-claude.ts`
- Modify: `lib/team/build.ts` (phase `waiting-for-claude`), `build-phases.ts`, `role-phases.ts`, `card-build.ts` (its words, and that `temper stop` ends it), `core/decisions/history.ts` and `core/ticket/{progress,read-progress,story-changes}.ts` (`claude-back`), `core/decisions/questions.ts` (it reads as "Cut off:"), `lib/watch/{building,types,status,options}.ts`, `lib/watch.ts`, `lib/vm/status.ts`
- Test: create `test/team-claude-trouble.test.ts`, `test/watch-claude-trouble.test.mjs`; modify `test/watch-outages-and-stops.test.mjs`, the test of `temper status`

**Interfaces:**
- Consumes: `Unavailable`, the result `unavailable`.
- Produces: `troubleWith`, `m.claudeHold`, `StatusFile.waitsFor`, and `mayStartRole(m): boolean`, which task 3 asks before a look.

- [ ] **Step 1: Failing tests of the decision:** reset in 2 hours → `until` is the reset plus 1 minute. No reset → 1, 2, 4, 8, 15, 15 minutes by `triesSoFar`. A reset in the past, or more than 8 days ahead, counts as none (Review Focus 2). `login` → NEEDS YOU says that Claude is logged out and to run `claude` and then `/login` as the watcher's user. `billing` → NEEDS YOU quotes the error and says to check the account's billing. Both end with moving the card to Ready.
- [ ] **Step 2: Failing tests of the wait** (`watch-claude-trouble.test.mjs`, a clock that the test moves):
  - "at a usage limit the card waits and goes on by itself": In Progress; STATUS and `status.json` name the time; no other card starts; after the reset the same role starts with `Cut off:`; it has both tries left; PROGRESS has `temper: Claude answers again`.
  - "a finished pull request is followed while temper waits".
  - "an outage is tried again, each time later", and the waiting time starts anew after a role that ended well.
  - "`temper stop` during the wait Blocks the card like any stop", and "a user's move away ends the wait".
- [ ] **Step 3: Failing tests of the hold:**
  - "logged out: one card is Blocked and no other starts", with two more cards in Ready.
  - "Ready brings on that card, and then the others".
  - "the Blocked card is moved to Backlog, or deleted: the next Ready card is tried once", and when Claude is still logged out that one is Blocked and holds.
  - "a finished card that needs a fix waits for the hold too, and its STATUS says so".
  - "after a restart the first card tests it".
- [ ] **Step 4: Failing test:** "`claude` is gone for 5 minutes and comes back: the build goes on", "for 11 minutes: the watcher stops as today".
- [ ] **Step 5:** see each fail, then build. The hold ends as soon as its card is no longer in Blocked. The phase looks at the clock at each poll and never sleeps by itself. `temper status` prints `Waiting for your usage limit to reset at 14:05 (TEMPER-200).`, and for the hold `Claude is logged out: see TEMPER-200.`
- [ ] **Step 6:** changed test files once in full; commit `feat(TEMPER-126): wait out limits and outages, ask for login and billing`. Controller: push, CI.

### Task 3: The Investigator looks at a quiet role

**Files:**
- Create: `lib/team/core/decisions/quiet-role.ts`, `lib/team/quiet-look.ts`, `lib/team/look-worktree.ts`
- Modify: `lib/team/build.ts` (`look`), `role-phases.ts` (`lookAtRole` calls it), `card-build.ts` (a stop also ends the look), `core/note.ts` and `core/types.ts` (`worktree:` in the quiet note), `lib/watch/leftovers.ts` (throwaway worktrees of a killed temper), `lib/watch/options.ts`, `lib/vm/limits-command.ts`, `lib/team/briefs/investigator.md`, README
- Test: create `test/team-quiet-role.test.ts`, `test/watch-quiet-role.test.mjs`; modify `test/vm-limits-command.test.ts`, `test/watch-leftovers.test.mjs`
- Evals: create `evals/investigator-quiet-working`, `investigator-quiet-stuck`, `investigator-quiet-cannot-tell`, after the pattern of `investigator-root-cause`

**Interfaces:**
- Consumes: `startRole`, `readSessionResult`, `mayStartRole`.
- Produces: `isTimeToLook`, `afterLook`, `Verdict`, and `lookBeside(build, ctx, phase): Promise<LookEnded | null>` with `LookEnded = { verdict: Verdict; stopBecause: string | null; quietMinutes: number; running: string | null }`. In this task a stuck verdict is only noted in the log; task 4 acts on it.

- [ ] **Step 1 (before the attack on the design): two facts to check in the code,** and written into this task: whether the guard lets a session read the role's worktree and its log under `~/.claude/projects/`, and what a commit in a detached worktree of the clone does to the backup and to `mainInBranch`. When reading is refused, the guard gets that one permission for the Investigator, read-only.
- [ ] **Step 2: Failing tests of the decision:**

```ts
quiet 14 min → no look; 15 min → look; next look 15 min after the last one while still quiet
quietMs = max(15 min, the stall limit); off → 15 min
working + progress → withoutProgress 0, stopBecause null
working, no progress ×3 → 1, 2, 3, null; the 4th → stopBecause 'it made no progress in 4 looks in a row: <cause>'
stuck → stopBecause <cause>
failed → looks unchanged but for lastLookAt
```

- [ ] **Step 3: Failing tests with the whole watcher:**
  - "a quiet role gets a look, and is left alone while it works": one Investigator beside the Engineer; its note has the minutes, the command, the log, the role's worktree and the last look; the Engineer's session goes on and its report is accepted.
  - "the look changes nothing on the branch": tip and worktree of the Engineer are the same before and after; the throwaway worktree is gone.
  - "the role speaks, ends or its card is moved while it is looked at" (Review Focus 3): nothing is stopped, and the look is ended with it when the card goes.
  - "a look that is refused, crashes or never ends": the role goes on; a look over 15 minutes is stopped and counts as `failed`.
  - "a look that hits the usage limit": the look is `failed`, the role is left alone, and no new look starts before the reset.
  - "`temper stop` ends both sessions".
- [ ] **Step 4:** see each fail, then build. The look is polled in the tick, never awaited. Its cost, log and session go on the card like every role's.
- [ ] **Step 5:** `temper limits` says `stall <minutes>  How long a role is quiet before temper looks at it: at least 15. Off means 15.` A lower number is kept as 15 and says so. The line in the README too.
- [ ] **Step 6:** changed test files once in full; commit `feat(TEMPER-126): let the investigator look at a quiet role`. Controller: push, CI.

### Task 4: The Investigator's record, and what happens to a stuck role

**Files:**
- Create: `lib/team/core/ticket/investigations.ts`
- Modify: `lib/team/core/ticket/{story,comments,story-changes}.ts`, `lib/team/quiet-look.ts`, `role-phases.ts`, `failed-tries.ts`, README
- Test: create `test/team-investigations.test.ts`; modify `test/watch-quiet-role.test.mjs`

**Interfaces:**
- Consumes: `LookEnded`, `verdictOn`, `FailedHow` `'stuck'`.
- Produces: `Investigation`, `investigationLines`, `CardStory.investigations`.

- [ ] **Step 1: Failing test of the exact text,** the one agreed in decision 15:

```
card: TEMPER-200

investigation: 1
time: 2026-12-27 14:20 UTC
role: engineer, task 2
quiet for: 15 minutes
running: the import test, for 14 minutes
result: working
cause: the test is slow but moving, 210 of 800 done
evidence:
- tail -n 5 /tmp/import-test.log — the last line is test 210 of 800
temper did: left it alone
```

  under the title `🔎 **INVESTIGATIONS**`. `temper did` is one of: `left it alone`; `nothing, as the role went on by itself`; `nothing, as the role had ended`; `stopped it, and started a new session that goes on from its saved work`; `stopped it, and moved the card to Blocked, as this was its second try`. `running` without a command is `nothing that temper can see`.
- [ ] **Step 2: Failing tests of the record:** each value stays on its own line when it has line breaks; a long record goes on in part 2 and no older block changes; a secret in `cause` is redacted; a failed look has `result: failed` and the reason; a second watcher with the same state folder adds `investigation: 2` to the same comment; Kaneo fails at the write: the block is there after the next write, once.
- [ ] **Step 3: Failing tests of a stuck role:** stopped, files saved, second session with `Stuck:` and the cause in its note, the record says so; stuck again → Blocked, NEEDS YOU has both causes; stuck after a crash in the same step → Blocked. The block is written only once temper knows what it did, and a role that must stop is stopped although Kaneo is down.
- [ ] **Step 4:** see each fail, then build; changed test files once in full; commit `feat(TEMPER-126): record every investigation and go on after a stuck role`. Controller: push, CI.

### Task 5: Finished pull requests after a restart

**Files:**
- Create: `lib/team/finished-again.ts`, `lib/watch/pull-requests-again.ts`
- Modify: `lib/team/finished-cards.ts`, `temper-steps.ts`, `lib/watch/{pr-comments,pr-upkeep,user-moves,cycle}.ts`, `lib/team/core/pull-request/{replies,new-comments,reply-mark}.ts` (`restarted` goes)
- Test: create `test/watch-finished-after-restart.test.mjs`; modify `test/watch-pr-comments.test.mjs`, `test/team-pr-replies.test.ts`, `test/watch-finished-card.test.mjs`

**Interfaces:**
- Consumes: `placeOf`, `openWorktree`, `branchReports`, `walkTheChain`, `restoreCard`'s way of reading a card.
- Produces: `finishedAgain(o, ctx, card, rec): Promise<FinishedCard | { cannot: NeedsYou }>`; `pullRequestsAgain(o, ctx): Promise<void>`, once for each board after a start; `keepPlaceOfFinished(o, ctx, card, finished): Promise<void>`, which writes PROGRESS with `ready-to-merge`, a failed landing and new comments.

- [ ] **Step 1: Failing tests.** Each throws the whole watcher away and goes on with a new one, first with the state folder kept, then with it and the clone gone:
  - "main conflicts, or CI turns red, after a restart: the team fixes it".
  - "a new comment after a restart starts a round", "twenty old comments start none" (Review Focus 4), "an edited old comment starts none".
  - "a question that was open stays open, and the answer reaches the Tech lead".
  - "a reply that was owed is posted once", also when GitHub took it and the answer was lost.
  - "merged or closed while temper was off": Done, or Backlog.
  - "comments taken during a pause for an update are not lost": the card goes on as a finished card and is not Blocked (TEMPER-148).
  - "one finished card that can't be read back is Blocked with the reason, the others go on".
  - "a pull request of a branch that isn't temper's is left alone".
  - contract: for each way through a finished card, PROGRESS written and read back gives the same next step.
- [ ] **Step 2:** see each fail, then build. The records are made again only for cards in In Progress, In Review and Blocked whose PROGRESS by temper says `now: done` and whose branch has an open pull request. The worktree is opened only when something has to be done, so a start with many finished cards stays quick.
- [ ] **Step 3:** changed test files once in full; commit `feat(TEMPER-126): follow finished pull requests again after a restart`. Controller: push, CI.

### Task 6: Comments while temper is busy, and the rest of TEMPER-148

**Files:**
- Modify: `lib/watch/{card-speaker,pr-comments}.ts`, `lib/team/core/pull-request/{replies,new-comments,reply-mark}.ts`, `lib/team/pull-request-replies.ts`, `lib/team/core/ticket/needs-you.ts`, `lib/team/take-up.ts`, the briefs of the Tech lead, Tech writer, Engineer and QA
- Test: modify `test/watch-pr-comments.test.mjs`, `test/team-pr-replies.test.ts`, `test/team-pr-replies-build.test.mjs`
- Eval: create `evals/tech-lead-dropped-question`

**Interfaces:**
- Consumes: `keepPlaceOfFinished`.
- Produces: `seenReply(comments, building: string | null)` with the mark `seen`, which never counts as an answer in `newComments` or `promisedComments`; `questionInPublic(text, home): string`.

- [ ] **Step 1: Failing tests:**
  - "a comment while another card is built": in that same poll the pull request is a draft, and the reply quotes the comment and says `I have read this. I finish TEMPER-201 first, then the team starts on it. Don't merge yet.`
  - "nothing else is built": the draft and the reply `I have read this, and the team starts on it now.`
  - "a repo without drafts": the reply alone. "GitHub fails at the draft": the comment isn't lost, and the next poll does it again, with one reply.
  - "a second comment while it waits" gets its own reply, and both go into one round.
  - "the pull request shows the question": the text of the question, with `/home/...`, `/tmp/...`, the worktree and the clone as `<a folder on temper's machine>`, no secret, and still the way to answer.
  - "250 comments make three rounds, and every reply is accepted".
  - "a change that can't start says `the change`, not `the fix`"; "a stop with no way on is not followed by a word about a restart"; backticks don't show in a reply.
- [ ] **Step 2: The briefs,** each one sentence in plain words: Tech lead: "never mind" drops the question and the change, and the answer stands under the newest comment. Tech writer, and the role that decides after a failed fix: a comment on the pull request wins over the card. Engineer: the reason for a change in a doc goes in the summary, in words that a reader without the team's terms understands. QA: a comment (`P2`) is never one of the card's criteria.
- [ ] **Step 3:** see each test fail, then build; changed test files once in full; commit `feat(TEMPER-126): act at once on a comment while another card is built`. Controller: push, CI.

### Task 7: What the commands show

**Files:**
- Create: `lib/watch/stop-steps.ts`, `lib/vm/show-stop.ts`, `lib/vm/waiting-cards.ts`
- Modify: `lib/paths.ts` (`stop-steps.jsonl`, also in `STATE_FILES`), `lib/team/card-build.ts` and `closing.ts` (say each step), `lib/watch/building.ts`, `lib/vm/{control,drain,update,status,service}.ts`, `lib/team/restored-card.ts` (the walk goes to the log), README
- Test: create `test/watch-stop-steps.test.mjs`, `test/vm-show-stop.test.ts`; modify `test/vm-control.test.ts`, the tests of update and status

**Interfaces:**
- Consumes: `StatusFile`, `StatusFile.waitsFor`.
- Produces: `stopSteps(o): { begin(): void; say(text: string): void; end(): void }`; `showStop(vm, stop: () => Promise<void>): Promise<void>`; `waitingCards(vm): Promise<string[]>`; `StatusFile.blocked` as `{ ticket: string; needs: 'answer' | 'ready' | 'your own work' }[]`.

- [ ] **Step 1: Failing tests of `temper stop`.** The text, as agreed in decisions 3 and 8:

```
TEMPER-200 is being built: the Engineer is on task 2.
Stopping the Engineer... stopped.
Saving its unfinished work... saved on the branch and on GitHub.
Writing PROGRESS on the card... written.
temper is off. It stays off until you type: temper start
TEMPER-200 is in Blocked. To go on: type temper start, then move the card to Ready.
```

  - No question, with and without a terminal.
  - GitHub down: `saved on this machine only, because GitHub can't be reached.` Nothing to save: `there was none.`
  - Kaneo down: `not written, because Kaneo can't be reached.` and `TEMPER-200 still shows In Progress. Type temper start, and temper moves it to Blocked once it reaches Kaneo.`
  - Killed by systemd halfway: the steps that were confirmed, then `temper ended before it could confirm the rest. temper start puts it right.`
  - Steps of an older stop are never shown. Typed twice (Review Focus 5): the second says `temper is stopping already.` or `Already off.`
  - While landing: the sentence about the pull request, as today. No card: only `temper is off. ...`
  - `temper update --now` shows the same steps.
- [ ] **Step 2: Failing tests of the others:** `temper start` ends with `Waiting for you: TEMPER-200 (move it to Ready), TEMPER-198 (answer its question).`, or `No card waits for you.`; it waits at most 30 seconds for the boards, else it says that `temper status` shows them soon. `temper resume` while off: `temper is off. Type: temper start`, and the pause is ended. `temper logs` has one line for each step that the walk checked, and where the card goes on.
- [ ] **Step 3:** see each fail, then build. The watcher adds a line to the file only after the step; the command prints new lines while systemd stops the service.
- [ ] **Step 4:** changed test files once in full; commit `feat(TEMPER-126): show each step of temper stop and what waits for you`. Controller: push, CI.

### Task 8: The smaller faults

**Files:**
- Create: `lib/watch/beside-landing.ts`
- Modify, by point: 1 `lib/team/round.ts`, `card-worktree.ts`; 2 `lib/watch/user-moves.ts`, `core/ticket/story-changes.ts`; 3 `lib/team/restored-card.ts`, `ticket-writer.ts`; 4 `lib/watch/user-moves.ts`; 5 `lib/watch/cut-off-cards.ts`; 6 `lib/watch/pr-upkeep.ts`; 7 `lib/upkeep.ts`, `lib/prs.ts`; 8 `lib/watch/landing.ts`; 9 `lib/team/local-files.ts`; 10 `lib/keys.ts`; 11 `lib/session.ts`
- Test: the existing test file of each; create `test/watch-beside-landing.test.mjs`

**Interfaces:** consumes `StatusFile`, `tickBuild`. Produces nothing that another task uses.

- [ ] **Step 1: One failing test for each point, then the fix:**
  1. A half-written `*.tmp.<pid>.<hex>` file that Claude Code left in a worktree is not in the commit of the unfinished files, and is deleted. A tracked file or one that the role names is never taken for it. (149, 52)
  2. A card moved to Ready while paused: STATUS says `temper is paused. It goes on with this card after: temper resume`. (149, 55)
  3. On a new computer the old STATUS and PROGRESS say `This part is from another computer. The newest is below.` in place of a role at work, in every comment by temper's own account of an older build. (149, 53)
  4. A Blocked card with no NEEDS YOU, whose branch is gone, gets one that says so, once. (149, 48)
  5. A card that temper moved to In Progress itself and never started is held again after a restart, and is not Blocked. A card that was cut off still is. (rulings 24 and 27 of pull request 1)
  6. An archived card, or one that Kaneo refuses for good, is noted once, and the others are looked after at every poll.
  7. GitHub fails during the clean-up after a merge: the card goes to Done, the record stays as `to-clean`, and the next poll cleans up.
  8. The gates of a finished card run for 20 minutes while a role works: the role's end and its quiet look are dealt with meanwhile. One tick at a time, and never one for the card that lands.
  9. A screenshot over `uploadLimitBytes` is not read: the card says that it was too large, and where it is.
  10. A failed swap of a session's key: the old key is deleted at the next try, and not only at the next start.
  11. No file descriptors left: `startSession` fails with its own error, the role gets its one more try, and the watcher goes on.
- [ ] **Step 2:** also a test that Kaneo's lost answer to `ready-to-land` followed by a restart doesn't Block a finished card. When task 5 already settles it, the test is all there is.
- [ ] **Step 3:** changed test files once in full; two commits, `fix(TEMPER-126): say on the card what is true after a stop` (1 to 5) and `fix(TEMPER-126): keep one failure from holding up the rest` (6 to 11). Controller: push, CI.

## Live test

On snrdev-temper-01, repo temper-rig-ts, board RIGTS, by a helper of its own, from `live-test.md`, which session 3 writes from this section. Binding, from the user:

- **Claude's login on the box is never touched: no `/login`, no `/logout`, no `claude auth`, and nothing under `~/.claude` that holds it is read, moved or changed.**
- A usage limit, a login problem and a billing problem are all imitated, in the same way. So is a role that hangs. A stand-in for `claude`, a script in `~/temper-126-live/`, starts the real one with the same arguments, unless a switch file names what to imitate. Then it prints the output that Claude Code gives for that, and exits. The service file points to the stand-in during the test and back to the real `claude` after it.
- No sudo. Never merge or close a pull request. `kill -9` only a process that was checked by its pid and command line. The state folder and the clone are moved, never deleted. Behave like a real user on the card.
- The report says for each step whether it was real or imitated.

| Step | What happens | What must be seen |
|---|---|---|
| 1 | `temper stop` during the Engineer, `temper start`, Ready | the lines of task 7, each one true; the card in `temper start`'s list; it goes on |
| 2 | a role is killed once; in another step twice | one more try; then Blocked with both reasons |
| 3 | the switch says limit, with a reset in 5 minutes | the card and `temper status` name the time; no other card starts; it goes on by itself |
| 4 | the switch says login, with a second card in Ready; then the switch off, Ready | one card Blocked, the second untouched; both are built afterwards |
| 5 | the switch says billing | the same, with its own words |
| 6 | a role runs a slow command for 35 minutes that makes progress | two investigations with `working`, and the role left alone |
| 7 | the switch says hang | `stuck`, or `no progress` four times; stopped; a new session; INVESTIGATIONS tells all of it |
| 8 | temper restarts with a finished pull request; then a comment; then a conflict with main | a round for each, and no word about a restart |
| 9 | the same with the state folder and the clone moved away | the same |
| 10 | a comment on a finished pull request while another card is built, with an unclear wish | draft and reply within one poll; the question on the pull request, without a path |

Written down for each: times, cost, links, every session, and a search of all comments for secrets and paths of the box. At the end the build of main and the real `claude` are back in the service, checked file by file.

## Stories

| Stories | Task |
|---|---|
| 1 to 12 | 7 (11: 2 and 7) |
| 13 to 21 | 5 |
| 22 to 25 | 1 (25: 2) |
| 26 to 39 | 2 |
| 40 to 42, 47 to 50 | 3 |
| 43 to 46, 51 to 57 | 4 (46, 57: 3) |
| 58 to 64 | 6 |
| 65 to 73 | 8 |
