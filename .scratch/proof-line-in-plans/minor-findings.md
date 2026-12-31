# Minor findings, for the whole-branch review to decide

| # | Task | Where | Finding | Decision |
|---|---|---|---|---|
| 1 | 1 | `lib/team/core/decisions/walk-the-reports.ts:73` | Without PROGRESS, an accepted old plan followed at once by an Architect's report counts as not accepted. Nothing on the branch tells the two apart (ruling 11). | leave: one extra look on a rare card |
| 2 | 1 | `lib/team/core/decisions/branch-texts.ts:51-55` | `planAt` reads the plan twice. Read it once, and share the wording with `readFrom`. | fix |
| 3 | 1 | `test/team-restored-card.test.mjs:396` | Four new tests took 11 to 45 seconds each on a busy Mac. Look at their time in CI. | leave: the slowest CI job takes 206 s |
| 4 | 2 | `lib/team/briefs/engineer.md:25` | "so that one run shows each fail" doesn't fit a chore, whose tests pass before the first edit. The chore's own rules say it plainly. | leave: the chore's own rules say it plainly |
| 5 | 3 | `lib/test-commands.ts:149-151` | `OWN_COMMANDS` lacks some commands of the package managers, so `pnpm run setup` equals `pnpm setup`, `npm run rebuild` equals `npm rebuild`, and `yarn run check` equals `yarn check`. Check the names against the docs. | leave: one extra line, and only for a script that is a gate or proof itself |
| 6 | 3 | `lib/team/core/test-runs.ts:55-59` | `withoutFolders` also puts the words in one spelling, so its name says less than it does. | fix |
| 7 | 3 | `lib/team/core/test-runs.ts:78` | `node -r ./setup.js --check <test file>` is listed, as the flag's value is taken for the script. Rare. | leave: one extra line, rare |
| 8 | 4 | `lib/team/core/test-runs.ts:57` | the bare `catch {}` in `followEach` also takes a real fault of temper for a command that can't be read, and its reason is lost. Rethrow what isn't a `RangeError`, and word the outer catch in `session-test-runs.ts` for it. | leave: rethrowing would let one command hide the session's other runs |
| 9 | 4 | `lib/team/quiet-look.ts` | no test covers the `tasks:` argument of a look. | fix |
| 10 | 5 | `lib/guard/shell.ts:17` with `:172` | arithmetic with `>` and something outside `PLAIN_ARITHMETIC` (`$#`, `${x:-0}`, `${#a[@]}`, a real line break) is refused as a file write when the folder is the clone; it was allowed before. | leave: it only refuses, and only for the clone |
| 11 | 5 | `lib/guard/shell.ts:17` | `echo $((⏎ n << 3⏎))` over real lines is refused as a heredoc; it was allowed before. Rare. | leave: rarer still |
| 12 | 5 | `lib/guard/shell.ts:165` | the comment "When in doubt it is null" is hard to follow. | fix |
