# TEMPER-161: plan a card that has a docs-only criterion

Kind: improvement.

## Problem Statement

A card can have an acceptance criterion that only the docs can meet, such as "C3: The readme explains how to export to CSV". Temper cannot plan such a card.

The Tech lead's brief gives two rules that clash. Every criterion must be covered by a task, and no task may be only docs, because the docs belong to the Tech writer. So the Tech lead leaves C3 out of the plan. The plan check then refuses the plan with "no task covers C3". After two refused tries the card goes to Blocked.

Three more things make it worse:

- The plan check stops at the first problem. ROW-46 lost try 1 to "Tests: none" and try 2 to a missing C8, although C8 was missing both times.
- Nobody tells the Tech writer that a criterion is theirs. They see the card and the design, but not the plan.
- When QA fails a docs criterion, temper sends it to the Engineer, who does not own the docs.

## Solution

The Tech lead can give a docs-only criterion to the Tech writer, in a section of its own at the top of the plan:

```markdown
# Plan: export to CSV

## For the Tech writer

- C3 — README.md — explain how to export to CSV, with an example

### Task 1: Build the CSV file
- Model: Sonnet — the work is described in words
- Files: src/csv.ts
- Tests: test/csv.test.ts
- Criteria: C1, C2
```

The plan check counts C3 as covered. The Tech writer is told that C3 is theirs, and their report must answer it in the same shape:

```
criteria:
- C3 — README.md — the Export section shows where the button is, with an example
```

When QA fails C3, it goes back to the Tech writer. When a plan is refused, the refusal lists every problem.

The rule behind every choice here is clarity: no role has to guess who owns a criterion, where it goes or what to write.

## User Stories

1. As a temper user, I want a card with a docs-only criterion to be planned, so that it does not end in Blocked.
2. As a temper user, I want to write docs criteria on a card like any other criterion, so that I need no special wording.
3. As a Tech lead, I want a place in the plan for docs-only criteria, so that I can follow both of my rules.
4. As a Tech lead, I want my rules to show the exact section and line shape, so that I do not guess the format.
5. As a Tech lead, I want to leave the section out when no criterion is docs-only, so that other plans look as they do today.
6. As a Tech lead, I want a code task to be able to cover a criterion that also touches docs, so that mixed criteria work as they do today.
7. As a Tech lead, I want a refusal to list every problem in my plan, so that I can fix them all in one try.
8. As a Tech lead, I want to be told when a criterion is given to both a task and the Tech writer, so that I choose one.
9. As a Tech lead, I want to be told when a line in the section has no file or no description, so that I can complete it.
10. As a Tech lead, I want to be told when a line names a file that is not a doc, so that code work goes to a task.
11. As a Tech lead, I want to be told when a line names a criterion that the card lacks, so that I correct the number.
12. As a Tech lead, I want to be told when the section is in the wrong place or there twice, so that it is never silently ignored.
13. As a Tech lead splitting a big card, I want a docs-only criterion to go in a piece that also has code, so that every piece has something to build.
14. As a Tech lead planning a later piece, I want to add that piece's docs criteria to the section, so that they are covered too.
15. As a Tech writer, I want to be told which criteria are mine, in which file and what to write, so that I do not guess.
16. As a Tech writer, I want the card's wording to win over the plan's, so that I know what "met" means when they differ.
17. As a Tech writer, I want to keep doing my usual job as well, so that docs the change made wrong are still fixed.
18. As a Tech writer, I want a refusal that names each criterion I did not answer, so that I can finish the job.
19. As a Tech writer, I want to answer a criterion that the docs already meet by saying where, so that I make no needless edit.
20. As a Tech writer, I want to report a code problem that stops me from meeting a criterion, so that the Engineer fixes it before I finish.
21. As a Tech writer, I want to get a docs criterion back when QA fails it, with what QA saw, so that I can put it right.
22. As an Engineer, I want never to be sent a failure of a criterion that the Tech writer owns, so that I only fix my own work.
23. As QA, I want to test every criterion as I do today, so that the Tech writer's own word is never the last check.
24. As a temper user, I want cards that were planned before the update to carry on, so that updating is safe.
25. As a temper user, I want cards stopped halfway to go on from where they were, so that no work is lost.
26. As a temper user, I want a card that was blocked by this problem to be planned again when I move it to Ready, so that I need not rewrite it.
27. As a temper maintainer, I want evals for the Tech lead and the Tech writer on a docs-only criterion, so that a change to a brief cannot bring the problem back unseen.

## Implementation Decisions

### The plan

- The section is `## For the Tech writer`. It sits above the first task and is there at most once.
- Each line is `- <criterion> — <doc file> — <what to write>`. All three parts are required.
- One criterion may have several lines when it needs several files. The same criterion with the same file twice is refused.
- The section is optional. When it is there, it has at least one line.
- The file must be a doc by the rule that already limits what the Tech writer may commit. It need not be in the design.
- Reading a plan gives the tasks and the docs criteria. A plan without the section gives no docs criteria.

### The plan check

- A criterion is covered when a task names it or the section does.
- A criterion that both a task and the section name is refused, and the message names it. Two tasks may still share a criterion.
- A criterion in the section that is not on the card is refused, as it is for a task.
- A plan still needs at least one task.
- The refusal lists every problem. When lines cannot be read, it lists all of those. When every line can be read, it lists every problem with what the plan says: tests, design files, unknown criteria, double owners, criteria nobody covers, finished or started tasks that changed, and pieces.
- The message about uncovered criteria says both ways to cover one, so that it no longer asks only for a task.

### Accepted plans

- A plan that was accepted before is read without the new refusals. Text in it that only looks like the new section must not stop its card.
- A card that is planned already, with no section, behaves as it does today in every later step.

### Split cards

- The section covers criteria of the piece that is planned now, by the same rule as tasks.
- It may not name a criterion of a piece that is not planned yet.
- The Tech lead is told to put a docs-only criterion in a piece that also has code. A later piece that turns out to be all docs is still accepted: the split can't change by then, so refusing it would leave the card stuck.
- Criteria of a piece the user took out are not given to the Tech writer.

### The Tech writer

- The Tech writer gets a standing note on every round that lists the criteria they own, with file and description. It follows the pattern of the notes that already stand on every round, such as the one for a task planned without tests.
- The brief says to meet each of these as the card words it, on top of the usual job.
- The report has a `criteria:` list, required when the Tech writer owns any criterion and not allowed otherwise. Its lines have the same shape as those in the plan.
- Each owned criterion has at least one line. A line for a criterion that is not theirs is refused, and so is one whose file is not a doc.
- The file may be one that this round did not change, for docs that meet the criterion already.
- A report with a blocking finding may leave a criterion unanswered, because the code has to change first. The Tech writer then runs again after the fix, as today.
- When the plan later gives the Tech writer a criterion that their last report did not answer, they run again.

### QA failures

- A failed criterion that the Tech writer owns counts as a docs failure. It goes to the Tech writer with QA's line. Any other failed criterion goes to the Engineer.
- When both kinds fail in one QA round, each role gets only its own.
- How often a failure may repeat before the Tech lead decides, and before the user is asked, stays as it is.

### Briefs

- The Tech lead's brief no longer says that a task must cover every criterion. It says that each criterion has one owner: a task when any code is needed, the Tech writer when only docs are.
- The rules that the Tech lead gets show the section, next to the task lines.

## Testing Decisions

A good test here gives a plan, a report or a run of events and checks what comes out: accepted, refused with which words, or which role runs next with which note. It does not check how the text was parsed.

Existing seams are enough. No new one is needed.

1. **The whole card run, with scripted roles.** This is the highest seam. One card with a docs-only criterion goes from plan to landing. In a second run, QA fails that criterion and the Tech writer gets it back. A third resumes a card whose plan was accepted before the update.
2. **Reading a plan.** Every accepted and refused shape of the section, and refusals with several problems. The first test is the ROW-46 plan: it names both problems at once.
3. **The next step.** Who runs after a QA failure of a docs criterion, a code criterion, and both.
4. **The role report rules.** The Tech writer's `criteria:` list, and the shipped examples.
5. **The start message.** The Tech writer sees their criteria, and other cards see no change.
6. **Role evals.** The Tech lead gives a docs-only criterion to the Tech writer. The Tech writer meets the criterion they were given and answers it.

Prior art: the existing tests of plan reading, next steps, role reports, start messages and scripted card runs, and the evals added with TEMPER-159 for tasks without tests.

The evals run on the user's Mac, on the subscription. The CI workflow for them stays off.

## Out of Scope

- rowember's tickets, ROW-46 included.
- Docs-only chores. The Tech writer builds those alone, and nothing about them changes.
- A story, bug or improvement whose criteria are all docs-only. Its plan still needs a task.
- Draft PR #78 (TEMPER-110). It changes some of the same modules (next step, rounds, planning files, role rules, shared types), so whichever merges second may have conflicts to solve.
- The Check's findings. They name no criterion, so they still go to the Engineer, also when a doc is at fault.
- A version bump. The release button does that.

## Further Notes

- The problem was read from the code on `origin/main` at f63dec4e. It has not been reproduced yet, so the build starts with a failing test for it.
- The user settled these: the section, the shared line shape, one owner for each criterion, the answer in the report, and QA failures going back to the Tech writer.
- These came with the write-up and were not put to the user one by one: several lines for one criterion, the rerun when a changed plan gives the Tech writer something new, and the refusal of a `criteria:` list when the Tech writer owns none.
