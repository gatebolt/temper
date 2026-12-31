# TEMPER-163: a proof command in the plan that temper can accept, and a list of every test run

## Problem Statement

The Tech lead can write a command in the plan that temper always refuses. temper accepts a command as proof that a test came first only when it names one of the task's test files. The Engineer is told this, but the Tech lead is not, and nothing checks the commands in a plan.

On ROW-46 the plan told the Engineer to prove task 4 with `docker compose run --rm e2e`, which names no test file. The Engineer followed the plan. temper refused the report only after the code was written, which cost one of the task's two tries and 87 minutes. The code itself was not found to be wrong.

Two things made this worse. The Engineer is told to run the Docker end-to-end tests at most once, while a proof needs two runs. And the ticket does not show which tests were run, so the user has to guess or read session logs.

## Solution

Each task in a plan names its proof command on a line of its own. temper checks that line when the Tech lead hands in the plan, and refuses a command it could never accept, before any code is written. The refusal says what to write instead.

When a proof command turns out not to work, the Engineer corrects it. If it can't, the problem goes to the Tech lead, and then to the user.

The ticket shows every test run of every role: who ran it, when, the command and the result. temper writes that list from the session logs.

## User Stories

### The proof command in the plan

1. As the user, I want a plan with a proof command that temper can't accept to be refused before any code is written, so that no try is lost on it.
2. As the Tech lead, I want to be told what counts as a proof command, so that I write one that is accepted.
3. As the Tech lead, I want the refusal to name the task and say what to write instead, so that I can correct the plan in one go.
4. As the Tech lead, I want all the problems in a plan reported together, so that I don't correct them one at a time.
5. As the Tech lead, I want to write `- Proof: none` for a task with `- Tests: none`, so that every task has the same lines.
6. As the Tech lead, I want to name a test file inside a longer command, such as one that starts with `docker compose run`, so that tests that run only in Docker can be proof.
7. As the Tech lead, I want commands under "Done when" to stay free, so that I can still ask for a whole suite or a gate there.
8. As the Engineer, I want one clear proof command for my task, so that the plan and my own rules never tell me different things.
9. As the Engineer on a chore, I want the proof command to be one that passes before and after my change, so that the line also makes sense when no test can fail first.

### When the command can't run the test

10. As the Engineer, I want to correct a small mistake in the proof command myself, so that a wrong folder or package name costs no extra session.
11. As the user, I want a corrected command to be held to the same rule, so that a correction can't weaken the proof.
12. As the Engineer, I want to ask the Tech lead when I can't get the command to run, so that I don't use up my try on it.
13. As the Tech lead, I want that question to hold the command, the error and what was tried, so that I can find the cause without starting again.
14. As the Engineer, I want the corrected plan handed back to me, so that I can go on with the task.
15. As the user, I want to be asked only when the Tech lead can't solve it, such as for a missing password, so that I'm not interrupted for small things.
16. As the Engineer, I want it to be clear that a test that runs and fails before the code is what we want, so that I don't pass that up as a problem.

### Slow Docker tests

17. As the Engineer, I want to be allowed the Docker runs my proof needs, so that I can follow all my rules at once.
18. As the user, I want those runs limited to the task's own test file, so that the slow full suite isn't run again and again.

### The list of test runs

19. As the user, I want the ticket to show every test run, so that I never have to guess what was run.
20. As the user, I want to see who ran each test, when, with which command and with what result, so that I can follow the work without the session logs.
21. As the user, I want runs that failed, stopped early or don't count as proof in the list too, so that the list is complete.
22. As the user, I want a run whose result was hidden to be marked, so that I don't read it as a pass.
23. As the user, I want the runs of every role in the list, so that the Reviewer's tests and the Check's gates are there as well.
24. As the user, I want the runs of a try that was refused, crashed or stopped to be listed, so that I can see what went wrong in it.
25. As the user, I want temper to write the list from the session log, so that it doesn't depend on what a role remembers.
26. As the user, I want secrets taken out of the listed commands, so that nothing private reaches the board.
27. As the user, I want the ticket to say so when a session's log can't be read, so that a missing run is never silent.
28. As the user, I want each run listed once, even when temper was restarted or wrote the ticket again, so that the list can be trusted.
29. As the user, I want only test runs in the list, so that they aren't lost among other commands.

### Cards that are already being built

30. As the user, I want a card whose plan lacks the line to stop with a message that names the task, so that I know what to add.

### The guard

31. As the user, I want the guard to refuse a command that a role must not run, also when it is split over lines with a backslash, so that nothing gets past it by how it is written.

## Implementation Decisions

### The plan

- The fixed lines of a task gain `- Proof: <command>`, after `- Tests:`. Every task has exactly one.
- The value is `none` when, and only when, the task has `- Tests: none`. Each mismatch is refused with its own message.
- The value is one plain command, with no backticks around it.
- The plan check uses the same rules as the check on the Engineer's report, not copies of them: the command names at least one of the task's test files, is a single command, and shows its own result. So the two can't come to differ.
- A task with several test files still has one proof command, which names at least one of them. The Engineer's report may list more commands, each held to the existing rule.
- The new problems are reported together with the other problems of the plan.
- An accepted plan that is read again must have the line too. There is no support for old plans: the card stops with a clear message that names the task.
- A finished task stays as it is, its proof line included. The line of an unfinished task may be corrected.

### What the roles are told

- The Tech lead's rules show the new line and say what makes a proof command acceptable. A command that must fail first goes on that line only, never in the task's text.
- The Engineer starts from the plan's proof command. When it can't run the test, the Engineer corrects it within the rule, or asks the Tech lead with the command, the error and what it tried. This uses the question and answer that exist today, with no new step.
- When the plan and the Engineer's own rules differ, the rules win.
- The Tech lead answers such a question by finding the cause and correcting the line in the plan. It asks the user when it can't. A tool that fails, such as Docker or a missing key, is no wrong command: the role ends stuck as today, and the user is told.
- The Engineer may run the task's own test file in Docker once before the code and once after its last edit, and again after a fix. This replaces "at most once". The full Docker suite is left to the Check.

### The list of test runs

- The ticket gets a section of its own for test runs, written the way its other sections are, oldest first.
- Each run shows the time in UTC, the role with its task and round, the command and the result: passed, failed, or no result. A result that the command hides, such as behind a pipe, is marked as not counting.
- temper reads the runs from the session's log when the session ends, however it ended.
- A command is listed when any of these is true: it starts a known test tool or test script; it names one of the task's test files; it is the plan's proof command or one the report gives as proof; it is one of the repo's gates.
- Knowing a test tool or test script uses what the guard uses to refuse joined test commands. That knowledge moves to where both can use it, if it must.
- Secrets are taken out before anything is stored or written, as for the rest of the ticket.
- When a log can't be read, the section says so for that session. This never stops the card.

### The guard

- The guard's shell parser joins lines after a backslash as bash does. Added by the user on 2026-12-31, after a review found that such commands got past the guard on main.
- Nothing else that the guard refuses or allows changes.

### Code

- Decisions stay pure, and reading files stays at the edges.
- Code comments follow the repo's style: short and plain, saying why and not what, and only where the code can't show it.
- It is one pull request.

## Testing Decisions

A good test here gives temper what it would really get, and looks only at what comes out: a refusal, the text of a ticket or a role's instructions. It doesn't look at how the code gets there.

- **The plan check.** The first failing test is ROW-46's task with `docker compose run --rm e2e` as its proof. Others cover a missing line, `none` with and without tests, backticks, joined commands, a hidden result, a Docker command that names the file, and a whole suite under "Done when". Prior art: the existing tests of the plan.
- **A whole ticket with a stand-in for Claude.** The tests read what lands on the ticket: passed, failed and stopped runs, a hidden result, more than one role, a refused try, secrets, an unreadable log, no repeats after a restart, and an old plan that stops the card. Prior art: the existing tests that build a whole card.
- **What each role is told.** The Tech lead's and the Engineer's instructions hold the new rules. Prior art: the existing tests of the briefs and start messages.
- **A role eval for the Tech lead.** The card has a test that runs only through `docker compose run`. The proof line of its plan must name the test file. Prior art: the Tech lead evals. It runs on the Mac, as the others do.
- **Small tests** cover which commands count as test runs, and how a run is worded.
- The example plans in the tests and the evals get the new line.

## Out of Scope

- The refusal of try 2 on ROW-46, where a long run moved to the background. TEMPER-162 has settled that.
- Why rowember's Docker image was slow to build.
- Finding a test run that is hidden in another command, such as `docker compose run --rm e2e`, when none of the four rules fits. This is a known gap for now.
- Support for plans written before this change.
- A new role or a new step for a proof command that doesn't work.
- Checking that a proof command really runs when the plan is handed in.

## Further Notes

- TEMPER-161 and TEMPER-162 are merged, and the bug was seen again on main at 60ce2e25.
- Before temper is updated, half-built cards must be finished, Blocked ones included. Finished cards whose pull request is still open must be merged too: temper reads their plan again when somebody comments.
- The decisions behind this are in the comments on TEMPER-163.
