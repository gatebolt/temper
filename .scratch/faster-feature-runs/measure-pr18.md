# Where the PR #18 run's time went (`/temper:feature`, TEMPER-9, feat/auto-card-overhead)

## Summary

1. The run is one session: dbf494b7 (15:34:53 → PR opened 16:49:01; last message 16:49:11), **74.3 min wall clock**. Two-part split (grill → /to-spec → `build`) happened inside that one session. There was no compaction during the run.
2. Phases: start 0.4 min, grill 14.4 min (11.9 of it waiting on the user), spec 1.9, plan 3.2, **build 42.8**, **check 9.3**, finish 2.3. The user was idle for 13.7 min in all, all of it before the build. From "go" to the PR was 54.4 min with no user wait.
3. **Full-suite runs: 4, all in the main session (339 s): three check gate runs plus one finish gate run.** No implementer, reviewer or fixer ran the whole suite, because the plan's `implementer-common.md` forbade it.
4. **The real cost is `test/loop.test.mjs`. It takes about 70 s alone, against 83–85 s for the full suite.** Implementers ran it as a whole file 12 times (881 s), the fix agents ran it twice more (142 s), and two name-filtered runs of it hung until the 120 s Bash timeout (241 s).
5. Test commands took 1,309 s of the 2,569 s build, **51 %**. Within the implementers alone they took 1,201 s of 1,614 s, **74 %**.
6. The Task 7 implementer changed only skill text and plugin.json, yet ran loop.test.mjs 5 times (355 s), which was 2/3 of its 478 s.
7. The Task 2 implementer lost 241 s to two hung filtered runs of loop.test.mjs (Bash moved them to the background at 120 s, and they were then pkilled). That is 52 % of its 462 s.
8. Per-task reviewers are cheap: 7 reviews took 219 s and 2 re-reviews 27 s, together 246 s or **9.6 % of the build**. Implementers took 1,614 s (**62.8 %**), the final review + fix wave + re-review 420 s (16.3 %), and main-session orchestration 289 s (11.2 %).
9. In check, gates took about 258 s of 557 s. The first gate run failed (84 s) on a repo-wide hermetic test (`not ok 323 … safe-git starts git itself`) that no implementer ran. The panel had 3 seats plus 2 nested axis reviewers and took 128 s wall clock.
10. **The same gates ran twice on the same code.** check's last gates on 2be808b (85 s) and finish's gates on eb32b82 (85 s) differ only by the deletion of `.scratch/auto-card-overhead/{spec,plan}.md`. No code changed between them.

## Sources

- The main transcript is `~/.claude/projects/-Users-agent-zayaan-Developer-temper/dbf494b7-4a2e-4aea-9bec-cfaca8fe63ea.jsonl`. Its 28 subagents are in `dbf494b7-…/subagents/agent-*.jsonl`, and each one's role comes from `*.meta.json` `description`.
- These sessions were checked and ruled out:
  - 1bea07bb (15:31:42–15:33:57) was an aborted first `/temper:feature` attempt that turned into `/temper:cleanup`, about 2 min.
  - fa29a8df is the TEMPER-11 session.
  - 410cc851 is the long-running other session; it only mentions the slug.
  - f3bb3c5a and f2b4f921 have no hits.
- The scripts are `/private/tmp/claude-501/s/838534015586/scratchpad/measure.py` and `agg.py`. Run them with `python3 -I`.
- How durations were measured:
  - Each duration is the time from a `tool_use` timestamp to its `tool_result` timestamp.
  - A subagent's time runs from its Agent `tool_use` in main (or the SendMessage that continued it) to its hand-back message in main.
  - User idle time runs from the last assistant entry to the next real user prompt.

## 1. Phases (wall clock)

| Phase | Markers | Wall | User idle | Agent working |
|---|---|---|---|---|
| start | `/temper:feature` 15:34:53 → grilling skill 15:35:17 | 24 s | 6 s | 18 s |
| grill | grilling skill 15:35:17 → `/to-spec` 15:49:42 | 865 s (14.4 min) | 723 s | 142 s |
| spec | `/to-spec` 15:49:42 → `/temper:feature build` 15:51:34 | 111 s | 46 s | 65 s |
| plan | build 15:51:34 (writing-plans 15:51:41) → subagent-driven-development 15:54:46 | 192 s | 50 s | 142 s |
| build | SDD skill 15:54:46 ("build: task 1/7" 15:55:05) → `temper:check` 16:37:35 | 2,569 s (42.8 min) | 0 | 2,569 s |
| check | `temper:check` 16:37:35 → `temper:finish` 16:46:52 | 557 s (9.3 min) | 0 | 557 s |
| finish | `temper:finish` 16:46:52 → `gh pr create` returns 16:49:01 (reply 16:49:11) | 139 s | 0 | 139 s |
| **total** | | **4,458 s (74.3 min)** | **825 s (13.7 min)** | **3,633 s (60.6 min)** |

The grill's idle time is mostly two waits:
- 409 s while the user fetched rig timings (an `away_summary` was logged at 15:39).
- 239 s before the next answer.

The user's "Can you give me an update" at 16:23:20 came during Task 7 and did not block the run.

## 2. Test runs (`node --test`)

The gates in `.claude/temper.md` are `claude plugin validate .` and `node --test 'test/*.test.mjs'`. The repo has 20 test files.

### Full-suite runs (`'test/*.test.mjs'`)

| # | Time | Who | Duration | Commit | Result |
|---|---|---|---|---|---|
| 1 | 16:37:44 | main / check gates | 84 s | 2ecb42b | **failed**: `not ok 323 - no file in lib/ or bin/ but lib/safe-git.mjs starts git itself` |
| 2 | 16:39:37 | main / check gates (after fixer) | 85 s (clone + validate 1 s + tests 83 s) | 4b85bee | pass, 345/353 (8 macOS skips) |
| 3 | 16:45:05 | main / check gates (after panel fixes) | 85 s | 2be808b | pass, 346/354 |
| 4 | 16:47:27 | main / finish gates | 85 s (includes the scratch-removal commit) | eb32b82 | pass, 346 |
| | | **Total** | **4 runs, 339 s**: check 3 runs / 254 s, finish 1 run / 85 s, build 0 | | |

No implementer, reviewer or fixer ran the full suite. Main wrote `.superpowers/sdd/plan/implementer-common.md` at 15:57:19 with the rule "Do NOT run the whole suite … Run only the test files your task touches". That rule held.

### The near-full-suite file: `test/loop.test.mjs`

On its own, loop.test.mjs reports `# duration_ms 70282` (94 tests). So every "touched files" run that includes it costs 70–82 s, which is about 85 % of a full-suite run.

| Who | Whole-file loop.test.mjs runs (>60 s) | Time | Other test commands | All `node --test` time |
|---|---|---|---|---|
| implementer Task 1 | 1 | 71 s | 1 | 72 s |
| implementer Task 2 | 2 | 142 s | **2 filtered runs hung, 120 + 121 s**, plus 5 short | 388 s |
| implementer Task 3 | 1 | 71 s | 1 filtered (35 s), 2 short | 111 s |
| implementer Task 4 | 3 (with workflow + land) | 244 s | 0 | 244 s |
| implementer Task 5 | 0 | 0 | 8 short (review-plan/guard/temper-md) | 30 s |
| implementer Task 6 | 0 | 0 | 3 short | 2 s |
| implementer Task 7 (initial + fix round) | **5** (3 initial, 2 in the fix round) | 355 s | 3 short | 354 s |
| final-review fix wave | 1 | 71 s | 10 short | 108 s |
| check fixer (round 1) | 1 | 71 s | 1 short | 76 s |
| reviewers (all 13) | 0 | 0 | 0 | 0 |
| **Build total** | 13 | 952 s | | **1,309 s = 51 % of build** |
| **Implementers only** | 12 | 881 s | hung 241 s | **1,201 s = 74 % of implementer time** |

"Short" means under 10 s; the counts include commands that only appended to files.

## 3. Build subagents

Durations are wall clock from dispatch in main to hand-back. Everything ran one at a time, with no overlap.

| Task | Implementer (model) | Reviewer (model) | Fix round (implementer continued) | Re-review |
|---|---|---|---|---|
| 1 | 92 s (sonnet) | 14 s (sonnet) | – | – |
| 2 | 462 s (sonnet) | 15 s (sonnet) | – | – |
| 3 | 181 s (opus) | 40 s (opus) | – | – |
| 4 | 281 s (sonnet) | 20 s (sonnet) | – | – |
| 5 | 87 s (sonnet) | 51 s (opus) | 18 s | 15 s (haiku) |
| 6 | 15 s (sonnet) | 16 s (sonnet) | – | – |
| 7 | 304 s (opus) | 63 s (opus) | 174 s | 12 s (sonnet) |
| **Sum** | **1,422 s** (+192 s fix rounds = **1,614 s**) | **219 s** | | **27 s** |

| Build component | Time | Share of 2,569 s build |
|---|---|---|
| Implementers (including fix rounds) | 1,614 s | 62.8 % |
| Per-task reviewers + re-reviewers (9 agents) | 246 s | 9.6 % |
| Final whole-branch review (opus) | 205 s | 8.0 % |
| Final-review fix wave (opus) | 197 s | 7.7 % |
| Fix-wave re-review (sonnet) | 18 s | 0.7 % |
| Main-session orchestration between agents | 289 s | 11.2 % |

## 4. Check and finish gates

| Step | Gates run | Commit | Time |
|---|---|---|---|
| check gates #1 | validate (1 s, 16:37:40, in a fresh clone) + node test (84 s) | 2ecb42b | fail |
| check fixer "review-plan git via safe-git" | 5 s of tests on 2 files | → 4b85bee | 12 s agent |
| check gates #2 | validate + test (fresh clone) | 4b85bee | 85 s |
| check panel → "Check fix round 1" | – | → 2be808b | 85 s agent |
| check gates #3 | validate + test (fresh clone) | 2be808b | 85 s |
| finish gates | validate + test (fresh clone) | eb32b82 = 2be808b minus `.scratch/` spec + plan (521 deleted lines, no other file) | 85 s |

Gate time was 258 s of check's 557 s, or 46 %. Finish spent 85 s of its 139 s on gates.

**Duplicate:** the finish gates re-ran on a tree whose code was identical to the one check had just passed at 2be808b (`git diff --stat 2be808b eb32b82 -- . ':!.scratch'` is empty). That makes 85 s redundant.

## 5. Check review panel

| Seat | Model | Duration |
|---|---|---|
| Standards + Spec (`code-review` skill) | opus | 129 s |
| ↳ nested: Standards axis | opus | 32 s |
| ↳ nested: Spec axis | opus | 72 s |
| Comments (`temper:comments-reviewer`) | sonnet | 26 s |
| Security | opus | 47 s |
| **Panel wall clock** (16:41:13 → 16:43:21) | | **128 s** (seat sum 202 s) |
| Rechecks: Spec 11 s + Comments 6 s, in parallel | sonnet | 11 s wall |

The panel found 1 blocking Spec finding and 3 Comments simplifications. Fixing them took one fix round (85 s), followed by gates #3 (85 s) and the rechecks.

## 6. Other waste

- **Hung filtered tests in Task 2: 241 s.**
  - Two `node --test --test-name-pattern=… test/loop.test.mjs` runs hit the 120 s Bash timeout and were moved to the background. The red test hung instead of failing.
  - The agent then tried `sleep 100` and `sleep 45`, which were blocked, before it pkilled the runs.
- **Text-only task running the 70 s loop file.**
  - Task 7 edited `skills/card/SKILL.md`, `plugin.json` and `test/skills-text.test.mjs`. It still included `test/loop.test.mjs` in 5 runs (355 s).
  - The final fix wave and the check fixer each ran it once more (71 s each).
- **Late failure of a repo-wide test.**
  - Task 5 added `execFileSync('git', …)` in `lib/review-plan.mjs`, which breaks the repo rule checked by test 323 (`no file in lib/ or bin/ but lib/safe-git.mjs starts git itself`).
  - Implementers ran only the files they touched, so the break surfaced only at check gates #1 (84 s). Fixing it took 23 s from the failure to the fix dispatch, then a 12 s fixer, before gates #2.
- **Minor:**
  - The Task 5 implementer's first hand-back was the bare word "placeholder", so main checked git and its report file by hand.
  - Reads were not a problem: 25 `Read` calls in all, and no file was read more than 3 times. There were 271 Bash calls.
  - No compaction happened during the run. The context compaction in this session came at 17:43, after the PR.

## Not measured

- Token and cost figures. They were not requested and not computed.
- Why loop.test.mjs takes 70 s. Only its duration was measured.
- How long each individual test takes. Test output was grep-filtered, so per-test durations are not in the transcripts.
- How long the two hung background test processes ran in total before pkill. Only the 120 s each spent blocking the agent was measured.
