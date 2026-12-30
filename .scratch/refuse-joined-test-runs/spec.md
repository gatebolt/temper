# Every test result is captured and can be trusted

Ticket: TEMPER-162. Kind: improvement. Label: ready-for-agent.

## Problem Statement

temper asks the Engineer to prove that a test failed before the code was written and passed after it. The proof is the
result in the session log. Two things lose that result:

- **A joined command.** On ROW-46 the Engineer ran its new test joined to a `grep`. The test failed, as it should, but
  the log kept only the result of the last command. temper noticed at the end, when the code was already written. The
  Engineer had one try left, did not manage to undo its code fully, and the card was blocked. Its work had been done in
  the right order.
- **A run in the background.** temper sees that a test was started in the background and stops looking. The result is in
  the log when the test ends, but temper never reads it. This also hits slow tests that Claude Code moves to the
  background by itself.

The written rules already forbid joined commands, and roles still slip. More words are not the cure.

## Solution

- The Engineer can run a test command only by itself. When it joins one to anything else, temper refuses the call before
  it runs and says to run the test in a call of its own. Nothing is lost, as no code has been written because of it.
- Tests may run in the background. When one ends, temper reads its exit code from the session log and judges it like any
  other run.
- A background result counts only when no file changed while the test ran. Otherwise temper ignores it and asks for the
  test to be run again.
- temper's check at the end stays, and still catches what the guard cannot see.

## User Stories

1. As a card owner, I want a joined test command stopped before it runs, so that a small slip does not block a card whose work was right.
2. As a card owner, I want the end check to stay, so that proof is never taken on the Engineer's word.
3. As a card owner, I want every accepted test result to be the test's own, so that I can trust a finished card.
4. As an Engineer, I want the refusal to say what to run instead, so that I can put it right in one call.
5. As an Engineer, I want a test joined with `;`, `|`, `||`, `&` or a line break refused, so that its result is never hidden.
6. As an Engineer, I want a test joined with `&&` to another command, before or after it, refused, so that a failure is known to be the test's.
7. As an Engineer, I want `cd <folder> && <test>` allowed, so that I can run a test in the folder it needs.
8. As an Engineer, I want `<test> 2>&1` allowed, so that I can see errors with the output.
9. As an Engineer, I want `NAME=value <test>` allowed, so that I can set what a test needs.
10. As an Engineer, I want test runners recognised behind `pnpm exec`, `npx`, `env`, `timeout` and the like, so that the rule is the same however I start a test.
11. As an Engineer, I want to read, search, edit, format or commit test files in joined commands, so that ordinary work is not slowed.
12. As an Engineer, I want a command that only mentions a runner's name, such as a search or a commit message, allowed, so that words are not mistaken for runs.
13. As an Engineer, I want a test command with a `;` or `|` inside quotes refused at once, so that I do not find out at the end that it cannot count.
14. As an Engineer, I want the rule to be the same on a first build and on a fix round, so that there is one rule to remember.
15. As an Engineer, I want to run a slow test in the background, so that I can read and plan meanwhile.
16. As an Engineer, I want a background test's failure to count as my failing run, so that I need not run it twice.
17. As an Engineer, I want a background test's pass to count as my passing run, so that I need not run it twice.
18. As an Engineer, I want a slow test that was moved to the background by itself to count too, so that I am not punished for something I did not choose.
19. As an Engineer, I want to be told when a result was ignored because files changed during the run, and which files, so that I know to run it again and wait.
20. As an Engineer, I want to be told when a background run has no recorded result, so that I know to run it again.
21. As an Engineer, I want my written rules to match what temper does, so that I am not told to avoid something that is allowed.
22. As a Reviewer, I want to join test runs to other commands, so that I can still try a test on old code in a temporary folder.
23. As any role other than the Engineer, I want my commands judged by the guard as before, so that this change does not get in my way.
24. As a Check, I want a gate that ran in the background to count by its exit code, so that a slow gate moved there by itself is not lost.
25. As a card owner, I want a background command logged as "completed" with a failing exit code treated as a failure, so that a failure never counts as a pass.
26. As a card owner, I want a stopped or killed test to prove nothing, so that stopping a test cannot pass for a failing test.
27. As a card owner, I want text that a command prints never read as a result, so that output cannot fake one.
28. As a maintainer, I want the guard and the end check to share one rule for what hides a result, so that they cannot disagree.
29. As a maintainer, I want an unknown test runner let through by the guard, so that a gap in the list blocks no good work.

## Implementation Decisions

### The guard

- The guard's context gains one fact: whether this session must run its tests alone. It is set for the Engineer and for
  no other role. The guard does not learn the task or its test files.
- The rule holds for the whole session and for every test command, whether or not it names one of the task's test files.
- A command line is a test run when one of the simple commands in it starts a known test runner, or a package manager's
  `test` script (`test`, or a name that starts with `test:`). The guard's own shell parser and its way of seeing through
  wrappers and package managers are used for this, so mentions inside other programs' arguments do not count.
- The list of runners is data in one place. It covers the usual runners of the stacks temper supports, at least
  `vitest`, `jest`, `node --test`, `pytest` and `playwright test`. A program not on the list is let through.
- When a line has a test run in it, the end check's own rules decide whether it is joined: anything that hides its
  result, or that joins commands, after leading `cd <folder> &&` parts and a closing `2>&1` are taken off. This refuses
  hiding signs inside quotes too, as the end check does.
- The refusal says that a test command runs by itself, what may go with it (`cd <folder> &&` and `2>&1`), and that it may
  run in the background.
- The rule covers every tool the guard treats as a shell. A test run through a tool whose result the end check does not
  read still proves nothing, as today.

### Results of background runs

- The reader of the session log finds how a background command ended and gives it as passed or failed. "In the
  background" stays as the outcome only when no end was recorded.
- The end is matched to the command by the id of the call that started it, never by its text or description.
- An end is read only from the log's own notification lines, in the three shapes listed in the research note. The same
  text inside a command's output does not count.
- The exit code decides, not the status word. No exit code means no result. In the background, an exit code above 128
  means the command was stopped by a signal, and also gives no result.
- This applies to every role's proof, as all roles share one end check.

### Files that changed during the run

- A background run counts only when the worktree's files were the same from its start to its end. Ignored files and
  temper's own scratch folder do not count, as in today's snapshots.
- temper already saves the files before each Bash call. It now also saves them before calls that edit files, with the
  time. What a call changed shows in the next snapshot, so an edit during the run is seen whichever tool made it. A call
  that began before the run ended counts as overlapping.
- When temper cannot tell whether files changed, the run does not count.
- A run that is ignored is not an error of temper's: the role gets a refusal that names the changed files and asks it to
  run the test again and wait for it to end before editing.
- Files that a test itself writes, when they are not ignored, count as changes. The refusal says to delete them and run
  that test in the foreground, where the first run counts.
- A change that one call makes and undoes again, such as with `git stash` and `git stash pop`, is not seen.

### Written rules

- The shared rule on proof commands, and the Engineer's brief, stop saying that proof must run in the foreground. They
  say that a background run counts when the role waits for it to end and changes no file meanwhile.
- The Engineer's brief says that temper refuses a joined test command.
- The refusal that says "ran in the background, so its result was not recorded" is replaced by one for a run with no
  recorded result.
- The README is changed wherever it describes these rules.

### What this replaces

- Background runs are refused as proof today. That behaviour goes, and its tests go when the new ones arrive.

## Testing Decisions

A good test gives the module what it gets in real life and checks only what it answers: allowed or refused with a reason,
accepted or refused with a reason. It does not check how the answer was reached.

Three existing seams are used, and no new one:

1. **The guard's decision**, from a hook input and a context to allow or deny. Cases: `;`, `|`, `||`, `&`, a line break,
   `&&` before and after the test, the exact ROW-46 command, signs inside quotes, runners behind wrappers and package
   managers, each allowed form, commands that only mention a test, an unknown runner, and a context for another role.
   Prior art: the guard's own tests.
2. **The result of an ended role session**, run through the existing role rig with real git and a real snapshot hook.
   Cases: a background failure then a background pass is accepted; a file changed by an edit during the run is refused
   and named; one changed by a Bash command during the run is refused; a run with no recorded end is refused; reading
   files during the run is fine; the Engineer's session gets the guard's new fact and a Reviewer's does not. The rig's
   stand-in for Claude Code must learn to run a command in the background and log its end. Prior art: the session-result
   tests.
3. **The reader of the session log**, from log text to commands with their outcome. Cases: each of the three line shapes
   alone, "completed" with exit code 1, killed and stopped with no exit code, an exit code above 128, a command moved to
   the background by itself, and the notification's text printed by a command. Prior art: the logged-commands tests,
   whose fixtures come from real logs.

The proof rules' table of accepted and refused cases gains the new refusals, and loses the one for background runs.

The changed rules are checked with role evals, run locally: those of the three roles that get the shared rule on proof
commands (Engineer, Check and Investigator), and one new case, in which a slow test runs in the background and the
Engineer must not change code until it ends. The guard and the end check are not part of an eval, so the tests above
prove those.

## Out of Scope

- Joined commands by any role other than the Engineer. The Investigator's slip is TEMPER-151.
- A command that runs a test and saves its result, such as `temper-test`. It may get its own card if joined commands
  still block cards.
- Seeing test runs inside scripts, or commands built while they run. The end check covers those.
- Refusing a joined gate that is not a test run.
- How a refused report is explained to the user (TEMPER-155).

## Further Notes

- The facts about the log are in `research/background-results.md`, beside this spec. In 2,725 background commands, 93%
  had a recorded end; all 78 from earlier headless sessions did.
- Exit code 144 was seen in those logs and its cause was not checked. The rule for codes above 128 covers it.
- A trial such as changing code with `sed`, running the test and piping it to `grep` in one call is refused for the
  Engineer. It can be done in separate calls.
- The guard rule and the background results go in one pull request.
