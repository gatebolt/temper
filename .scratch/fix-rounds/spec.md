# Spec: fix rounds and refused reports (TEMPER-124, slice 4.5 of TEMPER-98)

The decisions are the three "Grill decision" comments of 2026-12-24 on TEMPER-124, the older comments there, and TEMPER-98. Where this spec and a card differ, the card wins.

## Problem Statement

Today temper builds a Story only when nothing goes wrong. One finding from the Reviewer, one failed check or one badly written report sends the whole card to Blocked, and the user has to finish it by hand. Live tests showed that both happen often, with good roles and good code.

A finished pull request has the same problem. When GitHub's tests fail or main moves on and conflicts, the card comes back to the user.

And temper keeps its list of finished steps only in memory, so after a restart it no longer knows where a card was.

## Solution

When something goes wrong, temper always takes the same three steps:

1. The Engineer fixes it, or the Tech writer when only the docs are wrong.
2. If it is still wrong, someone senior decides how to fix it, and there is one more fix.
3. If it is still wrong, the card goes to Blocked and asks the user.

A role that writes a bad report gets one more try, and is told exactly what was wrong with the first.

The card gets a PROGRESS comment that says exactly where temper is. After a restart, temper reads it and can still fix a finished pull request.

temper never guesses. Whatever these rules do not cover goes to Blocked, with exactly what happened.

## User Stories

Fixing what a role found
1. As the user, I want a blocking review to send the task back to the Engineer, so that a finding is fixed and not left to me.
2. As the Engineer, I want the findings with their ids in my note, so that I know exactly what to fix.
3. As the Reviewer, I want my own earlier findings in my note, so that I check each one again before I look for new ones.
4. As the Reviewer, I want all of the task's commits in every round, so that a finding in a file the fix did not touch is not refused.
5. As the user, I want finding ids kept from round to round, so that "the same finding" has one meaning.
6. As the user, I want a code problem that the Tech writer finds fixed by the Engineer, reviewed, and then given back to the Tech writer.
7. As the user, I want a product that fails QA fixed by the Engineer, reviewed, and tested again on every criterion.
8. As the user, I want docs that fail QA fixed by the Tech writer and tested again, without an Engineer.
9. As the user, I want both fixed, the product first, when both fail.
10. As the user, I want a blocking Check fixed by the Engineer, then reviewed, tested by QA and checked again, so that every change is seen by all three.
11. As the user, I want minor findings to go to the pull request and never start a round.
12. As the user, I want each fix round on a stronger model, up to Opus, so that a second try is better than the first.
13. As the user, I want the Reviewer one model above the Engineer in every round, Opus at most.
14. As the user, I want a fix for the whole card to start one model above the strongest in the plan.
15. As the user, I want the cost limit checked before every fix round, as before any role.

When a fix does not help
16. As the user, I want the same finding still open after one fix to go to the Tech lead, so that the Engineer does not repeat itself.
17. As the user, I want a third blocking review in a row to go to the Tech lead, also when each finding was new.
18. As the user, I want a second QA failure in a row to go to the Tech lead.
19. As the user, I want a second blocking Check in a row to go to the role that the last Check named, the Architect or the Tech lead.
20. As the user, I want a second failure in a row to land to go to the Tech lead, whether it was a gate, CI or a conflict.
21. As the Tech lead or the Architect, I want a note that says why I must decide, with the open findings, so that I can decide without asking.
22. As the Engineer, I want the decision on top of my note and the open findings beneath it.
23. As the user, I want a decision to be allowed to change the plan or the design, but never a task that is finished.
24. As the user, I want the card in Blocked when the fix after a decision fails too, with each thing that was tried.
25. As the user, I want a count to start again at 0 once its step passes.

Fixes without a failing test
26. As the Engineer, I want to say for each finding either which test failed first or why no test can, so that an honest rename is not refused.
27. As the Reviewer, I want to see each such reason, so that I can block a fix that did change behaviour.
28. As the user, I want a report refused when it leaves out a finding.
29. As the user, I want a first build to need a failing test always, also on its second try.
30. As the Engineer, I want a test that already failed before my fix to count, although I did not change its file first.
31. As the Engineer, I want to give one reason for the whole round when there are no findings: a conflict, CI or a failed landing.
32. As the user, I want the tests to pass after the last edit in every round, checked in the session's log.

A refused report
33. As a role, I want to be told the exact reason why my report was refused, so that I can put it right.
34. As a role on its second try, I want my first job's note beneath that reason, so that I still answer what I was asked.
35. As the user, I want two tries in all for each role in each round, and then Blocked with both reasons.
36. As the user, I want a role that ends with no report treated the same way.
37. As a role on its second try, I want proof from my first try to count, so that I do not redo work that was right.
38. As the user, I want the second try to keep the first try's start commit, so that a stray commit can't hide behind it.
39. As the user, I want a role that may not write code refused until it has undone the code it committed.
40. As the user, I want a question or a stuck report checked for stray commits too.
41. As the user, I want a second try not to count as a fix round.
42. As the user, I want both tries on the ticket, with their notes, reports, logs and costs.

A finished pull request that breaks
43. As the user, I want red CI on a finished pull request fixed by the team.
44. As the user, I want a conflict with main fixed by the team.
45. As the user, I want gates that fail at landing fixed by the team.
46. As the user, I want my own commits on the branch fetched before a fix and never overwritten.
47. As the user, I want the pull request to be a draft and the card In Progress while a fix runs, so that I can't merge half a fix.
48. As the user of a repo without drafts, I want STATUS to say not to merge yet.
49. As the user, I want the fix reviewed, tested and checked before the pull request is ready again.
50. As the Engineer, I want to say "nothing to fix" when CI failed by chance, so that landing alone runs again.
51. As the user, I want a pull request to fix taken before a new card, one at a time.
52. As the user, I want a pull request that I merge or close during a fix to stop that fix, as today.

Knowing where temper is
53. As the user, I want a PROGRESS comment with each finished step, who works now, why, on which try, and what is next.
54. As the user, I want it written after every step and before the next one starts, so that it is never behind.
55. As the user, I want the card to wait while Kaneo is down, as it does for the other comments.
56. As the user, I want temper to read PROGRESS after a restart and still fix a finished pull request.
57. As the user, I want temper to trust only a PROGRESS that its own account wrote.
58. As the user, I want the card in Blocked with the reason when PROGRESS is missing, can't be read, or names commits that are gone.
59. As the user, I want a card that was in the middle of a build at a restart to go to Blocked, as today, until TEMPER-126.

No guessing
60. As the user, I want anything these rules do not cover to go to Blocked with exactly what happened.
61. As the user, I want a crash, a broken tool or a question to be neither a try nor a round.
62. As the user, I want the Check's findings to have ids of their own, so that they are never taken for my criteria.
63. As the user, I want `.scratch/` out of the branch before every Check, so that temper's notes never fail my repo's gates.
64. As a role, I want files that only came in from main not counted as mine.

## Implementation Decisions

- **The decisions stay pure.** What comes next is worked out from the plan and the accepted rounds in the order they ended, with no files, git, Kaneo or processes. Rounds are compared by their place in that list, never by round number.
- **One table of loops.** Each judge has its fixer, the roles that run again after the fix, how many failures in a row lead to a decision, and who decides. The table is the one on TEMPER-124, "Grill decision 3". One piece of code reads it for every judge.
- **A decision** uses a new first line for a note, `Decision needed:`, and the `answer:` key that the Architect and the Tech lead already have. A changed plan or design is read by the same readers as the first one, with one more rule: finished tasks are unchanged.
- **Two notes in one file.** The job note and the reasons for starting again are separate. The keys, `to:` and `about:` of a report come from the job note alone. The reasons stand above it. This slice has two: a refused report, and a decision. TEMPER-125 adds answers. The unused `wip-saved` note is left for TEMPER-126.
- **A second try** has a new session id, the same round, the first try's start commit, and the first try's session id as an earlier session whose log counts as proof.
- **A fix without a failing test** gets a key of its own in the Engineer's report, given only on a fix round: one line per finding id with its reason, or one reason for the whole round when the note has no findings. With no failing test listed, every finding needs a line. Code checks that the ids are ones from the note, and the Reviewer judges the reasons.
- **An existing red test** counts on a fix round when it ran and failed before the first change to code. The tests a whole-card fix may name are those of every task.
- **"Nothing to fix"** is accepted only under a `CI failed:` note and only with no changed files.
- **Finding ids:** the Reviewer keeps `R` and the Tech writer `W`. The Check's `C` becomes `K`.
- **Own changes:** files that a merge of main brought in, unchanged by the role, do not count. A file the role changed while it solved a conflict does.
- **Which failed landings start a fix:** failed gates, a conflict with main, and red CI. Anything a person must put right, such as a push GitHub refuses, a clone that can't be trusted or somebody else's commits that temper can't join, goes to Blocked as today.
- **PROGRESS** is a fourth comment, written by the code that writes the other three and edited in place. It holds roles, tasks, rounds, results, finding ids and commits, and no text from the roles. The full plan, design and reports are read from the commits it names. A reader turns it back into the same data the decisions use, and a test proves that writing and reading give the same data.
- **A fix on a finished pull request** goes through the same card build as any other. It starts from PROGRESS, takes the newest branch from GitHub, makes the pull request a draft and moves the card to In Progress. It is claimed before any card in Ready.
- **After the clear-out of `.scratch/`** a fix round's notes and reports are committed again, and cleared again before the next Check and at landing.
- **The briefs** of the Engineer, Reviewer, Check, Tech lead and Architect change only where their job changes. A rule that code enforces is not repeated there.
- **From the live tests of 4.4:** the Tech lead's brief says how to write a task that only adds tests, and a refusal for a run joined to another command names that run.
- **No backward compatibility.** An old PROGRESS format is unreadable, and so Blocked.

## Testing Decisions

A good test drives a real seam and checks what comes out, not how. Each new test is seen failing before the code exists. The seams are the ones agreed on TEMPER-98 ("Test seams") and used by 4.4; none is new.

1. **The decisions,** as plain data in and the next step out. Every cell of the table on TEMPER-124 is a test, and so is every way to reach Blocked. Prior art: the tests of the next step and of the stops.
2. **The report rules,** as text in and a report or a refusal out: each new key, note and id. Prior art: the tests of notes, findings, role reports and proof.
3. **The whole watcher,** with the fake Claude, fake Kaneo, fake GitHub and a real git repo, for a few paths only:
   - a blocking review, a fix, and a pull request;
   - a refused report, a second try, and a pull request; and refused twice, then Blocked;
   - the same finding twice, a decision, a fix that fails, then Blocked;
   - a blocking Check through Engineer, Reviewer, QA and Check;
   - red CI after a restart, fixed from PROGRESS;
   - a conflict with main where the user has pushed a commit too.
4. **Contract tests at the joins:**
   - the findings a judge writes are the ones the fixer's and the judge's next notes list, and the ids the next report must answer;
   - every note temper can write is one the role's start message explains, and its example report is accepted;
   - PROGRESS written and read back gives the same next step;
   - the changed-files gate passes at the second Check, on a branch with two rounds of reports.
5. **Fakes that misbehave:** a role that skips a finding, invents an id, gives a reason on a first build, commits code it may not write, refuses twice in different ways, or writes nothing; a PROGRESS that is deleted, cut, doubled, or written by somebody else; a branch that was rebased; a GitHub that refuses a draft.

**Evals** for the changed briefs run in CI only, at about $13 a push, so pushes are few: a fix that is only a rename, a decision by the Tech lead, and a second try after a refusal.

**Live test, before the pull request,** on snrdev-temper-01 with temper-rig-ts:
- a card with a real design flaw, like the two booleans of RIGTS-37, goes through a fix round and lands;
- a role made to write a bad report is tried once more with the reason.

Nothing changes on incus1, `--yes` is never used and no prompt is answered for the user. The result and the cost go on TEMPER-124.

## Out of Scope

- Answers to questions, `Answer:` comments, the user's moves, and the user's change requests on a pull request (TEMPER-125).
- Going on after a crash or a restart in the middle of a build, usage limits, quiet roles, and a lost VM (TEMPER-126).
- Splitting cards and tasks (TEMPER-127).
- Bugs, Chores and Spikes (TEMPER-129), Epics and Initiatives (TEMPER-110).
- Counting the Tech writer again after a fix that QA or the Check asked for: QA follows the docs and catches a wrong one.

## Further Notes

- **Known gap until TEMPER-125:** an Engineer that thinks a finding is wrong, or needs a file outside the design, asks a question, and a question sends the card to Blocked.
- **Size:** plans have come out 2 to 2.5 times smaller than the real code. The start line shows the planned lines and that number times 2.5.
- **Sessions:** 3 to 4 small tasks each, a handover on TEMPER-124 after each, and a last session for the gates, the whole-branch review on the most capable model, the live test and the pull request.
- **Reviews:** at most two fix rounds each, and what is left goes on the card. A helper whose log shows a compaction has its work checked again by a fresh reviewer.
- **Code standard, any breach blocks:** readable without comments, names that say what they do, existing conventions, nothing invented, no eslint-disable, no shims, no shortcuts.
- **Archived code** (`archive/TEMPER-107-team-decisions`) is a starting point and is not trusted.
- **Do not release** until slice 4.8 is merged.
- **At the end:** write what 4.6 needs on TEMPER-125.
