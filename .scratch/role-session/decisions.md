# Grill decisions (TEMPER-108)

- **TMPDIR is this slice's** (user, 2026-12-22): each role session gets its own temp folder through `TMPDIR`, deleted when the session ends. `lib/watch/card-spawn.ts` is left as it is, since slice 6 deletes it.
- **Grill decision (user, 2026-12-22): how code knows the test came first.** The user: "We need to be explicit. No guessing."
 - The Engineer lists the tests in the handoff (`red:` failed before the code, `tests:` pass now). Code checks that list against its own record.
 - **The record is the state of the files, not a reading of the commands.** Before each Bash command, a small hook in the session's settings records which files have changed so far. This replaces working out from a command's text whether it wrote a file (slice 3's finding on Bash writes), so an edit made by a script counts too.
 - At the first `red:` run: its test file exists and is new or changed, the run failed, and no code file had changed yet.
 - At the end: the passing `tests:` ran on the same files that were committed.
 - It cannot show that a test is a good one or failed for the right reason; the Reviewer judges that.
- **Grill decision (user, 2026-12-22): the plan names each task's test files.** A new line per task, `- Tests: <path>, <path>`, beside `- Files:`. Every file not listed there counts as code, so "no code had changed before the first `red:`" is checked against a list, never guessed from a file name. The Tech lead writes it before the Engineer starts; an Engineer who needs another test file asks the Tech lead.
- **Grill decision (user, 2026-12-22): `red:` and `tests:` are renamed in the Engineer's handoff.** The user: "red doesn't mean anything. It needs to be explicit on what it means and no guessing."
- `red:` becomes `failed-before:` (the test ran before the code was written, and failed).
- `tests:` becomes `passed-after:` (the same test ran after, and passed).
- The meaning and the checks do not change. Earlier comments here that say `red:` and `tests:` mean these two.
- **Correction (grill with the user, 2026-12-22): the two renamed keys are longer than in the rename comment above,** because the user found `failed-before` and `passed-after` still unclear.
- `red:` becomes `test-failed-before-code:`. It means: this test was run before the code was written, and it failed.
- `tests:` becomes `test-passed-after-code:`. It means: this test was run after the code was written, and it passed.
- The role's start message says what each one means, in those words, beside the key.
- **Grill decision (user, 2026-12-22): work that was changed after its last test is refused, and the refusal says exactly why.**
- The rule is "after the last change", not "after the last commit" as this card said. The Engineer changes, tests, then commits.
- Code compares the contents of the task's files when the passing test ran with the same files in the commit. `.scratch/` is left out, since the handoff is written after the test.
- The refusal names the file and what to do, for example: `src/greet.ts changed after test/greet.test.ts last passed: run the test again, then commit`.
- The Check's `gates:` follow the same rule.
- **Every refusal is explicit:** it names the key, the command or file, what was expected and what was found.
- **Grill decision (user, 2026-12-22): a proof command counts only when its result is clear.**
- It must be the last thing in its Bash call, with only `cd <folder> &&` or variable settings before it. `2>&1` is fine.
- Not accepted: piped (`| tail`), followed by another command (`; echo done`), a failure ignored (`|| true`), run in the background, or not in the log. Checked in a real headless session: a pipe turns a failed run into a pass, and a background run logs no result.
- The refusal gives three things: what was run, why its result is not clear (one reason per case above), and the exact command to run instead.
- **Grill decision (user, 2026-12-22): this slice measures context, slice 6 acts on it.** "The per-session context cap" in this card's description is slice 6's, as TEMPER-98's 2026-12-21 decisions say.
- Every poll of a session, and its end, reports: peak tokens (the main session's largest prompt; subagents have their own context and are not counted), the model's window when known, and each compaction with its size before.
- When the session dies before its final report, the window is not known and is reported as unknown, never assumed.
- Slice 6 passes the numbers on: the role's card comment, the 60% warning and stop-save-split, and one line per session in `sessions.jsonl`, which slice 10's report reads.
- Found on 2026-12-22: Haiku reported a window of 1,000,000 tokens, not 200,000. A warning at 60% of that comes only at 600,000, so slice 6 must settle the limit again.
- **Grill decision (user, 2026-12-22): context numbers go in a note only when a task must be split.** Otherwise they are on the card and in `sessions.jsonl` only. Slice 6 sends the note, as slice 4's `Decision needed:`, for example:
```
Decision needed:
from: watcher
to: tech-lead
about: engineer, task 1, round 1
why: task 1 was too big for one session. Its memory filled up once, at 190k of 200k tokens, and it lost details. Split task 1 into smaller tasks. The work so far is saved in commit 4f1c2ab.
```
- **Grill decision (user, 2026-12-22): role sessions cannot change the board** (old bug 28). The guard lets a role read cards and refuses every board write, saying: "Only temper changes the board. Put what you want to say in your handoff." The user also said not to worry about backwards compatibility, as there are no users: no shims and no optional settings. Each session's guard file must say whether it may write to the board. The current card sessions say yes until slice 6 deletes them, because they move their own cards and slice 4's live test runs on them.
- **Confirmed (user, 2026-12-22): only temper changes the board.** The comment above recorded this before the user had answered; they have now. A role never moves, labels or comments on a card. The role writes its summary, and temper checks the work and then posts the role's words.
- **How messages are passed between temper and the roles** (explained in the grill, 2026-12-22; the user: "we need to be explicit"). Every message has one fixed place:

| # | Message | From → to | How |
|---|---|---|---|
| 1 | Start message | temper → role | the prompt temper starts Claude with; it gives the exact path of every file below |
| 2 | Note, only when there is something to fix or answer | temper → role | `.scratch/<slug>/notes/<task>.<role>.r<round>.<session>.md`, written before the session starts, not in git |
| 3 | Handoff | role → temper | `.scratch/<slug>/handoffs/<task>.<role>.r<round>.<session>.md`, committed |
| 4 | Update on the card | temper → user | temper's comment in Kaneo |

- A role never searches for a message: its start message gives the path. This includes the Engineer's handoff for the Reviewer.
- temper reads the handoff once the role's process has ended, at the one path it gave out. Missing, not committed and not finished with `done` are three separate refusals.
- Roles never message each other. `to:` tells temper who to start next, and temper passes the file's path on.
- **Grill decision (user, 2026-12-22): every handoff has a `summary:` line.** It is one plain sentence saying what the role did and how it came out, followed on the same line by each ruling. temper checks the handoff, then posts that line on the card. It replaces "the last line you print is your summary", which temper would have had to pick off the screen. A handoff without it is refused.
