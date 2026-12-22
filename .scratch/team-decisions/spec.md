# TEMPER-107: the team's decision logic (TEMPER-98, slice 4)

Decisions and their wording: `decisions.md` beside this file, and TEMPER-107's comments. The wider design is TEMPER-98.

## Problem Statement

temper is becoming a team of nine focused roles, each a short session that writes one handoff. Slice 3 gave the roles their formats. Nothing yet decides what happens next: which role runs after a handoff, what it is told, when a failure is tried again, when an expert is asked, and when the user is. The first build of this logic had bugs at exactly these points: a fix round that never received its findings, a stuck session retried for ever, a card that could not leave Blocked. Some of slice 3's formats also leave the logic guessing, such as a question that does not say who it is for.

## Solution

One pure function takes the card's situation, the counters and one event, and returns the actions to take and the new counters. It covers every situation: anything without a rule sends the card to Blocked with the reason. It never guesses, because every handoff and note says who it is from, who it is to and what it is about, and set lines accept only words from a fixed list. The user is involved only when needed. The watcher does not use the logic yet, so today's behaviour is unchanged.

## User Stories

### Who runs, and in what order
1. As the user, I want a Story, Improvement or Chore built by Architect, Tech lead, Engineer and Reviewer per task, Tech writer, QA and Check in that order, so that each job is done by its expert.
2. As the user, I want a Bug to start with the Investigator's root cause, so that the fix treats the cause.
3. As the user, I want a Bug to go to the Architect only when the root cause says the structure changes, so that small fixes stay small.
4. As the user, I want a Spike researched and then put to me as options with a recommendation, so that I make the choice.
5. As the user, I want my answer on a Spike to be recorded and the card moved to Done, so that the cards waiting on it can go on.
6. As the user, I want a Chore labelled `docs-only` to run only the Tech writer and the Check, so that a text fix costs little.
7. As the user, I want a Chore without that label to get the whole team, so that a forgotten label never skips a check.
8. As the user, I want to take a wrong `docs-only` label off, answer, and have the full team start at the Architect.
9. As the user, I want tasks built in plan order, each reviewed before the next starts.
10. As the user, I want the base branch merged in before QA, so that QA tests what will merge.
11. As the user, I want a card ready to land only when its Check is clean.

### Models
12. As the user, I want each task built by the model its plan names, with the reason shown.
13. As the user, I want each fix round to step up one model, with Opus staying Opus.
14. As the user, I want the Reviewer to be Sonnet at least and never the Engineer's model, except that Opus reviews Opus in a fresh session.
15. As the user, I want the other roles on their agreed models: Architect and Tech lead on Opus, the rest on Sonnet.
16. As the user, I want a card-level fix round to start at Sonnet and step up from there, since no plan task names its model.

### Fix rounds
17. As an Engineer, I want a fix round's note to carry every finding with its id, so that I know what to fix.
18. As a Reviewer, I want the task's whole commit range every round, so that a finding still open in an untouched file is not refused.
19. As a Reviewer, I want my earlier findings in the note on a later round, so that I check each one again.
20. As the user, I want minor findings to go to the pull request and never start a round.
21. As the user, I want the same finding open after 2 rounds, or any finding after 3, sent for a decision, so that a loop cannot run on.
22. As the user, I want a blocking review to count as a round even if its findings are new each time.
23. As a Tech writer, I want my code findings to go to the Engineer, then the Reviewer, then back to me.
24. As the user, I want a QA failure in the product to go to the Engineer and one in the docs to the Tech writer, and both in that order when both fail.
25. As the user, I want a blocking Check to go to the Engineer, the Reviewer, QA and the Check again; on a docs-only Chore, to the Tech writer and the Check again.
26. As the user, I want a second QA failure to go to the Tech lead, and a second Check failure to the person the Check names, then to me.

### Questions and answers
27. As a role, I want to name one person to ask, so that code never guesses.
28. As the user, I want a question to someone that role may not ask refused, with the allowed names listed.
29. As an asking role, I want the answer to come back with my question attached, because a fresh session remembers nothing.
30. As an expert, I want to ask one more expert, with the answers passed back down in order.
31. As the user, I want at most 2 hops before a question reaches me.
32. As the user, I want no role to be asked the same chain's question twice.
33. As the user, I want more than 3 questions on a task or a card to come to me, and my answer to reset the counts. Both limits are settings.
34. As the user, I want my answer to go to the role that asked.
35. As the user, I want a decision from an expert to reach the Engineer with the open findings underneath.

### When something goes wrong
36. As the user, I want a stuck role looked into by the Investigator, which fixes nothing.
37. As the user, I want a broken tool brought to me and never fixed by AI.
38. As the user, I want a broken tool that affects every card to pause the watcher, with a note on the card saying why.
39. As the user, I want a product fault to go to an Engineer round carrying the cause and evidence, then to the Tech lead, then to me.
40. As the user, I want a needed decision to go to the Architect or Tech lead the Investigator names, then to me.
41. As the user, I want trouble that returns after an investigation to come to me, not start another.
42. As the user, I want a crashed session, or one that wrote a refused or missing handoff, tried once more and then brought to me.
43. As a retried role, I want the reason and my original job, so that nothing is lost between tries.
44. As the user, I want a session the watcher stopped itself, or a usage limit cut off, to carry on without using up a try.
45. As the user, I want a usage limit or an API outage to pause the watcher, said once, and never count as a failure.
46. As the user, I want a session that wrote a good handoff before dying to count as finished.

### Quiet sessions
47. As the user, I want a role quiet for 15 minutes looked at by the Investigator, which is told the running command, the log and what the last look saw.
48. As the user, I want a session that makes progress left alone however long it takes.
49. As the user, I want 3 looks in a row with no progress to be the limit, so that the next one counts as stuck.
50. As the user, I want a stuck session stopped and tried once more, then brought to me with both causes.
51. As the user, I want a look never to reset the tries, so that a session that always hangs cannot loop.
52. As the user, I want a look that arrives after the session has ended ignored.

### Size
53. As the user, I want a card over 5 points split by the team and carried on without me.
54. As the user, I want code to check that every criterion is finished or in exactly one piece, that none is added and that each piece is 5 points or less.
55. As the user, I want finished tasks kept and a half-done task handed to the first piece, with the last reviewed commit, so that all of it is reviewed.
56. As the user, I want a card split once only: a piece that is itself over 5 comes to me.
57. As the user, I want an impossible split to come to me with the reason.

### Me and the board
58. As the user, I want only my own `Answer:` comment, made after the block, to count: never the bot's, and never on a watchdog card.
59. As the user, I want a Blocked card moved to Ready with no answer to try the stuck role once more.
60. As the user, I want Backlog to park a card, stopping its session and saving its work, and Ready to carry on.
61. As the user, I want Done to close a card with nothing more built.
62. As the user, I want no Blocked state that an answer or a move cannot leave.
63. As the user, I want a card that depends on a Blocked card to wait, however it became Ready.
64. As the user, I want my change requests on the pull request to start one round each, marked handled only when that round starts.
65. As the user, I want a failed land, a red CI run or a merge conflict to start an Engineer round with its details, take ready-to-land off, and have the result checked again.
66. As the user, I want a missing QA file to block a card that needs QA, unless a named card is to create it.
67. As the user, I want the cost limit checked before every session starts.
68. As the user, I want every Blocked note to say who it is from, what it is about, my options and a recommendation.
69. As the user, I want each question, answer and look on the card with who said it to whom.
70. As the user, I want the card's role label, task count and points kept true, with the role label also set for the Investigator and cleared on Blocked and Done.
71. As the user, I want each role's comment to give its model, the reason, its cost and the running total.

### Safety
72. As the user, I want a situation with no rule to block with the reason, never wait in silence or throw.
73. As the user, I want a note's first line to come from the fixed list only.
74. As the maintainer, I want slice 5 to be able to build a session from a start action alone.

## Implementation Decisions

- **One entry point:** `decide(facts, counters, event, settings)` returns `{ actions, counters }`. It is total, and it never changes its inputs. All of it lives in the pure core, which the lint rule keeps free of I/O.
- **Areas:** the next step for a card, escalation and its limits, models, the user's moves, what the card shows, how a session's end is classified, and `decide`, which joins them. The plan's Code design settles the files, and the user agrees it before the build.
- **Handoffs and notes start with `from`, `to`, `about`.** A role writes them in its handoff and the parser checks them against the file name and the invocation. The shapes are generated from the same tables as the other keys, so the start messages and the parser cannot drift. All nine roles' examples change.
- **A question** names its person in `to`. Who may ask whom is one table: Researcher: user. Architect: researcher, user. Tech lead: architect, researcher, user. Engineer: architect, tech-lead, researcher, user. Reviewer and Check: architect, tech-lead, researcher. Tech writer and QA: architect, researcher, user. Investigator: architect, researcher. The Reviewer, Check and Investigator reach the user only through the hop and count limits.
- **An answer:** an Architect or Tech lead whose note is a question or a decision needs `answer:`. The Researcher's `recommendation:` is its answer.
- **`ask: architect|tech-lead`** is required on a blocking Check and on the Investigator's path C.
- **The Investigator has a third job,** the look: `look`, `progress` (required when working), `cause`, `evidence`.
- **The Tech lead over 5 points** gives `split:` pieces in place of a plan.
- **Notes:** `Changes requested`, `Fault found`, `Handoff refused`, `Quiet session`, `Decision needed` and `Retry` join the list; `WIP saved` goes. A note for a second try holds the reason and the original note, and the original note still sets which findings must be answered. `Review blocking` accepts the whole card.
- **Waiting roles** are a stack in the counters: asking pushes, an answer pops.
- **One count of tries per step** covers a crash, a stop for being stuck, and a refused or missing handoff. A completed step or the user's answer clears it.
- **Counters are plain data,** so slice 6 can store them as JSON.
- **The Reviewer's range** runs from the commit the task started at to the current head. The counters record the start. `reviewRange` becomes required on a Reviewer's invocation and absent from the others.
- **The end of a session** is classified from its exit and its error lines only, never from what the model wrote.
- **`researcher.md`** says the asking role keeps working; it does not, so that line changes.
- **Not wired in:** nothing in the watcher calls this code.

## Testing Decisions

- **One main seam, agreed on TEMPER-98 (1a):** a situation and an event into `decide`, the decision out. No processes, files, clock or network. Tests assert the actions and counters, never which inner function ran.
- **Formats** are tested at the seams they already have: `readHandoff`, `readPlan`, `noteText`, `startMessage`.
- **Every card type** has a test that walks it from claim to its end through `decide`, feeding each role's real example handoff through `readHandoff`, so the join is tested and not faked.
- **Bad input:** unknown events, a handoff from a session nobody started, a missing plan, a stale round, an empty finding list, a second end for one session. Each blocks with a reason or is ignored by rule. A sweep runs every event against every card type and state, and asserts that `decide` never throws and never returns nothing.
- **No way to be stuck for good:** a test takes every Blocked decision and shows that an answer and a move to Ready each lead somewhere new.
- **The first build's bugs in this code** each get a named test: 1, 3, 4, 5, 10, 18, 19, 20, 23, and the Investigator's missing role label. Bugs 2 and 24 were slice 3's; the walk covers their join. Bug 11 is covered as far as the pause being in the counters.
- **Contract tests:** every note `decide` can emit has a first line on the list, and `startMessage` accepts every start action it can return.
- **Prior art:** the existing `team-*` tests of slice 3's core.
- **Live test before the PR:** this branch's build on snrdev-temper-01, where today's watcher builds a small card on temper-rig-ts into a PR. Result and cost go on TEMPER-107.

## Out of Scope

- Wiring into the watcher, reading or writing files, starting sessions, posting to the board (slices 5 and 6).
- Checking proof against the session log, `TMPDIR`, measuring context (slice 5); stopping on compaction (slice 6).
- Epics, Initiatives, QA levels 2 and 3, Bug cards after landing, creating the split cards (slices 6 and 7). Old bugs 15, 16, 21, 22.
- The watchdog and raising the quiet flag (slice 8). Old bugs 6 to 9, 12 to 14, 17, 25, 26, 28 are in code this slice does not have.
- `/temper:project` asking about `docs-only` (slice 9).
- Keeping `.scratch` out of changed-file gates (slice 6).

## Further Notes

- The user's standard applies and any breach is blocking: readable without comments, clear names, conventions followed and nothing invented, no eslint-disable, no shims, no shortcuts. Something that cannot be done properly is a stop, not a workaround.
- One PR, well past 400 lines of code, by the user's choice.
- Slice 5 is being built at the same time. Whichever merges second merges `origin/main`, reruns the gates and reads the other's note on its card. Only one session uses the live-test VM at a time: ask the user before starting.
- At the end: what slices 5 and 6 need goes on TEMPER-108 and TEMPER-109, and the `docs-only` question on TEMPER-112.
