# TEMPER-120: the format changes (TEMPER-98, slice 4.1)

Status: ready-for-agent

The decisions behind this spec are on TEMPER-120 (three grill decisions of 2026-12-22) and TEMPER-107 ("every grill decision, with its examples", parts 1 and 2, and the two comments on key names and `summary:`). Where they differ, TEMPER-120 wins.

## Problem Statement

temper is becoming a team of nine roles. Each role ends by writing a handoff, and temper's code passes a note to the next role. Slice 3 defined both formats, but they leave gaps that code or a role would have to fill by guessing:

- A handoff does not say who it is for or what work it is about. A question does not name who should answer it.
- An answer does not repeat its question, although the role that asked starts again with no memory.
- `red:` and `tests:` do not say what they mean.
- What the role did is only in the last line it prints, outside the handoff.
- Four things the later slices must know have no key: the reply to a question, who decides when a Check blocks or an investigation needs a decision, whether a quiet role is still working, and how to split a card that is too big.

The user's rule: "It needs to be explicit. No guessing."

## Solution

Every handoff starts with `from:`, `to:`, `about:` and `summary:`. Every note starts, after its first line, with `from:`, `to:` and `about:`. Set lines take only words from a fixed list, and a refusal names the allowed ones. The two test keys get names that say what they mean. The keys `answer`, `ask`, `look`, `progress` and `split` are added for the roles that need them.

Each role's start message is built from the same tables the parser checks, so a role is always told the format it is held to. The watcher does not use these formats yet, so it builds cards as it does today.

A finished handoff:

```
from: engineer
to: watcher
about: task 2, round 1
summary: Added the CSV export with its header row; all its tests pass.
commit: 7a3c9e2
test-failed-before-code:
- node --test test/export.test.ts — 1 fail
test-passed-after-code:
- node --test test/export.test.ts — 4 pass
done
```

## User Stories

### Who, to whom and about what

1. As the watcher, I want every handoff to say who wrote it, who it is for and what it is about, so that I pass it on without guessing.
2. As the user, I want a handoff whose `from:` or `about:` does not match its session refused, so that work is never filed under the wrong role, task or round.
3. As a role, I want my start message to give me these lines ready to copy, so that I do not have to work them out.
4. As a role, I want a refusal to show the line it expected, so that a second try can get it right.
5. As a role that is asked a question, I want my reply's `to:` to be the role that asked, so that the answer goes back to it.
6. As a role answering or investigating someone else's work, I want `about:` to name that work, so that a reader knows what my reply covers.
7. As the user, I want a Spike's finished handoff addressed to me, because the choice is mine.
8. As a role reading a note, I want it to say who sent it and what it is about, so that I know why I was started.
9. As a stuck role, I want my handoff to have the same starting lines, so that every ending reads alike.

### Questions and answers

10. As a role, I want to name one person in `to:` when I ask, so that my question reaches them.
11. As the user, I want a question that names nobody, or more than one person, refused, so that it is never sent somewhere by default.
12. As the user, I want a question to someone that role may not ask refused, with the allowed names listed.
13. As a role, I want my start message to list whom I may ask.
14. As an asking role, I want the answer's note to repeat my question, because I start again with no memory.
15. As an Architect or Tech lead, I want `answer:` to be required when my note is a question, so that a reply always contains the answer.
16. As an Architect or Tech lead, I want to give `answer:` alone when the design or plan stays the same, so that I do not repeat work I did not change.
17. As an Architect or Tech lead, I want to give my normal keys beside `answer:` when the design or plan did change.
18. As a Researcher, I want `recommendation:` to stay my answer, so that I do not write it twice.

### Summary

19. As the user, I want every handoff to carry one plain sentence saying what the role did and how it came out, so that a later slice can post it on the card.
20. As a role, I want to give my rulings on the same line, so that they are kept with the work.
21. As the user, I want a missing, empty or copied-placeholder summary refused.
22. As the user, I want a summary on stuck handoffs and questions too.

### Clearer test keys

23. As an Engineer, I want `test-failed-before-code:` and `test-passed-after-code:`, with their meaning beside them in my start message, so that I know what to put in each.
24. As the user, I want `red:` and `tests:` refused, so that there is one name for each thing.
25. As an Engineer on a Chore, I want only `test-passed-after-code:`, because a Chore changes no behaviour.

### Who decides

26. As the user, I want a blocking Check to name the Architect or the Tech lead in `ask:`, so that a later second failure goes to the right one.
27. As the user, I want an Investigator that needs a decision (path C) to name one of the same two in `ask:`.
28. As the user, I want `ask:` refused on a clean Check and on paths A and B, so that it always means a decision is needed.

### Quiet roles

29. As an Investigator, I want a `Quiet session:` note that gives how long the role has been quiet, the command running now, the log's path and what the last look saw.
30. As the watcher, I want `look:` to be `working` or `stuck`, and nothing else.
31. As the watcher, I want `progress:` to be `yes` or `no` when the role is working, and absent when it is stuck.
32. As the user, I want evidence with every look, so that progress is never claimed without proof.

### Cards that are too big

33. As a Tech lead, I want to write the pieces under `split:` when a card is 8 or 13 points, each with its points, name and criteria.
34. As the user, I want `split:` required at 8 or 13 points and refused at 5 or less, so that the points and the split always agree.
35. As the watcher, I want each piece read into its points, name and criteria, and a line in any other shape refused, so that slice 4.8 can check the split as a whole.
36. As a Tech lead splitting a card, I want `plan:` and `tasks:` left out, because the pieces are planned later.

### Keeping it true

37. As a maintainer, I want the rules a role is told to come from the tables the parser checks, so that the two cannot drift.
38. As a maintainer, I want every example a role is shown to parse, so that no role copies a broken form.
39. As a maintainer, I want the eval cases to use the new formats, so that they are ready when the evals can run.
40. As the user, I want the current watcher to build a card exactly as before.

## Implementation Decisions

### The starting lines

- Handoffs start with `from:`, `to:`, `about:` and `summary:`, in that order, on all three endings: finished, stuck and asking.
- `from:` is the role in the handoff's file name.
- `to:` is `watcher`, with three exceptions: a reply to a question goes to the role that asked, a Spike's finished handoff goes to `user`, and a question names the one person asked. A stuck handoff always goes to `watcher`.
- `about:` is `<the whole card or task n>, round r`. When the work is another role's, the role comes first: `engineer, task 2, round 1`. A reply to a `Question:`, `Investigate:` or `Quiet session:` note repeats that note's `about:`. Every other handoff names its own task and round.
- The parties are the nine roles, `watcher` and `user`.
- The parser returns the summary on all three endings, and `to` on a question.

### Who may ask whom

One table holds this. The parser and the start message both read it.

| Role asking | May ask |
|---|---|
| Researcher | user |
| Architect | researcher, user |
| Tech lead | architect, researcher, user |
| Engineer | architect, tech-lead, researcher, user |
| Reviewer | architect, tech-lead, researcher |
| Tech writer | architect, researcher, user |
| QA | architect, researcher, user |
| Check | architect, tech-lead, researcher |
| Investigator | architect, researcher |

### Notes

- Every existing kind of note gains `from:`, `to:` and `about:` straight after its first line. Each value in a note's body has a name, such as `question:` or `findings:`.
- `Answer:` carries `question:` and `answer:`.
- The `Investigate:` note's existing free text is renamed `problem:`, because `about:` now has a set meaning.
- One kind of note is added, `Quiet session:`, because `look:` and `progress:` are only asked for in reply to it.
- `WIP saved:` stays.

### Keys

- A key can be required only when another key has a given value. It is then refused at any other value, and the start message says when it applies. This serves `ask`, `progress`, `split`, `plan` and `tasks`.
- A key can carry a meaning, shown beside it in the start message. The two test keys use it.
- `answer:` is required for the Architect and the Tech lead when their note is a question. Their normal keys then become optional, but are given together or not at all.
- `split:` items are `<points> points — <name> — C1, C2`. This slice only reads that format. Whether the split is a good one is checked in slice 4.8.

### Replaced behaviour

- The old formats are refused. There is no compatibility code, because there are no users.
- The rule that a role's last printed line is its summary is removed from the shared brief. The tests for the old behaviour go with it.

### Starting from the archive

The format-change commits of the archived TEMPER-107 branch are the starting point. Each line is checked against this spec before it is kept. Parts the archive has and this spec does not list are left behind.

### Size and standard

One pull request of about 960 lines of code at most, not counting tests, briefs and eval cases. The code must be readable without comments, with clear names, following the repo's conventions, with no eslint-disable, no shims and no shortcuts. Any breach blocks.

## Testing Decisions

- A good test gives text in and checks what comes out: a parsed handoff, a refusal's words, a note's text or a start message. It does not check how the parser works inside.
- The tests use the seams that already exist, and no new ones: reading a handoff, writing a note, and building a start message.
- The joins get contract tests:
  - Every example a role is shown parses under the facts it was written for.
  - Every starting line, key and choice in a start message is one the parser accepts.
  - A question handoff becomes a note, the reply to it parses, and the answer's note carries the question back to the role that asked.
- Bad input is tested as well as good: missing, reordered, repeated and empty starting lines; a wrong role, task or round; two names in `to:`; words outside each fixed list; the old key names; conditional keys given at the wrong time.
- Each new test is seen failing before its code exists.
- Prior art: the existing team handoff, note, start-message, brief and role tests, and the eval script tests.

### The live test, before the pull request opens

On snrdev-temper-01 against temper-rig-ts:

1. Every one of the nine roles runs for real with the new start message, started the way the watcher starts a card session, and every handoff it writes parses. The runs include a question answered by the Architect or Tech lead, a look at a quiet role, and a split.
2. The current watcher builds one small card.

The result and the cost go on TEMPER-120. What slice 4.2 needs goes on TEMPER-121. The evals are not run (TEMPER-116), and the pull request says so.

## Out of Scope

- Any code that acts on the new keys: routing a question, counting looks, creating the cards of a split, posting the summary.
- The notes `Fault found:`, `Changes requested:`, `Retry:`, `Handoff refused:` and `Decision needed:`. The slice that first sends each one builds it.
- Every check on what a split says: at least two pieces, no piece over 5 points, no criterion that is not on the card, none in two pieces and none left out. They are built together in slice 4.8 (TEMPER-127), decided by the user on 2026-12-22.
- The plan's `- Tests:` line, and checking proof against the session log (slice 4.3).
- Making the evals run (TEMPER-116).
- Any change to the current watcher.

## Further Notes

- The user named four notes to leave out. `Decision needed:` is a fifth, left out for the same reason: nothing in this slice needs it, and it belongs with the fix-round limits (slice 4.5).
- Known gap for slice 4.5 or later, recorded on TEMPER-107: an Engineer fixing a conflict or a failed CI run still has to give `test-failed-before-code:`, although there may be no failing test.
- TEMPER-98's comment "Change to the restart (2026-12-22)", named in the ask, was not found. TEMPER-120's own text, "One slice at a time, into main", is followed instead.
