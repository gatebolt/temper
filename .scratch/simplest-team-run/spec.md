# Spec: the team builds a Story, and the old way goes (TEMPER-123, slice 4.4 of TEMPER-98)

The decisions are on TEMPER-123 and its comments, and on TEMPER-98. Where this spec and a card differ, the card wins.

## Problem Statement

Today one long AI session builds a whole card. When it goes wrong, nobody can see where, and most of temper's recent failures happened inside it.

The parts of a team exist: what each role is told and writes back (4.1), starting a role (4.2), and checking its report against what really happened (4.3). Nothing joins them, so no card is built by the team yet.

Two more things trouble the user. A card's work is only on the VM until the very end, so losing the VM loses the work. And the ticket does not say exactly what is going on, so the user has to guess.

## Solution

The user puts a Story in Ready. temper makes a branch and a worktree, installs the repo's packages, and runs the team: Architect, Tech lead, then an Engineer and a Reviewer for each task, Tech writer, QA and Check. Then temper runs the gates and the pull request is ready to merge.

While that happens, every commit goes to GitHub, on a draft pull request that nobody can merge. The ticket has three comments, kept up to date, that say exactly what is happening, what each role was told and what it wrote back.

When temper meets something it cannot do yet, it stops, says why, and asks the user.

The old single-session way is deleted.

## User Stories

Taking a card
1. As the user, I want a Story in Ready to be built without me, so that I only merge the result.
2. As the user, I want a card that is not a single Story moved to Blocked with the reason, so that nothing is half done.
3. As the user, I want a Story whose acceptance criteria are not numbered on the card moved to Blocked, so that nobody guesses what "C2" means.
4. As the user, I want `/temper:project` to write the numbers, so that I do not have to.
5. As the user, I want a repo with no QA file or no install line found out before any role starts, so that no AI money is spent.
6. As the user, I want those two read from the main branch on GitHub, so that a card cannot change them for itself.

The worktree and its packages
7. As a role, I want a clean worktree on the card's own branch, from the newest base, so that my changes are only mine.
8. As the Engineer, I want the packages installed before I start, so that I can run the type checker and the tests.
9. As the user, I want the repo to name its own install command, or `none`, so that temper never guesses the package manager.
10. As the user, I want the install to get none of temper's keys or tokens in its environment.
11. As the user, I want a failed or endless install to stop the card with its error.
12. As the user, I want an install that changes tracked files to stop the card, so that no role is blamed for them.
13. As a new user, I want `/temper:setup` to write the install line.

Running the team
14. As the user, I want the roles to run in the agreed order, one at a time.
15. As the Architect, I want my design read by code when I finish, so that a design nobody can read stops here.
16. As the Tech lead, I want my plan read against the design and the criteria, so that a gap is found before code is written.
17. As the Engineer, I want one task at a time, on the model the plan names.
18. As the Reviewer, I want all of my task's commits and the Engineer's report, so that I do not search for them.
19. As the user, I want the Reviewer on a stronger model than the Engineer, or on Opus when the Engineer was.
20. As QA, I want the newest base merged in before I test, so that I test what will land.
21. As the user, I want a merge that conflicts to stop the card and name the files.
22. As the Check, I want the gates to see only real changes, so that a formatting gate does not fail on the team's own notes.
23. As the user, I want every report checked against the session's log, and the next role started only when it is accepted.
24. As the user, I want the watcher to keep polling while a role works, so that it stays aware of the board.
25. As the user, I want one card built at a time.
26. As the user, I want the containers a role started removed when it ends.
27. As the user, I want a session's key replaced before it runs out.
28. As a role, I want time enough for a long gate, so that Claude Code does not cut it off.
29. As the user, I want the cost limit checked before each role, over the whole card's cost.
30. As the user, I want the stall limit, when I set one, to stop a silent role and block the card.

Backup and the pull request
31. As the user, I want every commit on GitHub soon after it is made, so that the VM can be lost.
32. As the user, I want a draft pull request from the first commit, so that I can follow the work and nobody can merge it.
33. As the user, I want it marked ready only after the Check and the gates pass.
34. As the user of a repo without drafts, I want the commits pushed all the same and the pull request opened at the end.
35. As the user, I want a failed push tried again at the next poll, without stopping the role.
36. As the user, I want temper never to force a push, and to stop the card when GitHub refuses one.
37. As the user, I want CI on a draft left alone until the pull request is ready.
38. As the user, I want everything in `.scratch/`, notes included, in the branch's commits and none of it in the final pull request.
39. As the user, I want the pull request to say briefly what changed, with the minor findings.

The ticket
40. As the user, I want one STATUS comment that says who works now, what is next, what each finished step came to and what it cost.
41. As the user, I want one NOTES comment with every message temper gave a role, in full.
42. As the user, I want one REPORTS comment with every report, in full, and a link to that session's log.
43. As the user, I want nothing ever removed from NOTES or REPORTS.
44. As the user, I want a second part started when a comment is full, so that nothing is cut.
45. As the user, I want a new NEEDS YOU comment each time the card waits for me, with what happened and what I can do.
46. As the user, I want the session's log, its start message and a Researcher's saved pages attached, so that the ticket alone is enough.
47. As the user, I want how each session ended on the ticket: exit, error, times, tokens, cost, peak context, compactions and versions.
48. As the user, I want secrets removed from all of it.
49. As the user, I want nothing deleted from the VM before the ticket has it.
50. As the user, I want the card to wait while Kaneo cannot be reached, so that the ticket always matches what happened.
51. As the user, I want something Kaneo refuses for good to block the card and say where it is kept.
52. As the user, I want a label on the card for the role at work, so that I can see it from the board.

When it can't go on
53. As the user, I want each of these to stop the card with its reason and keep the branch: a blocking finding, a failed QA, a refused report, no report, a question, a stuck role, a crash, a broken tool, a plan over five points, and failed gates or CI.
54. As the user, I want a card that was being built when the watcher stopped to go to Blocked when it starts again, so that it is not built twice.
55. As the user, I want a Story that already has a branch stopped with the reason, so that old work is not overwritten.

The old way
56. As a maintainer, I want the single-session path, its skill, its tests and the four suppressed functions gone, so that there is one way to build a card.
57. As a maintainer, I want the lint suppressions file empty.

## Implementation Decisions

- **The decisions are pure.** What comes next is worked out from the card's facts and its accepted reports, with no files, git, Kaneo or processes. Everything the slice cannot handle has an explicit answer: stop, with a reason. There is no default that carries on.
- **The watcher never waits on a role** (R1). It holds the running role and looks at it on each poll. One card is built at a time.
- **Slices 4.2 and 4.3 are used as they are,** apart from one change: a note is committed before its role starts and is no longer deleted when the session ends. The round's start commit comes after the note's commit.
- **temper checks the worktree is clean before each role,** apart from `.scratch/` and ignored files. If not, the card stops.
- **The install line** is `- Install: <command>` or `none`, read from the base branch on GitHub. It runs in its own process group with a time limit, in the environment the gates get at landing. It runs as the watcher's user, so it could read files on disk; only the sandbox (TEMPER-1) changes that.
- **Order after the last task:** Tech writer; temper merges the base; QA; temper removes `.scratch/` from git and leaves it on disk; Check; temper removes the Check's report; the landing that exists today, with its gates.
- **Earlier commits are never rewritten.**
- **Pushing** uses the watcher's own mirror, as landing does today, never the clone's settings and never by force.
- **A draft** is asked for first. Only GitHub's answer that the repo cannot have drafts leads to opening at the end; any other failure is tried again.
- **An open draft is not followed like a finished pull request:** red CI and conflicts on it start nothing.
- **The three comments** are edited in place. temper remembers their ids for the card. The text is built from data, by code that knows nothing of Kaneo.
- **Order of saving:** the ticket first, then deleting the VM's copies, then the next role. When Kaneo cannot be reached the same step is tried again at the next poll, and doing it twice adds nothing twice.
- **Models:** Architect and Tech lead Opus; Tech writer, QA and Check Sonnet; the Engineer from the plan; the Reviewer one step above the Engineer, Opus at most. STATUS gives the reason.
- **Epics and Initiatives** lose their sessions with the old way, until TEMPER-110. The parts of the board rules that need no session stay.
- **No backward compatibility,** no toggle and no label to choose the team.

## Testing Decisions

A good test drives a real seam and checks what comes out, not how. Each new test is seen failing before the code exists. The seams are the ones agreed on TEMPER-98 ("Test seams"); none is new.

1. **The decisions,** as plain data in and the next step out: the whole path of a Story with one task and with several, and every reason to stop.
2. **The whole watcher,** with a fake `claude`, a fake Kaneo and a real git repo, for a few paths only: Ready to a pull request; a stop with NEEDS YOU; Kaneo down and back; a repo without drafts; a restart partway. Prior art: the watcher tests and their fakes, which are extended. Tests of the deleted path go with it.
3. **Contract tests at the joins:**
   - every role's order is one that `startRole` accepts, and each example report leads to the right next step;
   - a design read from the Architect is what the Tech lead's plan is checked against, and the plan's test files are what the Engineer's report is checked against;
   - the changed-files gate passes on a branch where every role committed its report;
   - the final branch has no `.scratch/`, and its history has all of it.
4. **Fakes that misbehave:** a role that writes nothing, writes a bad report, commits elsewhere, leaves files behind or dies; an install that fails, hangs or changes a tracked file; a Kaneo that is down, refuses, or takes a comment and then drops the connection; a GitHub that refuses a push or a draft.

**Live test, before the pull request,** on snrdev-temper-01: a Story on temper-rig-ts becomes a pull request, every role's history is on the ticket, the old path is gone and the suppressions file is empty. Commits are seen arriving on GitHub while it runs. Nothing changes on incus1, `--yes` is never used and no prompt is answered for the user. The result and the cost go on TEMPER-123.

A draft probably cannot be tried there: the repo is private on a personal account. If so, the pull request says it was not tested live.

## Out of Scope

- Fix rounds and refused reports tried again (4.5, TEMPER-124).
- Questions, answers and the user's moves (4.6, TEMPER-125).
- Crashes, restarts, usage limits, and looks at quiet roles (4.7, TEMPER-126). Here they stop the card.
- Full memory, and splitting cards or tasks (4.8, TEMPER-127).
- Bugs, Chores and Spikes (4.8b, TEMPER-129); Epics and Initiatives (TEMPER-110).
- `/temper:work`, and the sandbox (TEMPER-1).

## Further Notes

- **Size:** over 400 lines. The plan gives the real count and the cleanest split, and the user chooses one pull request or several. Slice 4.3 came out at 1,190 lines against 720 planned, so the estimate must allow for that.
- **Do not release** until 4.8 is merged.
- **Code standard, any breach blocks:** readable without comments, names that say what they do, existing conventions, nothing invented, no eslint-disable, no shims, no shortcuts.
- **Archived code** (`archive/TEMPER-107-team-decisions`) is a starting point and is not trusted: every line is checked against the card, and only what this slice needs is kept.
- **If the building session's memory is shortened,** the finished tasks are checked against the card again before going on, and the pull request says so.
- **At the end:** write what 4.5 needs on TEMPER-124. One point is known: after a blocking Check, the earlier reports are on disk and in history, but no longer in the latest commit.

**Chosen by Claude in this spec, not yet confirmed by the user:** stories 12, 30, 37 and 55; that a card in progress at a restart goes to Blocked; and that the role label from TEMPER-98 is built here.
