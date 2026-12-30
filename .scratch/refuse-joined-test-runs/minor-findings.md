# Minor findings, for the whole-branch review to decide

| # | Task | Where | Finding | Suggested fix | Decision |
|---|---|---|---|---|---|
| 1 | 1 | lib/guard/watcher.ts, test-runs.ts | Uncommon joined forms get through: `pnpm --recursive test`, `npm --workspaces test`, `npm run --if-present test`, `yarn workspace a exec vitest`, `go -C a test`, `cargo +nightly test`, `python3.12 -m pytest` | Add the three flags to SWITCHES, strip `exec` after `yarn workspace <name>`; leave the rest | Fix the three flags; the end check catches the rest |
| 2 | 1 | test/guard.test.mjs | `npm run temper` is now refused, and no test pins it | Add `npm run temper stop` beside the pnpm and yarn cases | Fix |
| 3 | 1 | lib/team/briefs/engineer.md, "When you run" | "a failed land, CI run or merge conflict" is ambiguous | "a failed land, a failed CI run or a merge conflict", within the 500-word cap | Fixed in task 4 |
| 4 | 2 | lib/team/core/background-ends.ts | It relies on Claude Code escaping `<` and `>` in a description, and nothing says so | A test with an escaped description, and one line that says why | Fix |
| 5 | 2 | test/team-logged-commands.test.ts | A command moved to the background by itself is covered only by accident | Run one ending both with and without `run_in_background: true` | Fix |
| 6 | 2 | lib/team/core/background-ends.ts, `endIn` | It returns a list of `Notification`; name and type don't match what it does | `reportedEnd`, returning `Notification \| null` | Fix |
| 7 | 3 | lib/settings.ts, snapshot matcher | It leaves out `Monitor` and `PowerShell`, which run shell commands too, so an edit undone through one of them is not seen | Add both to the matcher and its test | Fix |
| 8 | 3 | lib/team/core/proof-refusals.ts | A test that writes hundreds of files puts every name in the refusal | Name the first few, then "and N more" | Fix: first five, then "and N more" |
| 9 | 3 | test/team-background-proof.test.mjs | No end-to-end case reaches "cannot tell" | A background run whose own snapshot has a `problem` | Fix as a unit test |
| 10 | 3 | test/helpers/fake-claude.mjs | Ends are stamped when awaited, so no end-to-end case edits after the end and before the await | Record the time at exit and add that case | Leave: the unit table covers it |
| 11 | 4 | evals/engineer-slow-test | An edit sent in the same message as the background test could land before the first reading, and pass | Leave it: the unit and end-to-end tests cover that case | Leave: unit and end-to-end tests cover it |
| 12 | 4 | evals/engineer-slow-test/graders/test-ran-in-background.md | It accepts a background test piped to `tail`, which temper refuses | Let the pattern take no joined command | Fix |
