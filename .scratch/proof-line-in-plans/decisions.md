# TEMPER-163: decisions from the grill (2026-12-31)

Confirmed by the user. The same decisions are in the comments on the card.

1. Every task in a plan has a `- Proof: <command>` line, or `- Proof: none` when it has `- Tests: none`.
2. temper refuses a plan, before any code is written, when a task has no such line or its command names none of the task's test files. The refusal says what to write instead.
3. The Tech lead is told this rule. Commands under "Done when" stay free.
4. When the command can't run the test, the Engineer corrects it, and the new one still names one of the task's test files. If it can't, it asks the Tech lead, with the command, the error and what it tried. The Tech lead finds the cause, corrects the plan and hands it back. If it can't, it asks the user. A test that runs and fails before the code is not such a case.
5. The ticket shows every test run: the command, the time and the result. temper writes the list from the session log, with secrets taken out. Runs that passed, failed, stopped early or don't count as proof are all in it.
6. A command is in that list when it starts a known test tool or test script, names one of the task's test files, is the plan's or the report's proof command, or is one of the repo's gates. This is the rule for now. Known gap: a test run hidden in another command, such as `docker compose run --rm e2e`, is missed unless one of these fits.
7. The Engineer may make the Docker runs its proof needs, for the task's own test file only: one before the code, one after the last edit, and again after a fix. The full Docker suite is left to the Check. This replaces "at most once" in the Engineer's brief.
8. No support for old plans. A half-built card whose plan lacks the line stops with a clear message that names the task.
9. Code comments follow the repo's style: short, plain, saying why and not what, and only where the code can't show it.
10. A failing test that shows the bug comes first. A role eval covers a Tech lead whose card has a test that runs only through `docker compose run`.
11. All of this is one pull request. What the card lists under "Not part of this" is out.
12. The list of test runs covers every role, with the role's name beside each run. The slow gates are run by the Check, and the Reviewer runs tests too.
13. The guard's hole for commands split over lines with a backslash is fixed in this pull request, not on a card of its own (the user, 2026-12-31).
