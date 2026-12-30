# Minor findings, for the whole-branch review to decide

| # | Task | Where | Finding | Suggested fix | Decision |
|---|---|---|---|---|---|
| 1 | 1 | lib/guard/watcher.ts, test-runs.ts | Uncommon joined forms get through: `pnpm --recursive test`, `npm --workspaces test`, `npm run --if-present test`, `yarn workspace a exec vitest`, `go -C a test`, `cargo +nightly test`, `python3.12 -m pytest` | Add the three flags to SWITCHES, strip `exec` after `yarn workspace <name>`; leave the rest | |
| 2 | 1 | test/guard.test.mjs | `npm run temper` is now refused, and no test pins it | Add `npm run temper stop` beside the pnpm and yarn cases | |
| 3 | 1 | lib/team/briefs/engineer.md, "When you run" | "a failed land, CI run or merge conflict" is ambiguous | "a failed land, a failed CI run or a merge conflict", within the 500-word cap | |
| 4 | 2 | lib/team/core/background-ends.ts | It relies on Claude Code escaping `<` and `>` in a description, and nothing says so | A test with an escaped description, and one line that says why | |
| 5 | 2 | test/team-logged-commands.test.ts | A command moved to the background by itself is covered only by accident | Run one ending both with and without `run_in_background: true` | |
| 6 | 2 | lib/team/core/background-ends.ts, `endIn` | It returns a list of `Notification`; name and type don't match what it does | `reportedEnd`, returning `Notification \| null` | |
