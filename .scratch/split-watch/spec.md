# TEMPER-105 — split lib/watch.ts into lib/watch/*, plus lint caps

**Requirement:** behaviour is exactly unchanged. Every existing test passes unchanged after each move; the baseline (`baseline.md`) is the proof.

## Target shape

- `lib/watch.ts` — the entry: `runWatcher` and its own helpers (back-off, refuse, stop reason, key renewal). Exports only `runWatcher`.
- `lib/watch/settings.ts` — watch.json: defaults, `KNOWN_SETTINGS`, `readWatchSettings`, `AutoUpdate`, `isAutoUpdate`.
- `lib/watch/refusals.ts` — `WatchRefused`, `ClaudeMissing`, `VersionChanged`, `MacosRefused`, `resolveClaude`, `UNSANDBOXED_WARNING`.
- `lib/watch/options.ts` — `WatchOptions`, `Options`, `Ctx`, `Memo` and the other shared types; `resolveOptions`, `memoOf`.
- `lib/watch/keys.ts` — the bot's keys and GitHub token redaction.
- `lib/watch/status.ts` — `StatusFile`, `CurrentCard`, status.json writing, json helpers.
- `lib/watch/card-state.ts` — per-card and per-board state, budgets, fix rounds, Blocking, assignment, time entries.
- `lib/watch/boards.ts` — clones, mirrors, bot rights, opening boards, project branches, bases.
- `lib/watch/landing.ts` — PR upkeep, landing, project PRs.
- `lib/watch/follow-ups.ts` — Done-card follow-ups, roll-ups, Initiative blocks and resumes.
- `lib/watch/card-spawn.ts` — a card session's files, `claudeArgs`, `onVm`, `startCard`, `supervise`.
- `lib/watch/card-session.ts` — transcripts, session log, readable record, quiet line, session comment.
- `lib/watch/card-run.ts` — `runCard`, `wrapUp`, `verdict`, `sessionOutcome`, moves.
- `lib/watch/cycle.ts` — `buildOne`, `cycle`, `runCycle`, pause and version checks.
- `test/watch.test.mjs` split into `test/watch-<area>.test.mjs` by the same areas, with the shared fixture in a helper that the test glob doesn't run. Test bodies unchanged.

Names are a starting point: a file over 400 lines splits further, recorded as a ruling.

## Lint caps

ESLint, for `lib/team/**`, `lib/watch/**`, `lib/watch.ts`, `lib/watchdog/**`: `max-lines` 400, `max-lines-per-function` 60, `complexity` 12. Pure-core rule: `lib/team/core/**` may not import `node:*`, `lib/board.ts`, `lib/kaneo.ts`, `lib/session.ts` or the git helpers; proved by a lint test (a fixture core file importing node:fs and lib/board.ts is refused, a clean one passes).

## The seam and the order

1. Move-only commits, one module at a time, leaves first (settings, refusals, options/types, status, keys, card-state, boards, landing, follow-ups, card-session, card-spawn, card-run, cycle), callers repointed in the same commit. Gates green after each.
2. Split the tests by area (bodies unchanged).
3. Reshape, each its own commit with the baseline green: `readWatchSettings`, `resolveOptions`, `startKeys`, `openBoards`, `upkeepAll`, `landAll`, `followUps`, `runWatcher`.
4. Lint caps; `runCard`, `supervise`, `verdict`, `sessionOutcome` (deleted by slice 6) go in `eslint-suppressions.json` via `--suppress-rule`. No eslint-disable comments.
5. Pure-core rule and its lint test.

If the reshape takes the slice past ~400 lines of code, stop and tell the user to split it.

## Out of scope

- The `Spawn`/`claudeArgs` seam (slice 6 replaces card spawning).
- Slice 1's review notes (watch.json read twice, `isWatchWrong`, `settingsCheck`'s prefix).
- Any behaviour change.

## Standard (user, 2026-12-21; any breach is a blocking review finding)

- A function is understandable from its code, not its comments; names say what they do.
- Follow the language's, framework's and tools' conventions; invent none.
- One job per file and function, clear boundaries.
- No eslint-disable comments, no shims, no shortcuts. What can't be done properly here stops the slice.
