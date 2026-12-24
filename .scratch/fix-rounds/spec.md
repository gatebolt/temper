# Spec: a second try after a bad report (TEMPER-124, slice 4.5a of TEMPER-98)

Slice 4.5 is two pull requests (user, 2026-12-24). This is the first. Fix rounds are 4.5b, in `spec-4.5b.md`. Where this spec and a card differ, the card wins.

## Problem Statement

One badly written report sends the whole card to Blocked, and the user has to finish it by hand. In the live tests of 4.4, three of five tries stopped at a refused report, and good roles make such slips.

## Solution

A role whose report is refused gets one more try. It is told the exact reason, and its original job stays underneath. When the second report is refused too, the card goes to Blocked with both reasons.

## User Stories

A refused report
1. As a role, I want to be told the exact reason why my report was refused, so that I can put it right.
2. As a role on its second try, I want my first job's note beneath that reason, so that I still answer what I was asked.
3. As the user, I want two tries in all for each role in each round, and then Blocked with both reasons.
4. As the user, I want a role that ends with no report treated the same way.
5. As a role on its second try, I want proof from my first try to count, so that I do not redo work that was right.
6. As the user, I want the second try to keep the first try's start commit, so that a stray commit can't hide behind it.
7. As the user, I want a role that may not write code refused until it has undone the code it committed.
8. As the user, I want a question or a stuck report checked for stray commits too.
9. As the user, I want a second try not to count as a fix round.
10. As the user, I want both tries on the ticket, with their notes, reports, logs and costs.
11. As the user, I want a crash, a broken tool, a question or a stuck role to go to Blocked at once, as today.
12. As the user, I want the cost limit checked before the second try, as before any role.
13. As a role, I want the refusal to name the exact run that did not count, so that I know what to do differently.

## Implementation Decisions

- **The job note and the reasons for starting again are separate.** The keys, `to:` and `about:` of a report come from the job note alone. The reason stands above it in the note file. TEMPER-125 uses the same for answers.
- **A second try** has a new session id, the same round, the first try's start commit, and the first try's session id as an earlier session whose log counts as proof.
- **It starts with the files the first try left behind,** committed or not. A worktree that is no longer on the card's branch goes to Blocked.
- **Stray commits:** as the start commit is kept, a role that may not write code must undo what it committed before its second report is accepted. Every kind of report is checked for them.
- **Only a refused report and a missing report** lead to a second try.
- **Order of saving** stays: the first try's history is on the ticket before the second starts.

## Testing Decisions

A good test drives a real seam and checks what comes out, not how. Each new test is seen failing before the code exists. The seams are the ones agreed on TEMPER-98; none is new.

1. **The note file and the report rules,** as text in and text or a refusal out.
2. **A round,** on a real git repo: its start commit, its earlier log, and stray commits.
3. **The whole build,** with the fake Claude, Kaneo and GitHub: refused then good, refused twice, no report, and the user's moves in between.
4. **Contract test at the join:** for every role, the start message of a second try asks for the same keys and starting lines as the first.
5. **Fakes that misbehave:** refused twice in different ways, nothing written, files left uncommitted, code committed by a role that may not.

**Live test, before the pull request,** on snrdev-temper-01: a role made to write a bad report is tried once more with the reason, and the card goes on. The result and the cost go on TEMPER-124.

## Out of Scope

- Fix rounds of any kind, and files merged in from main (4.5b).
- Answers to questions (TEMPER-125).
- Crashes, restarts and a PROGRESS comment (TEMPER-126).
