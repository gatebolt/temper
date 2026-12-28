# Full memory and cards that are too big (TEMPER-127)

The decisions behind this spec are in `decisions.md` beside it, and on TEMPER-127.

## Problem Statement

A role's session can fill its memory. Claude Code then replaces what the role read with a summary, and details are lost. temper records this but does nothing about it: the role goes on with gaps, and the user is not told. Claude Code's own limit is about 400,000 tokens, so it happens late, after a lot of work.

A card can also be too big as a whole. When the Tech lead sizes a card over 5 points, temper stops and asks the user to split it. The user wants to be involved only when they are needed.

## Solution

temper sets the memory limit itself: 200,000 tokens, which the user can change. It warns on the card at 60%. When an Engineer's memory fills up on a task, temper saves the work and the Tech lead splits the task. When another role's memory fills up, a fresh session of that role takes over from the saved work. Each time is written on the card in a part of its own.

A card over 5 points becomes a parent with sub-tickets. temper builds them one after another on one branch and opens one pull request. The user watches only the parent.

## User Stories

### The limit

1. As the user, I want temper to set how full a role's memory may get, so that tasks stay small and details are not lost late.
2. As the user, I want to change the limit with `temper limits context <tokens>`, so that I can correct it once real cards give numbers.
3. As the user, I want `temper limits` and its help to show the limit, its default and its lowest value, so that I don't have to try values.
4. As the user, I want a limit under 100,000 refused with the reason, so that I don't set one that Claude Code ignores.
5. As the user, I want `temper limits context off` to go back to 200,000, so that I can undo a change.
6. As the user, I want a new limit to count from the next card without a restart, as the other limits do.
7. As the user, I want a line in STATUS when a role reaches 60% of the limit, once per session, so that I see a task that is nearly too big.

### An Engineer whose memory fills up on a task

8. As the user, I want temper to stop that Engineer, so that no code is written with details missing.
9. As the user, I want its unfinished files saved in a commit, so that nothing is lost.
10. As the Tech lead, I want a note that says which task was too big, how big it got and which commit has the work, so that I can split it well.
11. As the Tech lead, I want to put the new tasks straight after the split one, so that later tasks still build on finished work.
12. As the user, I want finished tasks kept as they are, so that nothing is built twice.
13. As the user, I want this to count neither as a failure nor as a try, so that a healthy card is not Blocked.
14. As the user, I want a task that was split and fills up again without a new commit of the Engineer to come to me, so that splitting can't go on for ever.
15. As the user, I want a report that was finished before temper could stop the role to count as usual, so that good work is not thrown away.

### Any other role whose memory fills up

16. As the user, I want a fresh session of the same role to take over, so that the job is done with a clear memory and without me.
17. As the fresh role, I want to be told what is saved and to read only what I need, so that I don't fill up too.
18. As the user, I want the fresh session to carry on past the limit until it is done when it fills up too, with this said in FULL MEMORY, so that the card goes on without me.
18a. As the user, I want that role to come to me only when it makes no progress, the same as for a split task, so that it can't go on for ever.
19. As the user, I want an Engineer on a whole-card fix treated the same way, as there is no task to split.

### On the card

20. As the user, I want a FULL MEMORY part with one numbered block each time, always with the same lines, so that it is easy to read and analyse.
21. As the user, I want each block to say when, who, how big, what was saved, what temper did and how it ended.
22. As the user, I want one STATUS line at the moment it happens, the note in NOTES and the ended session in REPORTS, as for every other step.
23. As the user, I want each task's estimated size on the card, such as "Task 2: ~48k, 24%", so that I can compare it with what was used. It never stops work.

### A card that is too big

24. As the user, I want temper to split a card over 5 points without asking me.
25. As the user, I want every criterion in exactly one sub-ticket or finished already, so that nothing is dropped or added.
26. As the user, I want a split that breaks a rule refused with the reason and tried once more, as any other report.
27. As the Tech lead, I want the rules of a split in my start message, so that I get it right the first time.
28. As the user, I want the original card to be the parent, with its text unchanged, so that what I wrote stays.
29. As the user, I want the sub-tickets built one after another without waiting for me.
30. As the user, I want one branch and one pull request, so that I merge once.
31. As the user, I want each sub-ticket to move through the board and end in Done when its tasks are finished, so that I can follow along.
32. As the user, I want every question on the parent, so that I watch one ticket.
33. As the user, I want each sub-ticket to hold the notes, reports, full memory and cost of its own part, for looking things up.
34. As the user, I want the parent to say why it was split, which part went where, which part is being built and the total cost.
35. As the user, I want QA and the Check to run once, on everything together.
36. As the user, I want work that was built before the split to stay on the branch.
37. As the user, I want a sub-ticket that turns out to be over 5 points to come to me, as a card is split only once.
38. As the user, I want to be asked when the card can't be split by the rules.
38a. As the user, I want to take a sub-ticket out by moving it to Done or Backlog, so that the parent is built without it and temper never moves it back.
38b. As the user, I want any other move of a sub-ticket to work like a move of a normal card, so that there is one rule to know.
38c. As the user, I want the parent and the pull request to say what was left out, and no half-done code of it in the pull request.
39. As the user, I want a card that waits for the parent to wait until the whole parent is merged.

### After temper ends

40. As the user, I want a card in any of these states to go on after a crash, a stop or a restart, with no second set of sub-tickets and no block written twice.

## Implementation Decisions

**The limit**
- A new setting, `contextTokens`, in `watch.json`, beside the stall time and the cost limit: a whole number of 100,000 or more, or nothing for 200,000. The same command, checks and messages as the other limits.
- temper passes it to each role's session as `CLAUDE_CODE_AUTO_COMPACT_WINDOW`. Claude Code compacts somewhat later than this value, so sizes on the card can be above the limit.
- The warning is 60% of the limit, not of the model's window.
- Only the role's main session counts. A helper agent's memory does not, as today.

**What temper does when a memory is full**
- A compaction is one more reason why a session ended, beside limit, outage, crash and stuck. It uses the existing stop, the existing commit of unfinished files and the existing notes.
- A pure decision chooses: split the task, start afresh, let it carry on past the limit, or ask the user. It has no knowledge of Kaneo, git or Claude.
- The Tech lead gets the existing decision note, with size, commit and task. Its plan rules change: new tasks may follow the split one, and tasks that have not started may be renumbered.
- "No new commit" means none by the Engineer. temper's own commit of unfinished files does not count.
- A fresh role that fills up too is not stopped: it carries on, and FULL MEMORY gets a block that says so. Each time its memory fills up after that, temper looks for progress: a new commit of the role, or a new change to its files, since the time before. With none, temper stops it and the card goes to the user.
- An Investigator that looks at a quiet role is not stopped: such a look is short and has its own limit.

**The card**
- FULL MEMORY is a new part, built like INVESTIGATIONS: numbered blocks with the lines `full`, `time`, `role`, `size`, `saved`, `temper did`, `result`. The part appears with the first block. `result` says "not known yet" until it is.
- PROGRESS gets an event for a full memory and one for a split, so that the walk along commits and reports covers both. Its format stays strict, so a card that is half built with an older temper can't go on.
- The estimate is worked out by code from the sizes of the files in the plan plus a fixed amount measured from real sessions, as a percentage of the limit.

**Split cards**
- The Tech lead's `split:` list keeps its format. The five checks: at least two pieces, none over 5 points, no criterion in two pieces, none left out unless finished, none that is not on the card.
- The parent owns everything that exists once: branch, worktree, scratch folder, design, pull request, QA, Check, landing.
- Sub-tickets are Stories under the parent, made in Ready in build order. They list their criteria with the parent's ids. The watcher never claims one by itself.
- There is one plan. The Tech lead plans one sub-ticket at a time and adds its tasks after the finished ones, so task numbers are never used twice and the existing rule for finished tasks holds. The plan must cover the criteria of every sub-ticket planned so far.
- After the last sub-ticket, the card goes on as any card: Tech writer, QA, Check, landing. A fix after that belongs to the parent, and the sub-tickets stay in Done.
- Making the sub-tickets is one step per write, and a repeat finds what is already there.
- **The user's move of a sub-ticket wins.** To Done or Backlog: temper stops work on it, never moves it back, and builds the parent without it. Any other move is treated like the user's move of a normal card today. Decision 8 says what follows from this.
- temper remembers its own moves, so that it never takes one for the user's. When the user ends the parent (Backlog or Done), the unfinished sub-tickets follow, and those that temper moved this way come back with the parent.
- A sub-ticket that the user deletes does not stop the build: its details go on the parent.
- Epics and Initiatives are still refused, as are Stories that a person put under a parent.

**To prove first:** that a parent with sub-tickets can be built without TEMPER-110. The plan's design is attacked on this point before any code. If it fails, the user is told before the build starts.

## Testing Decisions

A good test looks at what the user or the next part sees: the card, the board, the branch, the note a role gets. It does not look at how the code gets there. Each test is seen failing first.

**The main seam, an existing one:** the whole watcher with the fake Kaneo, the fake `claude`, the fake `gh` and real git. The fake `claude` already prints compactions; it learns to do so in the middle of a job and to report just as it is stopped. Prior art: the watcher tests for quiet roles, crashed roles, questions and going on after a restart.

Three existing seams under it, where many cases are cheap:
- the pure decisions: the next step, the walk, the checks of a split and the plan rules;
- the text of the card: the parts and PROGRESS, written and read back;
- the `temper limits` command.

**Joins with a contract test:** the Tech lead's split to the sub-tickets made; the note about a full memory to the start message; PROGRESS written to PROGRESS read; the limit setting to the session's environment.

**Faults to try at each step:** Kaneo or GitHub fails or loses a reply; the user moves the card at that moment; temper restarts; a card fails for ever.

**Evals, on the Mac:** the Tech lead splits a task after a full memory; it splits a card by the five rules; it plans the second sub-ticket after the first; a fresh Reviewer goes on from saved work. The existing eval for a card that is too big is brought up to date.

**Live test, on the test box:** two practice tickets, one with a task that is too big at a limit of 100,000, and one card that is too big. No cost cap. Claude's login and subscription are not checked, changed or set up. The user is asked nothing: a step that needs them is skipped with the reason, and the report at the end names it.

## Out of Scope

- Epics, Initiatives and project branches (TEMPER-110).
- Bugs, Chores, Improvements and Spikes (TEMPER-129).
- An estimate that stops work, the report of estimates against real use, and an estimate that corrects itself (slice 10).
- Merging by temper. Only the user merges.
- QA being told only "level 1" (TEMPER-150), and a refused look that is lost (TEMPER-151).

## Further Notes

- **One pull request** (user's decision). The plan doubles its line estimate and draws its sessions from that.
- The rules on TEMPER-127 for tasks, tests, CI and sessions apply, with the correction of 2026-12-28: a task is done only when CI is green on its last commit.
- TEMPER-152 (#74) is merged, and main is merged into this branch. The live test sets the stall time on the test box to 1 or 2 minutes and puts it back afterwards (user, 2026-12-28).
- For the release: update the box when no card is half built.
- 200,000 is a starting value, not a proven one.
