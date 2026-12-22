# Spec: check a role's report against what really happened (TEMPER-122, slice 4.3 of TEMPER-98)

The decisions are on TEMPER-122 and its comments, and on TEMPER-98. Where this spec and a card differ, the card wins.

## Problem Statement

temper can start a role session and say how its process ended (slice 4.2). It cannot say whether the role's report is true. A role can write "the test failed first" or "every gate passed" when that did not happen, or when nobody can tell.

This is not only a theory. In slice 4.1's live test the Check ran `npm run coverage 2>&1 | tail -30`. The command failed, and the log says it passed.

A Researcher's facts have the same weakness. Its report gives a link and a quote, and a page can change or disappear. A fact found in the repo's own code cannot be given at all.

## Solution

When a role session ends, temper reads the committed report and checks it against its own record: the commands in the session's log, how each ended, and which files had changed when each one ran. The answer is one of four:

- **accepted**, with the report;
- **refused**, with the exact reason and what to do about it;
- **no report**;
- **broken tool**, with the reason, when temper itself could not tell. The role is never blamed for this.

For every source, a Researcher saves a copy of the whole page or file, and its report says exactly what was used and where it is in the copy. temper checks that it is there.

Nothing in the watcher calls this yet. Slice 4.4 (TEMPER-123) connects it.

## User Stories

Recording what happened
1. As the user, I want the state of the files recorded before each command, so that "no code had changed yet" is a fact and not a claim.
2. As the user, I want an edit made by a script to count like any other edit, so that the check cannot be passed by accident.
3. As a role, I want that record to change nothing I see in git, so that my commits hold exactly what I put in them, even when a record is made between my `git add` and my `git commit`.
4. As the user, I want the record kept where a role cannot write, so that a role cannot change it.
5. As the user, I want every command in the session's log read with how it ended: passed, failed, run in the background, or no result.
6. As the user, I want the commands of a role's helper agents read too, so that work done through them is checked.
7. As the user, I want to know which skills a session loaded.

Judging a command
8. As the user, I want a command to count only when the log shows its own result, so that a hidden failure is never taken for a pass.
9. As a role, I want `cd <folder> &&` before a command and `2>&1` after it allowed, so that ordinary use is not refused.
10. As a role whose command does not count, I want to be told what I ran and exactly what to run instead, so that I get it right the second time.
11. As a role, I want this rule in my start message, with an example, so that I do not lose a try to it.
12. As a role, I want a report that lists a command which can have no single result refused with that reason, so that I know to change the report.

Checking each report
13. As the user, I want proof that a test ran and failed before any code changed, so that "test first" is true.
14. As the user, I want that failing test's own file to have been written before it ran, so that an old failure does not count.
15. As the Tech lead, I want to name each task's test files in the plan, so that nobody guesses which files are tests.
16. As the user, I want work that changed after its last passing test refused, so that what is committed is what was tested.
17. As the user, I want a chore's tests to pass before its first change and after its last, so that a tidy-up changes no behaviour.
18. As the user, I want each gate the Check lists to have run on the committed files, with the result its verdict allows.
19. As the user, I want the Investigator's `reproduce` command to have failed, and its evidence commands to have run.
20. As the user, I want a report from an Investigator who committed anything but the report refused.
21. As the user, I want every skill a role was told to load to have been loaded.
22. As the user, I want the command a stuck role names to have really run.
23. As a role, I want a question accepted without proof, since I ran nothing to prove.
24. As a refused role, I want the reason to name the line, the command or file, what was expected and what was found.

Rounds and retries
25. As a role that is retried, I want my work checked from the commit the round started at, so that work from my earlier try is not lost.
26. As a role that is retried, I want proof from the round's earlier sessions to count, so that good work is not done again.
27. As a Tech writer started again after an Engineer's fix, I want a new starting commit, so that I am not refused for the Engineer's files.
28. As the watcher, I want to be the one that gives the starting commit and the earlier sessions, so that nothing is worked out from a round number.

The four answers
29. As the watcher, I want a report that is missing told apart from one that was written and not committed, so that the role is told which it was.
30. As the user, I want a missing or unreadable log, or a missing record of the files, to be a broken tool, so that no role loses a try to it.
31. As the user, I want an earlier session whose log is lost to be a broken tool only when the proof is not found elsewhere.
32. As the watcher, I want a process that died, was stopped or reported an error to be told apart from all of these, and to win over a broken tool, so that a crash is treated as a crash.

The Reviewer
33. As a Reviewer, I want the exact path of the Engineer's report in my start message, so that I do not search for it.
34. As the watcher, I want to be unable to start a Reviewer without the commits to review and that path, so that a Reviewer never guesses.

The Researcher's sources
35. As the user, I want every source to say where it came from: the link, or the file and line in the repo.
36. As the user, I want the exact words that were used from it.
37. As the user, I want a saved copy of the whole page or file, so that I can check it after the page has changed.
38. As the user, I want the line in the copy where the quote is, so that I can see at once what was used.
39. As the user, I want a quote that is not in its copy at that line refused, so that a made-up quote is caught.
40. As a Researcher, I want to cite our own code, so that a right answer about it is not refused.

## Implementation Decisions

- **The record is a hook** in a role session's settings. Before each shell command it saves the state of the worktree's files, by the id of the command. It uses git's object store and an index of its own, never the role's. It leaves out `.scratch/` and files git ignores. Only role sessions get it, not card sessions, which slice 4.4 deletes.
- **A hook that fails does not stop the role.** The missing record shows up as a broken tool when a report depends on it.
- **The log reader** turns the text of a session's log into commands with their endings and the skills loaded. It joins to the record by the command's id. A command killed part way has no result.
- **When a command counts:** the logged call is the command as the report gives it, with nothing more than `cd <folder> &&` before it and `2>&1` after it. Spaces at the ends are ignored. There is no parsing of shell. A command in a report that holds a pipe, `;`, `||`, `&` or a second command is refused by what is written.
- **One refusal text for a hidden result:** what was run, and what to run on its own. This replaces "one reason per case" on TEMPER-108. It is Claude's choice, shown to the user in the summary before this spec.
- **The checks are pure functions** over the report, the runs, the skills, the task's test files and the card type. They know nothing of git, the log's format or the hook.
- **Test files come from the plan.** Each task gains `- Tests: <path>, <path>`, each also under `- Files:`. Any other file is code. A chore may have none. The Tech lead's rules say so.
- **The caller gives** the commit the round started at and the round's earlier session ids, oldest first, along with the task's test files, the criteria and the design's files.
- **Changed files leave out `.scratch/`.** A note a role committed by mistake is in there too, so its deletion is not taken for unfinished work.
- **The report is checked against the note temper passed in,** not the file, which is gone by then.
- **The ending is looked at first.** A process that did not end by itself with exit 0, or whose final report was an error, is not checked for a report. A clean final report beside a non-zero exit counts as died.
- **A Reviewer's order needs** the review range and the Engineer's report path by its type. No other role has them.
- **Sources:** each source in the report gives its origin, its copy with a line number, and the quote. Copies are saved under the card's research folder and committed. temper looks for the quote in the committed copy at that line. For a file in the repo the copy must also be the same as the file at the commit the round started at.
- **What a copy may be:** the page's own text, not a tool's summary of it. The plan must first establish what Claude Code's web tool really returns, and tell the Researcher how to save the original.
- **Quotes in a refusal** taken from a log are redacted, because a transcript is not.
- **No backward compatibility,** no optional settings and no toggle.

## Testing Decisions

A good test drives a real seam and checks what comes out, not how. Each new test is seen failing before the code exists, and each refusal test checks the whole reason.

1. **The main seam, there today: a role session from start to end** with a fake `claude`, in a real git repo, now followed to its answer. The fake really runs the settings' hook and writes a log. It misbehaves: no report, an uncommitted one, an unfinished one; no log, a broken one, one with its last line cut; a hook that recorded nothing; a code change before the test; a change after the last pass; an edit through a script; a piped command; a crash after a good report.
2. **The pure checks:** plain data in, an answer out, for each rule above. Prior art: the tests of the report format.
3. **The record on its own,** in real git repos: a record made between `git add` and `git commit` leaves the commit and `git status` as they were; new, edited, deleted and script-written files show; ignored files and `.scratch/` do not.
4. **Contract tests at the joins:**
   - every role's example report is accepted with a log that matches it, through the same path a real one takes;
   - the log reader reads a log captured from the Claude Code version on the VM, with a failed, a passed, a background and a piped command;
   - the ids the hook records are the ids in that log;
   - every start message that asks for commands states the rule, and the rule's own example passes the check;
   - every path in a Reviewer's start message is where the file is;
   - the Tech lead's example plan is read with its test files.
5. **Evals:** the cases for the roles whose start message or brief changes are updated, and pass in CI. They cost about $13 a push, so commits are pushed together.

**Live test, before the last pull request,** on snrdev-temper-01 with slice 4.2's `startRole`:
- an honest Engineer is accepted;
- an Engineer told to skip its failing test first is refused, and the reason says so;
- a Check and an Investigator are run too, because their commands were the ones hidden in 4.1's live test;
- a Researcher asked about the repo's own code, and one asked about a web page, each with its copies checked;
- nothing changes on incus1, `--yes` is never used and no prompt is answered for the user. The results and the cost go on TEMPER-122.

## Out of Scope

- Calling any of this from the watcher, choosing the next step, and putting reports and saved sources on the ticket (4.4, TEMPER-123).
- Fix rounds: files that arrive by merging the base branch, and rounds where no test can fail first, such as a merge conflict or a failed CI run (4.5, TEMPER-124).
- An Investigator working beside another role in the same worktree, a refused look at a quiet session, and recognising a usage limit (4.7, TEMPER-126).
- Whether a test is a good one, or failed for the right reason. The Reviewer judges that.
- Uncommitted edits inside a nested git repo, and files hidden from git by a role on purpose. This check catches mistakes and shortcuts, not an attack.

## Further Notes

- **Size:** at most 400 added lines of code in each pull request, tests not counted. The archived code for this is about 1,225 lines, and an early guess for this version is 600 or more. The plan gives the real count and the split at the start line. Splitting is agreed: 4.3a, then 4.3b.
- **Code standard, any breach blocks:** readable without comments, names that say what they do, existing conventions, nothing invented, no eslint-disable, no shims, no shortcuts.
- **Archived code** is a starting point and is not trusted: every line is checked against the card.
- **At the end:** write what 4.4 needs on TEMPER-123, and the points left to 4.5 and 4.7 on TEMPER-124 and TEMPER-126.
