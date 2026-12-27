# Spec: temper goes on where it was (TEMPER-126, part 1 of 2)

Decided with the user on 2026-12-27. The decisions are in `decisions.md` and in "Grill decision 1" to "8" on TEMPER-126, where a later one wins over an earlier one. Lines marked (ruling) were decided by Claude under TEMPER-98's default rules, and the user can overrule them.

## Problem Statement

temper keeps its place in a card only in memory. When it is stopped, crashes or restarts while it builds a card, the card goes to Blocked and temper can't go on with it. The user has to finish the card by hand or start again, although the design, the plan and the finished tasks are all on the branch. Cards that wait for an `Answer:` lose their place too, and a finished pull request that breaks after a restart is left to the user.

The user also can't see exactly where a card is, or what a command such as `temper stop` is doing.

## Solution

There is one way to go on, however temper ended:

1. The card goes to Blocked. It says what is done, what is not finished and how to go on.
2. The user moves it to Ready.
3. temper reads PROGRESS on the card, and walks the same chain that it follows while it runs. For each step it checks that the report and the commit are there.
4. When something is unclear, the Architect looks before any work starts.
5. A new session starts at the first step that is not proven done.

A new comment on the card, PROGRESS, says exactly what has happened, what is happening now and what comes next. It is explicit, short and accurate, and temper never guesses. Blocked is the end only when there is nothing to go on from.

## User Stories

PROGRESS

1. As the user, I want a PROGRESS comment on each card being built, so that I know exactly what has happened and where the card is.
2. As the user, I want PROGRESS to be written after every step and before the next one starts, so that it is never behind by more than one step.
3. As the user, I want PROGRESS in short fixed lines, so that I can read it at a glance.
4. As the user, I want PROGRESS to hold only facts that temper has checked, so that I don't have to guess.
5. As the user, I want fix rounds, questions, answers, merges of main and failed landings in PROGRESS, so that the whole way of the card is there.
6. As the user, I want no secret in PROGRESS, so that the card is safe to show to others.
7. As the user, I want a comment with the same title by somebody else to be ignored, so that nobody can change temper's place by accident.

Stopping

8. As the user, I want `temper stop` to stop without asking "Stop now?", so that it does what I typed.
9. As the user, I want `temper stop` to say which role is on which task, so that I know what is cut off.
10. As the user, I want each line of `temper stop` to appear only once that step has really happened, so that I can trust it.
11. As the user, I want unfinished work to be committed and sent to GitHub when I stop temper, so that nothing is lost.
12. As the user, I want `temper stop` to say so when the work could be saved only on this machine, so that I know the risk.
13. As the user, I want `temper stop` to say so when Kaneo can't be reached, so that I know why the card still shows In Progress.
14. As the user, I want `temper stop` to end with the exact steps to go on, so that I don't have to remember them.
15. As the user, I want `temper resume` on a temper that is switched off to tell me to type `temper start`, so that I'm not stuck.
16. As the user, I want `temper update --now` to leave the card in the same way as `temper stop`, so that it is consistent.
17. As the user, I want `temper pause` to go on finishing the current card, so that nothing is cut off.

Crashes and restarts

18. As the user, I want temper to start again by itself after a crash or a reboot, so that my other cards and pull requests are looked after.
19. As the user, I want a role that is left over from a crash to be stopped before anything else happens, so that two never work on the same card.
20. As the user, I want the unfinished files of that role to be committed, so that its work is kept.
21. As the user, I want the card that was being built to go to Blocked with one NEEDS YOU comment, so that I know that it waits for me.
22. As the user, I want that comment to name what is done, what is not finished and where the unfinished work is, so that I can decide.
23. As the user, I want the same after a second crash in a row, so that nothing loops without me.
24. As the user, I want the log of a role that was cut off by a crash on the card, so that the card keeps the whole history.
25. As the user, I want what a killed temper left on the machine, such as keys, notes and temporary folders, to be cleaned up at the next start.
26. As the user, I want `temper start` to name the cards that wait for me, so that I know what to do next.

Going on

27. As the user, I want to move the card to Ready and nothing more, so that going on is simple.
28. As the user, I want temper to walk the same chain as while it runs, so that it can't come to another answer.
29. As the user, I want the card to show the result of each step that was checked, so that I can see why temper goes on there.
30. As the user, I want steps that are proven done never to be done again, so that no time or money is wasted.
31. As the user, I want a role that was cut off to be told so and to go on from its saved work, so that it doesn't start from nothing.
32. As the user, I want being cut off not to count as a failed try, so that a restart never uses up a role's second try.
33. As the user, I want a step that can't be proven to be done again, so that the result is right.
34. As the user, I want the Architect to look first when something is unclear, so that nobody builds on a wrong idea of the card.
35. As the user, I want no Architect when everything is proven, so that a restart costs nothing extra.
36. As the user, I want what the Architect found on the card and in the next role's note, so that we all know the same.
37. As the user, I want a report that was committed just before the crash to count, although PROGRESS doesn't have it, so that no review is skipped or done twice.
38. As the user, I want commits that I pushed meanwhile to be kept, tested and checked.
39. As the user, I want the worktree to be made again from GitHub when it is gone, with the packages installed again.
40. As the user, I want a new computer to work in the same way, so that a broken machine costs me at most the work that wasn't on GitHub.
41. As the user, I want a card whose branch is gone everywhere to stay in Blocked and say so.
42. As the user, I want a card with a branch that the team never worked on to stay in Blocked, as today, so that temper never takes over somebody else's work.
43. As the user, I want PROGRESS that is missing, cut short or in an older format to lead to the walk through the reports on the branch, not straight to Blocked.

Cards that wait, and finished pull requests

44. As the user, I want a card that waits for my `Answer:` to keep its place over a restart, so that my answer still reaches the role that asked.
45. As the user, I want an `Answer:` that I wrote while temper was off to count.
46. As the user, I want a card that I put on hold in Backlog to go on from Ready after a restart too.
47. As the user, I want temper to follow finished pull requests again after a restart, also on a new computer.
48. As the user, I want the team to fix a finished pull request that breaks after a restart, as it does without one.
49. As the user, I want my comments on a finished pull request to reach the team after a restart, instead of a reply that says temper has restarted.
50. As the user, I want a reply that temper owed me on a pull request to be posted after a restart, and only once.

A role that crashes while temper runs

51. As the user, I want a role that crashes to get one more try from its saved work, so that a single crash doesn't need me.
52. As the user, I want a role that crashes twice to send the card to Blocked with both reasons, and to go on from Ready like every other stop.

Trouble at the same moment

53. As the user, I want temper to wait when Kaneo can't take PROGRESS, so that the card never says less than what has happened.
54. As the user, I want my own move of the card to win over temper's, so that I stay in charge.
55. As the user, I want one card that can't be read back to leave all other cards alone.

## Implementation Decisions

**One list decides everything.** The plan and the card's ordered list of events already decide the next step. PROGRESS is that list written down. Going on reads it back and asks the same next-step decision. There is no second set of rules.

**What PROGRESS holds.** A comment by temper with the title PROGRESS and fixed lines: the card, the branch, the steps done, now, because and next. A step names the role, the task, the round, how it came out, its commits and its session. It holds ids and commits, and no text from the roles. The user's answers are named by their comment on the card, and comments on a pull request by their id there. A long PROGRESS goes on in a second part. (ruling: names of answers, as the format of 2026-12-24 is older than questions and answers)

**When it is written.** After every step, before the next one starts. While Kaneo can't take it, the card waits.

**Which one counts.** Only comments by temper's own account. With two, the one updated last.

**The walk.** For each step in PROGRESS: is its report in the branch's history, does it read as an accepted report, are its commits there? The walk stops at the first step that isn't proven. Steps after it are dropped from the list. A report that is committed and not yet in PROGRESS is checked like a report that has just come in.

**Without a usable PROGRESS,** the list is made from the reports in the branch's history, in the order of their commits. What the reports can't show makes the status unclear. (ruling)

**Unclear means:** a commit that no report explains, saved work of a role that PROGRESS doesn't name, a missing report or commit, or a list made without PROGRESS. Work that temper saved itself for the role that was cut off is not unclear.

**The Architect's look.** A new kind of note and a new kind of report for the Architect. It says what it found for the unclear step, or that it can't tell. It changes no files, and a report with changes is refused. It can't declare a step done: only a report and its commit prove that. Its findings go on the card and into the note of the role that goes on. It uses up nobody's try. (ruling: what it can't do)

**Being cut off.** The role that goes on gets its first note again, with a line on top that says it was cut off and names the commit with its saved work. It uses up no try.

**At the start of temper.** Leftover sessions are stopped first, as today. Then the unfinished work of the card that was being built is saved, pushed and told, and the card goes to Blocked with one NEEDS YOU. A kill between the move and the comment is made good at the next start, and a lost answer from Kaneo doesn't make a second comment.

**Finished cards.** After a restart they are held again from their PROGRESS and their pull request. The list of pull requests on the machine is made again from the cards when it is missing.

**Existing behaviour that this replaces.** The texts "has restarted and lost its place", the reply "temper has restarted" on pull requests, and Blocked for a half-built card as "already has the branch" go, with their tests. `temper stop` loses its question. The README's section on when a card stops is rewritten to the one way to go on.

**The commands.** `temper stop` and `temper update --now` show each step as it is reported by the running temper, and say when a step can't be confirmed. `temper start` ends with the cards that wait in Blocked. The walk itself happens after the move to Ready, so it is shown on the card and in `temper logs`.

**Code rules.** Decisions stay pure and know nothing of Kaneo, git or how Claude is run. Files in the team, watch and githost folders stay under 400 lines. File names say what the file does, and "restart" is never used for a second try.

## Testing Decisions

- A good test looks only at what the outside sees: comments, columns, commits, notes and which role starts. It never looks at memory.
- **The seams are the ones that exist.** (1) The decisions as fast tests, from a list of events to the next step. (2) The whole watcher with a fake Kaneo, a fake GitHub, fake role sessions and real git. No new seam.
- **The contract test:** for every way through a card in the existing tests, at every step, PROGRESS written and read back gives the same next step. Every kind of event reads back the same, also with commas, spaces, quotes and line breaks in file names.
- **The restart test:** a whole watcher is thrown away at each step of a card and a new one with an empty memory goes on. The same is done with the machine's state and clone deleted.
- PROGRESS that is cut short, doubled, by somebody else, without its second part, in an unknown format, or that names a commit that is gone.
- Fakes that misbehave: Kaneo or GitHub fails or loses its reply at each write, and the user moves the card at that moment.
- `temper stop`: a line is never shown for a step that failed.
- Prior art: the tests of the next step, of stopped cards, of finished cards, of leftovers, of outages and stops, and of card worktrees.
- An eval for the Architect's look: one half-done step, one where it can't tell.
- **Live test** on snrdev-temper-01, on real Stories: kill a role; kill temper during a role; `temper stop` and `temper start`; delete temper's state and clone, as on a new computer; restart while a card waits for an `Answer:`; a finished pull request that breaks after a restart. Each card finishes with no finished step done twice. The result and the cost go on TEMPER-126.
- How each task is built and tested, and the order of the final session, follow the newest rules on TEMPER-126 (2026-12-26). The plan carries both sections.

## Out of Scope

- **Part 2 of TEMPER-126:** usage limits, login and billing problems, outages of Claude, quiet roles, the Investigator's looks and the stall limit. Until then a usage limit ends a role like a crash.
- Also part 2: a `claude` that is missing for a moment, an archived card that makes upkeep fail, the clean-up after a merge that fails once, the size limit for screenshots, no file descriptors left, and gates that keep temper from looking at a role.
- Saving uncommitted files to GitHub while a role works.
- Everything on TEMPER-148 and TEMPER-138 to 147, unless a line above names it.
- Epics, Initiatives and other card types (TEMPER-110, TEMPER-129).

## Further Notes

- Size: a rough guess for part 1 alone is 700 to 900 lines of code. The plan measures it per file. If it comes out well above 850, the plan proposes a further cut: PROGRESS and going on with a half-built card first, then waiting cards and finished pull requests.
- "One more try" for a crashed role comes from TEMPER-98 and TEMPER-126. It is the only case where temper goes on after a crash without the user, as temper itself never stopped.
- No attribution in commits or pull requests. The user merges.
