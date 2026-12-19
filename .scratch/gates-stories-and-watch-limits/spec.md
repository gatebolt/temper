# Spec: gates and Docker cards as Stories, a busy session counts as progress, and settable watcher limits

Card: TEMPER-82 on the TEMPER Kaneo board. Decisions 1–6 are in the card's "Grill record"; 7–13 are in its comments and in `decisions.md` beside this spec.

## Problem Statement

On the rowember board, the watcher killed ROW-45, the new app's gates card, as "stalled" while its session was working hard: a command every few seconds for 20 minutes, but no commit and no progress line after its first step. Three things in temper let that happen, and a fourth makes it hard to learn from:

- `/temper:project` makes a new app's gates card, and an existing repo's Docker card, a **Chore**. A Chore is built with the refactor process (baseline, then reshape), which has no written plan and no per-step progress rule. Both cards add new code, and temper's own rule says new work is never a Chore.
- The watcher counts only commits, card moves and progress lines as progress. It throws away every other event the session streams, so a busy session looks the same as a hung one.
- The stall time (20 minutes, fixed in code) and the cost ceiling ($25, set only by editing `watch.json`) are guesses. The user wants to switch both off and collect data on how long and how much cards really take before choosing limits.
- That data is scattered and incomplete. A session the watcher stops records "tokens unknown, cost unknown". Figures appear only in card comments and time entries, never per model, and never in one place the user can read together.

## Solution

- `/temper:project` makes the gates card and the Docker card **Stories**, built test-first from a written plan with a progress line, a commit and a review per task. "Record the design" stays a Chore on its docs-only route.
- The watcher treats **every event** the card session streams (each command, result or message) as progress. A session that is working is never stopped as stalled.
- A new VM command, **`temper limits`**, shows and sets the stall time (in minutes) and the per-card cost limit (in US dollars). Both are **off by default**. `temper status` shows them, and the README documents the command.
- Every card session records its **tokens per model**. A session that ends takes them from its final result. A session the watcher stops takes them from its transcript files, subagents included, and its cost stays "unknown". temper keeps no price list.
- The watcher writes one line per session to a **session log**, `sessions.jsonl`, beside `events.log`. **`temper logs --sessions [TICKET]`** shows it as readable rows and follows new ones, the same way `temper logs` shows events.

## User Stories

### Card types from /temper:project

1. As a user starting a new app with `/temper:project`, I want its gates card to be a Story, so that it is built test-first from a written plan with one committed, reviewed step at a time.
2. As a user adding to an existing repo without a compose file, I want the Docker card `/temper:project` adds to be a Story, so that new infrastructure code is not run through the refactor process.
3. As a user, I want "Record the design" to stay a Chore, so that its docs-only route, which works, is unchanged.
4. As a user reading `commands/project.md`, the skills or the README, I want every place that names the gates card or the Docker card to call it a Story, so that no text tells a session to make it a Chore.
5. As a user, I want the gates Story and the Docker Story still linked as blockers of every feature epic, so that no feature card starts before they are Done.
6. As a user whose app runs no service, I want the gates Story to still add no compose file and no `e2e` service under a `No Docker` Constraint, so that the change of type changes nothing else.
7. As a user, I want the gates Story to still pick its lint, format and type tools as `temper:standards` does, so that the change of type changes nothing else.

### Progress and the stall check

8. As a user, I want any event the card session streams to count as progress, so that a session running commands, reading results or writing messages is never killed as stalled.
9. As a user, I want progress lines to keep doing what they do today (the posted line, the status phase, fix-round counting), so that only the stall clock changes.
10. As a user, I want commits and card moves to still count as progress, so that nothing that counted before stops counting.
11. As a user with a stall time set, I want a session that streams nothing for that long to still be stopped, so that a truly hung session is caught and the stall check can't be silently disabled.
12. As a user with the stall time off, I want the watcher to keep checking a running session every 30 seconds, so that key swaps, the card's end state and the cost check still run and the loop never spins.
13. As a user with the stall time off, I want a hung session to hold the watcher until I run `temper stop`, so that the trade-off I accepted is the only cost of switching it off.
14. As a card session, I want `skills/card/SKILL.md`'s Budgets text to say what the watcher really does: no stall limit unless one is set with `temper limits stall`, and any streamed event counts as progress.
15. As a user reading the README's Budgets section, I want it to describe the same rules, with `temper limits` as the way to set them.

### temper limits

16. As a VM operator, I want `temper limits` with no argument to show both limits, such as `Stall: off. Cost per card: off.` or `Stall: 30 min. Cost per card: $40.00.`, so that I can see what is set.
17. As a VM operator, I want `temper limits stall <minutes>` to set the stall time, so that a session silent that long is stopped.
18. As a VM operator, I want `temper limits stall off` to remove the stall time.
19. As a VM operator, I want `temper limits cost <dollars>` to set the per-card cost limit, summed over the card's sessions as today.
20. As a VM operator, I want `temper limits cost off` to remove the cost limit, so that a card is never blocked for cost.
21. As a VM operator, I want a bad value refused with a clear message and nothing changed (a stall of `-5` or `2.5`; a cost of `abc` or `-1`), so that I can't set a limit that breaks the watcher.
21a. As a VM operator, I want a limit of `0` (stall or cost) refused with a message pointing to `off`, so that a `$40` the shell turned into `0` doesn't set a limit that blocks every card.
22. As a VM operator, I want a hand-edited `watch.json` with a bad `stallMinutes` or `cardCostLimitUsd` refused with a message naming the key and what it must be, so that a typo isn't silently ignored or taken as 0.
23. As a VM operator, I want setting a limit to keep every other setting in `watch.json`, so that boards, sandbox and auto-update are untouched.
24. As a VM operator, I want a new limit to take effect from the next card, with no restart, and the command to say so, so that the card being built isn't cut off.
25. As a VM operator, I want setting a limit to the value it already has to say so and change nothing.
26. As a VM operator, I want `temper limits` refused when `watch.json` is a link or can't be read, with nothing changed, as the other setting commands do.
27. As a VM operator, I want each change logged as an event (such as `limits: stall 30 min — set by temper limits stall 30`), so that `temper logs` shows when limits changed.
28. As a VM operator upgrading temper, I want a `watch.json` that already sets `cardCostLimitUsd` to keep that limit, so that the upgrade doesn't drop a limit I chose.
29. As a VM operator upgrading temper whose `watch.json` sets no cost limit, I want the cost limit to be off, as decided, rather than $25.
30. As a VM operator, I want `temper limits --help` and the command list in `temper help` to describe it like the other setting commands.
31. As a VM operator, I want `temper status` to show both limits, as it shows the boards, auto-update and the sandbox, with how to change them.
32. As a reader of the README, I want its VM command list to document `temper limits` and its settings table to list `stallMinutes`.

### Tokens per model

33. As a user, I want every session's tokens recorded per model, so that I can work out cost later at any price.
34. As a user, I want a session that ends normally to take its per-model tokens from its final result, with its cost as reported today.
35. As a user, I want a session the watcher stops (stalled, over budget, stopped) to have its per-model tokens read from its transcript files, so that its tokens are no longer "unknown".
36. As a user, I want subagents' work (reviewers, task agents) counted in those tokens, so that the figures aren't short.
37. As a user, I want each reply counted once, by its message id and its last copy, so that a reply split into several streamed chunks isn't counted several times.
38. As a user, I want a stopped session's cost to stay "unknown", so that no stale price list makes up a figure.
39. As a user, I want a session whose transcripts can't be found (such as under the Incus sandbox) to keep its tokens "unknown", so that nothing under-counts silently.
40. As a user, I want the card's session comment and time entry to keep their totals, now also filled in for a stopped session, so that the card's `## Time and cost` table adds up what is known.
41. As a user, I want the watcher's kept copy of a session's transcript to include its subagents' transcripts, so that the whole session can be read later.

### Session log

42. As a user, I want one JSON line per card session in `~/.local/state/temper-watch/sessions.jsonl`, so that all sessions' figures can be read together, not only from card comments.
43. As a user, I want each line to carry `at`, `repo`, `ticket`, `type`, `session`, `temper`, `minutes`, `outcome`, `tokens` per model (`in`, `out`) and `costUsd` (null when unknown).
44. As a user, I want `outcome` to use the words the session comment uses (stalled, over budget, stopped, crashed, ready to land, Done, Blocked — …), so that the two agree.
45. As a user, I want `sessions.jsonl` to follow exactly the rules of `events.log`: the same folder, a known state file, never rotated, deleted by `temper uninstall` (and later by `temper reset`, TEMPER-81).
46. As a user, I want `temper logs --sessions` to show one readable row per session: date and time, ticket, type, minutes, outcome, tokens per model, and cost or "unknown".
47. As a user, I want `temper logs --sessions ROW-45` to show only that card's sessions, the same way `temper logs ROW-45` filters events.
48. As a user, I want `temper logs --sessions` to show the recent rows and then follow new ones until Ctrl-C, and `--no-follow` to stop after the last row, so that the two logs behave the same.
49. As a user, I want a line in `sessions.jsonl` that can't be read skipped with a note rather than ending the command.
50. As a user with no sessions yet, I want `temper logs --sessions` to say so plainly.
51. As a user, I want the README's VM command list and its files table to document `temper logs --sessions` and `sessions.jsonl`.

## Implementation Decisions

### Card types
- In `/temper:project`, the gates card and the Docker card are created with type `story` and filled with the Story contents (user-story line, acceptance criteria, Out of scope, Constraints, task checklist, Decisions, …). Every sentence that calls either a Chore says Story. "Record the design" and the wide-refactor Chores are unchanged.
- `skills/kinds`, `skills/card` and the README follow wherever they name these cards. The card skill needs no new path: a Story already takes the plan-and-tasks route.

### Progress
- The stream parser reports, for each line, whether it was a session event (any line that parses as a JSON object). The watcher's line handler moves `lastProgress` on every such event. Progress lines keep their other effects: posting, status phase, fix-round counting, the verdict line.
- Unparseable stdout does not count as progress.
- The supervise loop's checks for commits and card moves stay.

### Limits as settings
- `watch.json` gains `stallMinutes`: a positive whole number of minutes. `cardCostLimitUsd` keeps its name and meaning: a positive number of dollars. For both, an absent key means off. There is no default value any more.
- The settings reader returns `stallMinutes: number | null` and `cardCostLimitUsd: number | null`. A present value that is not valid throws the usual `~/.config/temper/watch.json: <key> must be …` error. `null` in the file is treated as absent.
- The watcher's limits carry `stallMs: number | null` (from `stallMinutes`, unless a test passes its own) and `cardCostLimitUsd: number | null`. The tick is `min(30 s, stallMs / 4)` when a stall time is set, and 30 s when it is off. The stall check runs only when a stall time is set. The cost check (`costOver`) returns "not over" when the limit is off, both before a session and after it.
- The watcher reads `watch.json` each cycle already, so a change applies from the next card with no restart.

### temper limits
- A new VM command module, beside `auto-update-command` and `sandbox-command`, registered in the command list. Its shape:
  - `temper limits` prints `Stall: <n> min|off. Cost per card: $<n.nn>|off.`
  - `temper limits stall <minutes>|off`
  - `temper limits cost <dollars>|off`, documented as `temper limits cost 40`, never with a `$`: in a shell, `$40` reaches temper as `0` (`$4` expands to nothing), so temper can never see a `$`
  - Anything else is a usage error that says what to type.
- Writing follows `temper auto-update`: refuse if `watch.json` can't be read or is a link, say "already" when nothing changes, take the command lock, write the key with the shared watch-file writer (off removes the key), and append an event. The watcher needs no restart. The output says the change applies from the next card.
- A bad value is refused before anything is written, with a message saying what it must be. `0`, for either limit, is refused with a message pointing to `off`, such as `0 isn't a limit: temper limits cost off removes it`. That message is also what a mistyped `cost $40` gets, since it arrives as `0`.
- `temper status` adds a `Limits:` line in the same style as its `Auto-update:` line: `Limits: stall off, cost off — temper limits sets them`, or with the values set. It shows `unknown` when `watch.json` can't be read.

### Tokens per model
- Usage gains `models`: a map from model name to `{ in, out }`. `in` counts input, cache-read and cache-creation tokens, as today's total does.
- For a session that ends normally, `models` comes from the result's `modelUsage`. Totals and cost are worked out as today.
- For a session with no result (stopped, crashed), the watcher reads its transcripts: the main `<session>.jsonl` and every `<session>/subagents/agent-*.jsonl` next to it. It keeps the last copy of each assistant message by `message.id`, sums each model's usage, and reports the totals and `models`, with cost unknown. If no transcript is found, usage stays unknown, as today.
- Keeping a transcript also copies the subagent transcripts into the kept folder, under the session's id. Uploading to the card is unchanged, and uploads only the main transcript.
- No price list anywhere in temper.

### Session log
- The state paths gain `sessions` (`sessions.jsonl`, beside `events.log`), and the state-file pattern recognises it, so uninstall and the leftovers check treat it as they treat `events.log`.
- After each card session, where the session comment is posted, the watcher appends one JSON object line: `{ at, repo, ticket, type, session, temper, minutes, outcome, tokens, costUsd }`. `repo` is the board's repo as `owner/name`, `type` the card's type, `session` the session id, `temper` the running version, `minutes` the rounded duration, `outcome` the same text as the session comment, `tokens` the per-model map (`{}` when unknown), and `costUsd` a number or `null`. Secrets are redacted as in `events.log`.
- `temper logs` gains `--sessions`. It reads `sessions.jsonl`, keeps the last 50 rows (only the ticket's rows, matched exactly, when a ticket is given), prints each as one readable row with the same day headers as the event log, then follows the file for new lines unless `--no-follow` is given. Row shape, for example:
  `13:44  ROW-45  chore  28 min  stalled  claude-opus-5-5 in 1,234,567 / out 45,678 · claude-haiku-5-5 in 12,000 / out 900  cost unknown`
- The journal merge is used only for events, never with `--sessions`.

## Testing Decisions

A good test drives the public seam (a watcher cycle with a fake Claude session, a VM command against the fake VM, the stream parser, the transcript reader, the command and skill text) and asserts what a user sees: card columns, comments, events, files written, command output. Tests don't reach into internals.

- **Watcher cycle** (`watch.test.mjs`, with the fake Claude's `raw`, `emit`, `sleep` and `advanceClock` steps):
  - A session that streams only tool events (no progress line, no commit) for longer than the stall time is not stopped.
  - With a stall time set, a session that streams nothing for longer than it is stopped as stalled (the existing silence test, now with the limit from `watch.json`).
  - With no stall time, a session silent for hours is not stopped, and the loop ticks every 30 s rather than spinning (the number of ticks or the elapsed clock shows it).
  - With no cost limit, a card is never blocked for cost, before or after a session. A limit of $0 is impossible.
  - `watch.json` with `cardCostLimitUsd` set keeps that limit (the existing ceiling tests keep passing unchanged).
  - A stopped session's time entry and session comment carry its tokens from the transcripts, with cost unknown.
  - Each session appends one line to `sessions.jsonl` with every field, for a finished session and a stopped one.
- **Settings** (`watch.test.mjs`): defaults are both off. Valid and invalid `stallMinutes` and `cardCostLimitUsd` from a hand-edited file give the clear errors. `null` is treated as off.
- **Stream parser** (`relay.test.mjs`): every JSON event is marked as activity, and garbage is not. The result's `modelUsage` gives per-model `{ in, out }`.
- **Transcripts** (`transcripts.test.mjs`): the main file and the subagent files are read. A message repeated once per chunk is counted once, using its last copy's usage. Several models are summed separately. A missing subagent folder is fine. A kept transcript includes the subagent files.
- **temper limits** (a new `vm-limits-command.test.ts`, modelled on `vm-auto-update-command.test.ts`): it shows both off; it sets and clears each limit; it keeps other keys; it says "already"; it refuses `-5`, `2.5`, `abc` with nothing written; it refuses `0` for stall and for cost with the message pointing to `off`, and writes nothing; it refuses a link or an unreadable file; and it logs the event.
- **temper logs --sessions** (`vm-logs.test.ts`): rows are readable, unknown cost shows "unknown", the ticket filter matches exactly, `--no-follow` stops, it follows a line appended later, it notes a bad line, and it handles an empty or missing file.
- **temper status** (`vm-status.test.ts`): it shows the `Limits:` line, off and set.
- **Text** (`skills-text.test.mjs`): `/temper:project` makes the gates card and the Docker card Stories and never calls them Chores, and "Record the design" is still a Chore. The card skill's Budgets text no longer names a fixed 20 minutes or $25, and says any streamed event is progress. The existing Docker-card test is rewritten for "Story".
- **Paths/uninstall** (`paths.test.mjs`): `sessions.jsonl` is a known state name.
- The tests that pin the old behaviour (the fixed 20-minute default, the $25 default in the settings test, "progress is only a commit, a card move or a progress line" in the text) are rewritten for the new behaviour.

## Out of Scope

- A single command that runs longer than the stall time: nothing streams while it runs, so the watcher still sees silence (decision 4).
- Recording tokens for a stopped session under the Incus sandbox: its transcripts live in the container, so the watcher can't read them. No card runs that way yet (decision 9).
- Any price list or estimated cost.
- The fix-round limit: it stays at 3 and is not a setting.
- Fixing the rowember cards themselves, and the release workflow's merge retry.
- `temper reset` (TEMPER-81). It will treat `sessions.jsonl` as it treats `events.log`.

## Further Notes

- Research on the stream and the transcripts is in `research/stream-token-counts.md` beside this spec. Streamed output-token counts are snapshots and under-count; the transcript files are exact and include subagents.
- This is one pull request, though it runs past ~400 lines: the user's ruling (decision 12).
- The card's Resume step discards uncommitted work (`git reset --hard`). That is unchanged here: the Story path's per-task commits are what limit the loss.
