# Decisions (feature grill, 2026-12-19)

7. **The command is `temper limits`.** `temper limits` shows both; `temper limits stall <minutes>|off` and `temper limits cost <dollars>|off` set them. A change takes effect after the current card, with no restart (the watcher re-reads watch.json each cycle).
   - "Off" must not break the maths: with stall off the supervise tick stays at 30 s (today `tickMs = min(30 s, stallMs / 4)`, lib/watch.ts:334, would spin at 0), and `costOver` (lib/watch.ts:539) treats off as never over, not as a limit of $0. Both cases get tests.
8. **A stopped session records its tokens per model, and its cost stays "unknown".** There is no price list in temper, because it would go stale; cost can be worked out later from the per-model counts.
   - Finding (probe on 2026-12-19, notes in `.scratch/gates-stories-and-watch-limits/research/stream-token-counts.md`): the stream **does** include subagents' replies, tagged with `parent_tool_use_id`. Its input and cache counts are exact, but its **output** counts are a snapshot taken at the start of each message and badly under-count (9 against a true 297). The transcript files on disk (the session's `.jsonl` plus `<session>/subagents/agent-*.jsonl`) carry the final counts, and they matched the result's `modelUsage` exactly, subagents included.
9. **A stopped session's tokens come from its transcript files, not the stream.**
   - Read the main `<session>.jsonl` and also `<session>/subagents/agent-*.jsonl`; today `lib/transcripts.ts` finds and keeps only the main file.
   - A transcript repeats one reply once per streamed chunk: count each reply once by message id, using its last copy, or totals double-count. Tested.
   - **Not covered: the Incus sandbox.** There the session runs inside the container with `HOME=/home/ubuntu` (`lib/card-container.ts:15`), so its transcripts live in the container, and `findTranscript` on the VM finds none: a stopped session's tokens stay "unknown", as its transcript already goes unkept today. The watcher refuses to start with `sandbox: incus` until the network wall and login proxy are built, so no card runs that way yet.
10. **Every session records its tokens per model, not only stopped ones.** A session that ends normally takes them from its final result's `modelUsage`; its cost is recorded as today.
11. **Session log: `~/.local/state/temper-watch/sessions.jsonl`, beside `events.log`.** The watcher adds one JSON line per session, so the data can be read together later, not only from card comments.
   - Fields: `at`, `repo`, `ticket`, `type` (story, chore, bug…), `session` (the session id), `temper` (the version), `minutes`, `outcome` (as the session comment gives it: stalled, over budget, Done…), `tokens` per model (`in`, `out`), and `costUsd` (null when unknown).
   - Two files side by side, same folder, same rules: it lives in `statePaths`, counts as a state file, never rotates, and is removed by `temper uninstall` (and later by `temper reset`, TEMPER-81).
   - `temper logs --sessions` shows it, consistent with the event log: one readable row per session (date, ticket, type, minutes, outcome, tokens per model, cost or "unknown"). `temper logs --sessions ROW-45` shows only that card's sessions, the same way `temper logs ROW-45` filters events.
12. **One pull request for all of it** (decisions 1–11), though it runs past ~400 lines: the user's ruling. Smaller choices settled with it:
   - The stall time is stored in `watch.json` as `stallMinutes`; off means the key is absent.
   - The cost limit keeps the key `cardCostLimitUsd`, so a VM that set one keeps it; a VM with none goes from $25 to no limit (accepted in decision 5). Off means the key is absent.
   - `temper logs --sessions` behaves like `temper logs`: it shows the recent rows and then follows new ones, and `--no-follow` stops after the last row.
13. **Shown and documented like the other VM settings.** `temper status` shows both limits (off, or the minutes and dollars), as it shows boards, auto-update and the sandbox. The README's VM command list documents `temper limits` and `temper logs --sessions`.

Shared understanding confirmed by the user on 2026-12-19; next step is `/to-spec`.
14. **Three tests the user asked for, beyond the seams.** (1) With a stall time set, a session that streams nothing for that long is still stopped, so the stall check can't be silently disabled. (2) Bad values are refused with a clear message, both by `temper limits` (such as `stall -5`, `cost abc`) and when read from a hand-edited `watch.json`. (3) A `watch.json` that already has `cardCostLimitUsd` keeps that limit after the upgrade.

Spec written to `.scratch/gates-stories-and-watch-limits/spec.md` on branch `feat/gates-stories-and-watch-limits`.
15. **No `$` in `temper limits cost`, and `0` is refused.** In a shell, `temper limits cost $40` reaches temper as `temper limits cost 0` (`$4` expands to nothing), so temper never sees a `$`. It is documented as `temper limits cost 40`. A `0` for stall or cost is refused with a message pointing to `off`. Tested.
