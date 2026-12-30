# temper builds a whole project: Epics, QA cards, and one pull request for the user

Card: TEMPER-110. The user's decisions are in `decisions.md` next to this file, and in the card's description under "Decisions from the grill". Where the two files differ, `decisions.md` wins.

The examples and formats in `decisions.md` are part of this spec: the tests on a QA card (decision 2), the result table and the Bug card (6), the ticket made from a comment (9), the four questions (10) and the last pull request (11). They are not repeated here.

## Problem Statement

The user can plan a project with `/temper:project`: an Initiative, its Epics and their tickets. temper builds nothing in it. After the "go", the first ticket goes to Blocked, and the Initiative with it. The user has to build everything by hand, or put each ticket on the board on its own.

Even if each ticket were built on its own, nobody would check that the tickets work together. Each one can pass its own tests while the whole does not work.

QA also reports passes for results it never saw (TEMPER-150). Tests of a whole project are worth nothing when that can happen.

## Solution

After one "go", temper builds the whole project and asks the user only when something is unclear or keeps failing.

```
 Go
  ▼
 The Architect designs the whole project
  ▼
 Each ticket: its own small design, built and tested by the team,
 its own small pull request, which temper merges into the project branch
  ▼
 The last ticket of an Epic is Done ──► the Epic's QA card runs its e2e tests
  ▼
 All Epics are Done ──► the last QA card runs all e2e tests again
  ▼
 One last pull request to main ──► the user merges it
```

- When a test fails, temper makes a Bug card for it, fixes it, and runs the QA card again. After two fixes that did not help, it asks the user.
- When the user comments on the last pull request, temper makes a ticket for it, once it understands what is asked.
- Every card that temper writes has a fixed format, filled in by code.

## User Stories

**Starting a project**

1. As a temper user, I want one "go" to start the whole project, so that I don't start each ticket myself.
2. As a temper user, I want temper to check the project before it builds anything, so that a mistake in the plan shows at the start.
3. As a temper user, I want temper to say which QA card is missing, so that no project is built without its e2e tests.
4. As a temper user, I want temper to name the line that is wrong in a test, so that I can put it right without searching.
5. As a temper user, I want an Epic outside an Initiative to be refused with a clear question, so that I know where to put it.
6. As a temper user, I want an Initiative that I move back to Ready to go on, so that I can restart a project from the board.

**Designing**

7. As a temper user, I want the Architect to design the whole project first, so that the tickets fit together.
8. As a temper user, I want that design to start from the one I approved in the grill, so that my decisions hold.
9. As a temper user, I want the project's design on the Initiative card, so that I can read it at any time.
10. As a temper user, I want each ticket to have its own small design that follows the big one, so that the team knows which files to change.
11. As a temper user, I want to be asked when a ticket cannot follow the project's design, so that it is not changed behind my back.

**Building the tickets**

12. As a temper user, I want each ticket built on top of the tickets before it, so that later work uses earlier work.
13. As a temper user, I want a small pull request for each ticket, so that the work is easy to read.
14. As a temper user, I want temper to merge the small pull requests itself, so that it never waits for me between tickets.
15. As a temper user, I want temper never to merge anything into `main`, so that nothing gets there without me.
16. As a temper user, I want a ticket merged only when its tests, its gates and GitHub's checks pass, so that the project branch stays healthy.
17. As a temper user, I want the newest `main` brought into the project branch at each merge, so that the last pull request does not clash at the end.
18. As a temper user, I want a conflict between a ticket and the project branch to go back to the team, so that I don't have to solve it.
19. As a temper user, I want Bugs, Improvements, Chores and docs-only Chores in a project built the way they are built on their own, so that the type means the same everywhere.
20. As a temper user, I want a ticket's own testing written on that ticket, so that I find it where I look first.
21. As a temper user, I want a ticket that turns out too big to be split as it is today, so that it still gets built.
22. As a temper user, I want a Blocked ticket to hold up only the tickets that need it, so that the rest of the project goes on.
23. As a temper user, I want the Paused label on an Initiative to stop everything in that project, so that I can hold a project with one action.

**QA cards**

24. As a temper user, I want one QA card for each Epic with more than one ticket, so that the tickets are tested together.
25. As a temper user, I want the QA card to wait for the Epic's other tickets, so that it tests the finished Epic.
26. As a temper user, I want to see on the board whether an e2e test waits, runs, passed or failed, so that I know where the project is.
27. As a temper user, I want one last QA card that runs all e2e tests again, so that I find out when a later Epic broke an earlier one.
28. As a temper user, I want that last card to read the tests from the Epics' QA cards, so that nothing is written twice.
29. As a temper user, I want to put tests on the last card that cross Epics, so that I can cover what no single Epic does.
30. As a temper user, I want every test to say the start, each action and each expected result, so that nobody has to guess.
31. As a temper user, I want each QA run shown in the same table, so that I can compare runs.
32. As a temper user, I want an Epic to go to Done when its QA card passes, so that the board is right.

**QA never guesses**

33. As a temper user, I want QA to run every step in full, however long it takes, so that a pass means something.
34. As a temper user, I want QA to write what it saw at every step, so that I can check it.
35. As a temper user, I want a result that was not seen never to count as a pass, so that I am not misled.
36. As a temper user, I want code to check that the commands QA names were really run, so that I don't depend on its word.
37. As a temper user, I want these rules on every card that QA tests, so that single tickets are covered too.

**When a test fails**

38. As a temper user, I want one Bug card for each failed test, so that each problem has its own cause, fix and history.
39. As a temper user, I want the Bug card to have the steps, what was expected and what happened, so that I understand it without opening another card.
40. As a temper user, I want temper to start on the bugs without asking me, so that I am not needed for normal work.
41. As a temper user, I want all tests of the QA card to run again after the fixes, so that a fix that broke another test is found.
42. As a temper user, I want the Tech lead to find out why a fix did not help before the second try, so that the same mistake is not repeated.
43. As a temper user, I want the second Bug card to say what was tried before, so that I can follow the story.
44. As a temper user, I want to be asked when the second fix does not help either, so that it never goes on for ever.
45. As a temper user, I want a docs ticket when only the docs are wrong, so that no cause is looked for in the code.

**The last pull request**

46. As a temper user, I want one pull request to `main` for the whole project, so that I merge once.
47. As a temper user, I want it to have the same layout every time, so that I can judge it at a glance.
48. As a temper user, I want it to link to every ticket and small pull request, so that I can read the details.
49. As a temper user, I want it to list the small remarks that were left open, so that nothing is hidden.
50. As a temper user, I want the Initiative to go to Done when I merge, so that the board is right.

**My comments on it**

51. As a temper user, I want my comment to become a ticket without my help, so that I only have to write the comment.
52. As a temper user, I want my comment on that ticket word for word, so that nothing is lost.
53. As a temper user, I want the ticket to say what was understood, what happens now and what will happen after, so that I can see a misunderstanding early.
54. As a temper user, I want nothing built when my comment is unclear, so that temper never builds on a guess.
55. As a temper user, I want an unclear comment's ticket in Blocked with a precise question, so that I can answer it quickly.
56. As a temper user, I want two possible meanings shown side by side, so that I only have to pick one.
57. As a temper user, I want a reply to my comment with a link to its ticket, so that I don't have to look for it.
58. As a temper user, I want all e2e tests run again after the change, so that the pull request is still sound.
59. As a temper user, I want failed checks on that pull request and conflicts with `main` handled in the same way, so that I don't have to fix them.

**When something goes wrong**

60. As a temper user, I want a project to go on where it stopped after temper restarts, so that no work is lost and nothing is made twice.
61. As a temper user, I want a quiet QA session on an Epic or a project looked at like any other, so that it cannot hang for ever.
62. As a temper user, I want a ticket's branch deleted only when GitHub has all its commits, so that no work is lost.
63. As a temper user, I want to move, answer or close a QA card like any other card, so that I don't have to learn new rules.
64. As a temper user, I want the README and `/temper:project` to say how a project runs, so that I know what to expect.

## Implementation Decisions

**What is on the board**

- There is one new card type, `type:qa`. It is a card like any other: it has a column, waits for its blockers, can be Blocked and answered, and carries its own time and cost.
- A QA card under an Epic is that Epic's e2e test. A QA card directly under an Initiative is the test of the whole project.
- `/temper:project` makes the QA cards, their tests and their links. The card that covers an Epic waits for every other ticket in it. The last one waits for all Epics.
- An Epic is never built itself. It rolls up to In Progress when its first card starts, and to Done when all its cards are Done, its QA card included. The Epic's turn in Testing goes.
- An Epic with one ticket has no QA card and is Done with that ticket.
- The fixed order of the tickets stays: what is in progress first, then Ready, by the order of the column, and only when nothing blocks it.

**The check before a project starts**

- Before the first ticket is claimed, code checks the whole tree: each Epic with more than one ticket has one QA card, the last QA card exists, the links are there, and every test has the format of decision 2.
- A missing QA card stops the project. A mistake in an Epic's tests stops that Epic. The question goes on the card where the mistake is, and names the line.
- The check runs again when the user has changed something, so that a correction is enough to go on.
- An Epic outside an Initiative, and an Epic inside another Epic, are not built. temper asks the user to move it.

**The project's design**

- The project's design is a step of the Initiative, before its first ticket: one Architect session, the design's own format and checks, kept on the project branch while the project runs and attached to the Initiative.
- Each ticket's Architect, Tech lead and Check are told where it is. The Architect says that the ticket's design follows it, or asks the user.
- The planning files of tickets and of the project never reach `main`.

**The base of a ticket**

- Today a ticket's branch, its pull request and the merging of the newest base all assume `main`. They take the ticket's base from one place: `main` for a card on its own, the project branch for a card of an Initiative.
- The draft pull request of a project's ticket opens against the project branch with its first push, as on a single card.

**Merging a ticket**

- When a project's ticket is finished, its gates pass and GitHub's checks are green or there are none, temper merges its pull request on GitHub, as one commit. This replaces the direct push onto the project branch.
- The code that merges refuses any base that is not a project branch, whatever the token may do.
- After a merge, the newest `main` is merged into the project branch. A conflict there becomes a ticket, as below.
- A merge that GitHub made, but whose reply was lost, is recognised and not made twice.
- To prove first: that the token, with the rights that the README asks for, may merge into a project branch and is still refused on a protected `main`.
- A ticket's worktree and branch are cleaned up by the same code as a single card's, which first asks whether GitHub has every commit.

**A QA card's run**

- One QA session on a fresh checkout of the project branch. It gets the tests, the repo's QA file and the docs. It gets no design, plan or diff.
- The report has one line for each step of each test: what was done, pass or fail, and what was seen. Code refuses a report with a step missing, or a pass without what was seen.
- The same rule holds for a single card's criteria, in the report's existing lines.
- Code compares the commands in the report with the session's log, as it does for other roles' proof. A step that has no command, such as one in a browser, needs a screenshot.
- The words "level 1" go from QA's instructions and its report. The note says plainly what to test. Which QA is meant follows from the card and never from what the report says.
- A stuck QA or its question is handled as on any card, and never read as a pass or a fail.
- Each run's result table is a new comment on the QA card, so older runs stay as they were. temper never writes in a QA card's description, as rewriting one can lose the user's hand edits (TEMPER-17).

**A failed test**

- Code makes the Bug cards from the test and the report. It asks no role to word them.
- The Bug card of an Epic's test goes under that Epic. One of the last QA card goes directly under the Initiative, so that a finished Epic stays Done.
- Each Bug card blocks its QA card, which waits as any card does. When all are Done, it runs again.
- Tries are counted for each test, not for each run. A test that fails for the first time in the second run starts its own count.
- On a second failure the Tech lead gets the test, both reports and the first fix, and says why it did not help and what to do differently. That goes under "Earlier tries" on the second Bug card.
- On a third failure the QA card goes to Blocked, in the NEEDS YOU template. The user's answer starts the count again.
- When a test's only fault is in the docs, the ticket is a Chore with `docs-only`.
- Nothing is made twice: before temper makes a card, it looks for the one that this run and this test already have.

**The last pull request**

- It opens when the last QA card is Done. Code writes it in the layout of decision 11, from the Initiative, the tickets, the QA results and the reviews' open remarks.
- It is a draft while a ticket made from it is being worked on, so that the user doesn't merge half a change.
- When the user merges it, the Initiative goes to Done. When the user closes it, the Initiative goes to Backlog, as with a single card.

**From a comment to a ticket**

- Comments count from the same people, and are gathered in the same way, as on a single card's pull request. Those left together become one ticket.
- The ticket is made first, with the comment word for word. The Tech lead then answers the four questions of decision 10, each with its source. Code checks that every answer and source is there, and writes them on the ticket.
- One missing answer, two meanings or any doubt: the ticket goes to Blocked before anything is built.
- The reply on the pull request says what was understood, or what is asked, and links to the ticket. A second reply says when the change is in.
- When every ticket made from the pull request is Done, the last QA card runs again.
- Red checks and a conflict with `main` become a ticket without the four questions, as the error itself says what is wrong.
- A comment on a small pull request goes to its ticket while that is open, as today. After its merge, it is treated like one on the last pull request. (Ruling, for the user to correct.)

**A Blocked ticket**

- It no longer blocks the Initiative. Only cards that wait for it, directly or through their Epic, wait. The Initiative stays In Progress.

**One pull request or two**

- Decision 13 rules this. The plan estimates the lines without tests and doubles them. Over about 2,000, "From a comment to a ticket" is the second pull request.
- With two, the first one leaves comments on the last pull request alone and says so on the Initiative.

**Docs**

- The README, `/temper:project` and the skill for a single card say how a project runs, what a QA card is and when the user is asked. The sentences that say "until TEMPER-110" go.

## Testing Decisions

- A good test drives temper from outside and looks at what a user sees: the columns, the comments, the cards made, the pull requests and which roles ran. It doesn't look at how the code is divided.
- **Main seam: the running watcher,** with the fake Kaneo, GitHub and Claude that the watcher tests use today. A small project goes from "go" to the last pull request there. So do a failed test, the second try, the question to the user, a comment on the last pull request, and restarts in the middle of each.
- **Second seam: the pure decisions.** Which card is next, what a tree lacks, how a report is read, how tries are counted, and whether a comment is clear. These have tests of this kind today, and can cover many cases fast.
- These are the seams agreed for TEMPER-98 (comment "Test seams", 2026-12-21). No new one is needed.
- **Contract tests at each join:** the example that a role is shown is accepted by the code that reads it, and what temper writes on a card is what it reads back after a restart.
- **The fakes misbehave:** Kaneo makes a card and then fails, GitHub merges and loses the reply, a list of cards comes in pages, the user moves a card in between, and a role gives a bad or partial report.
- **From the first build's list of bugs,** each a test here: Ready on a Blocked Epic or Initiative does nothing (15), a quiet QA session of a project is never looked at (16), QA's own word for its level is trusted (21), and a stuck QA is read as a pass or a fail (22).
- **Old tests:** those for the direct push onto the project branch, the pausing of a whole project and the Epic in Testing go when the new ones arrive.
- **Evals** on the Mac, for what a model must do: QA runs a long test in full, QA doesn't pass what it didn't see, the Architect designs a project, a ticket's Architect asks when it can't follow that design, and the Tech lead sorts clear from vague comments. The evals of roles whose texts change run again.
- **Live test on the two boxes, side by side, without the user:**

  | Box 1 | Box 2 |
  |---|---|
  | A project of two Epics, from "go" to the last pull request, with temper restarted once | A small project with a planted fault that only the e2e test finds: Bug card, fix, second run |
  | A ticket that is Blocked while the rest goes on | A clear and a vague comment on the last pull request |

- A test that the token cannot merge into a protected `main` is part of the live test.

## Out of Scope

- Research cards, Spikes (TEMPER-154). A Spike in a project goes to Blocked, and only the cards that wait for it wait.
- Tests for speed and accessibility (TEMPER-99).
- Building tickets at the same time (TEMPER-3). One is built at a time, as today.
- GitHub's stacked pull requests (decision 8).
- Comments that only approve (TEMPER-145).
- `/temper:team` (TEMPER-112).
- Estimating points for a project, and changing a project's plan while it runs.
- A release.

## Further Notes

- How the work is planned, built and tested is on TEMPER-110 (comments of 2026-12-26 to 2026-12-29): a design attack before each task, single tests by name, big test runs in CI on a draft pull request, line estimates doubled, the live test on two boxes, and the order of the final session. The plan carries those rules.
- The plan has a "Code design" section, shown in full before the start.
- The branch `feat/TEMPER-98-watcher-as-team` is a source of ideas only. Its code is checked against this spec first, as nearly everything around it has changed.
- Files in the team, watch and githost folders stay under 400 lines.
- This changes TEMPER-98: where QA's results go (R23), the second failure (R4), and the Epic's turn in Testing.
