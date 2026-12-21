# temper behaves like a team (TEMPER-98): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** replace the watcher's single long card session with a team of short role sessions, run by a Flow lead that never waits on a session, plus a separate watchdog service.

**Architecture:** the Flow lead is a pure decision core, `decide(facts, counters, event) → { actions, counters }`, wrapped in a thin shell that gathers facts from Kaneo and git, starts role sessions without waiting on them, and carries out the actions. What stays of today's `lib/watch.ts` (boards, landing, upkeep, keys, status, refusals) is split into one-job files under `lib/watch/`, and the build path is deleted. The watchdog is a pure judge plus a small shell, run as a second systemd unit.

**Tech Stack:** TypeScript on Node 22+ (type-stripped `.ts`), `node:test`, ESLint with typescript-eslint, Prettier, a Claude Code plugin (skills, commands, agents), Kaneo through `lib/board.ts`, and systemd user units.

**Spec:** `.scratch/watcher-as-team/spec.md`. Also binding: `.scratch/watcher-as-team/build-notes.md`, and the TEMPER-98 card (§1 to §10 and its comments).

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

## Code design

Agreed with the user at the start line. Any move away from it (a module added, merged or split, a responsibility moved, a new dependency between modules) is recorded as a ruling with its reason. At the end, the architecture reviewer compares the final code with this section, and the PR lists every difference.

### Modules and their dependencies

```
                    lib/bin/temper.ts  (run → watcher, watchdog → watchdog)
                         │                         │
                 lib/watch.ts (entry, loop)   lib/watchdog/run.ts ──► judge.ts, ticket.ts (pure)
                         │                         │ reads status.json, writes the flag file
                 lib/watch/cycle.ts                │ and its ticket (through lib/board.ts)
        ┌────────────┬───┴────────┬───────────┐
  watch/boards  watch/landing  watch/follow-ups  team/flow-lead.ts ◄── reads the flag file
  watch/keys    watch/card-state watch/status        │
  watch/settings watch/options  watch/refusals        ├─► team/facts.ts ──► lib/board.ts, git (safe-git)
                                                     ├─► team/act.ts ───► write-queue, lib/board.ts, git,
                                                     │                    team/role-session.ts ──► team/runner.ts (interface)
                                                     │                       runners/claude-code.ts implements it ──► lib/session.ts
                                                     ├─► team/counters-store.ts
                                                     └─► team/decide.ts   ◄── PURE CORE (no I/O imports)
                                                            ├─ pipeline.ts  ├─ escalate.ts  ├─ user-moves.ts
                                                            ├─ qa-levels.ts ├─ models.ts (tiers)
                                                            └─ handoff.ts, plan.ts, display.ts, types.ts
```

Rule: nothing under the pure core imports `node:*`, `lib/board.ts`, `lib/kaneo.ts`, `lib/session.ts` or git helpers. An ESLint `no-restricted-imports` block enforces this (Task 3).

### Files: one line each (job, rough size)

**Pure core, `lib/team/`:**
- `types.ts`: the shared types (Role, Tier, CardFacts, Handoff, PlanTask, Counters, Event, Action, Decision, TeamSettings). ~130
- `handoff.ts`: the handoff file name format, the body parser, the required fields per role, and the latest handoff per (task, role). ~120
- `plan.ts`: parses the plan's fixed lines into `PlanTask[]`, or returns an error. ~70
- `models.ts`: works in tiers (`basic|standard|strong`), never model names: the Engineer tier from the plan, the Reviewer tier rule, and fix-round step-ups. ~60
- `pipeline.ts`: the next step for each card type, worked out from committed handoffs (the stage and the resume rule). ~170
- `escalate.ts`: Paths A, B and C, the hops, the question caps, the fix-round exits, "still working" ×3, and retry once. ~160
- `user-moves.ts`: turns the user's board actions (`Answer:`, Ready, Backlog, Done, `temper resume`) into events, with the eligibility rules. ~90
- `qa-levels.ts`: when L2 and L3 are due, a failure after landing becoming a Bug card, and a second failure escalating. ~80
- `display.ts`: the `role:`/`points:` labels, the task-count text, the role comment (model, reason, cost, running total), and the Blocked note. ~110
- `decide.ts`: `decide()` composes the modules above into one decision. ~200

**Shell, `lib/team/`:**
- `facts.ts`: builds `CardFacts` from the board card and comments, plus git (handoffs committed on the branch, `plan.md`, the QA file on `origin/main`). ~150
- `runner.ts`: the agent runner interface: `start(spec)` gives a run that reports its events (activity, usage, its end), `stop()`, and `classifyEnd(end)`, which recognises an ok end, a dead session, a usage limit or an outage. It holds no Claude-specific code. ~60
- `runners/claude-code.ts`: the one runner in this PR. It builds the `claude -p` command (contract 1), maps a tier to a model name through the watcher's `modelTiers` setting, parses stream-json for activity and usage, and recognises usage-limit and outage exits. ~200
- `role-session.ts`: starts one role session through a runner without waiting on it (moved from `watch.ts`: settings, wrappers, keys, container, args), and `poll()` reports running, quiet, or ended with usage. ~260
- `act.ts`: carries out `Action[]`: board writes (through the write queue), git (the worktree, WIP commit, base merge, deleting `.scratch`), starting a role, Bug cards, pause. ~220
- `write-queue.ts`: batches board writes to stay under the request rate (100 a minute), never dropping a write. ~80
- `counters-store.ts`: loads and saves `Counters` in the board state file, atomically. ~70
- `flow-lead.ts`: `tick()`: gathers events (the session, the watchdog flag, user moves), calls `decide`, then `act`; claims the next card when idle; never awaits a session. ~200

**What stays of the watcher, `lib/watch/` (moved from `watch.ts`, behaviour unchanged):**
- `settings.ts`: `readWatchSettings` and the defaults (stall floor of 15 minutes, question caps). ~130
- `options.ts`: the `Options`, `Memo` and `Ctx` types, `resolveOptions` and `memoOf`. ~140
- `status.ts`: the `StatusFile` type (plus `lastPollAt` and `session`), `writeStatus`, `boardLists` and `setCurrent`. ~100
- `boards.ts`: `openBoards`, `openClone`, rights, `skip`, `refresh` and `noteUntyped`. ~300
- `card-state.ts`: `CardState`/`BoardState` persistence, `block`, `markBlocked`, `handBack`, `personFor`, `assignTo` and `resetAnswered`. ~170
- `landing.ts`: `landAll`, `upkeepAll`, `upkeepFailed`, project branches, `baseOf` and `projectPrs`. ~330
- `follow-ups.ts`: `followUps` and `rollUps`. ~90
- `keys.ts`: start, stop and renew the keys, and GitHub token redaction. ~120
- `refusals.ts`: the error classes, the sandbox and platform refusals, and the warnings. ~110
- `cycle.ts`: one cycle: boards, upkeep, landing, follow-ups, `flowLead.tick()` and status. Never awaits a session. ~140
- `lib/watch.ts`: the entry point only: `runWatcher`, `runCycle` and the back-off loop. ~130

**Watchdog, `lib/watchdog/`:**
- `judge.ts` (pure): issues from status age (frozen after `watchdogFrozenMinutes`, default 15), session activity, the flag already raised, and now. ~90
- `ticket.ts` (pure): the checklist text, open, update, close, and never reopen. ~90
- `run.ts`: a 60-second loop that reads `status.json`, writes the flag, writes the ticket through `lib/board.ts`, and falls back to `events.log` when Kaneo is down. ~150

**Plugin:**
- `skills/role-rules/SKILL.md`: the shared unattended rules every role loads. Taken from today's `skills/card` lines 21–134, minus the build loop.
- `skills/role-tech-lead`, `role-engineer`, `role-reviewer`, `role-qa`, `role-check`, `role-investigator`: one `SKILL.md` each, for one job, writing one handoff.
- `commands/team.md`: replaces `commands/project.md`.
- `evals/role-<role>-<case>/`: the eval cases.
- **Deleted:** `skills/card/` and `commands/project.md`.

### The contracts between modules

1. **The role prompt.** The runner gets `{ role, ticket, task, round, sessionId, base, tier, cwd }`. The Claude Code runner turns that into `claude -p "/temper:role-<role> <TICKET> task=<n|card> round=<r> session=<id> base=<branch>" --model <modelTiers[tier]> --session-id <id> …` (today's other flags stay). The `modelTiers` setting defaults to `{ basic: 'haiku', standard: 'sonnet', strong: 'opus' }`. The cwd is the card's worktree `.claude/worktrees/<TICKET>-<slug>` on `<kind>/<TICKET>-<slug>`, which code creates before the first role runs.
2. **A handoff file.** `.scratch/<slug>/handoffs/<task>.<role>.r<round>.<session-id>.md`. The body is `key: value` lines, with `- ` list items under a key. The last non-empty line is `done`. Required keys per role:
   - tech-lead: `points`, `plan`, plus `failing-test` for a Bug, or `options` and `recommendation` for a Spike;
   - engineer: `commit`, `tests`;
   - reviewer: `verdict` (`clean|blocking`), `findings`;
   - qa: `level` (`1|2|3`), `result` (`pass|fail`), `criteria`, `screenshots`;
   - check: `verdict`, `findings`;
   - investigator: `path` (`A|B|C`), `affects` (`this card|every card`), `cause`, `evidence`.

   Any role may add `question:` items, and `stuck:` with the raw error. A file with no `done` line is no handoff.
3. **The plan's fixed lines.** `### Task N: <name>`, then `- Model: <basic|standard|strong> — <reason>`, then `- Files: <paths, comma-separated>`.
4. **`decide`.** `decide(facts: CardFacts, counters: Counters, event: Event, settings: TeamSettings): Decision`, where `Decision = { actions: Action[]; counters: Counters }`. It is total: every (facts, event) gives a decision, and anything unknown becomes `{ kind: 'block', … }` with a reason.
5. **`status.json`** gains `lastPollAt` (ISO) and `session: { ticket, role, task, round, tier, model, startedAt, lastActivityAt } | null`.
6. **The watchdog flag.** `watchdog-flag.json` in the state folder: `{ raisedAt, kind: 'quiet-session' | 'watcher-frozen', ticket?, session? }`. The Flow lead deletes it once it has started the Investigator.

### Why this split, point by point against §10

- **Readability:** each file is named for its one job, and no file is planned over ~330 lines. Names carry the domain (pipeline, escalate, user-moves).
- **Single responsibility:** one rule family per pure module. Every shell module does one kind of I/O.
- **Testability:** every scenario is a plain unit test of `decide` or one of its parts (seam 1a), with no processes. Seam 1b keeps five end-to-end tests.
- **Predictability:** `decide` is total, and an unknown state blocks with a reason, never a silent no-op. Each shell action reports its failure as the next event.
- **Consistency:** ESLint caps sizes and complexity for `lib/team/**`, `lib/watch/**` and `lib/watchdog/**` (`max-lines` 400, `max-lines-per-function` 60, `complexity` 12) and keeps the core pure (`no-restricted-imports`). Prettier is unchanged.
- **Separation of concerns:** the decisions know nothing of Kaneo, git or Claude. Changing how sessions run touches `role-session.ts` only.
- **Coupling and cohesion:** the core talks to the shell only through `types.ts`. Board rules live in user-moves, session rules in escalate, and how an agent is run (and how its exits read) in the runner, and so on.
- **Not hard-wired to Claude:** the core and the plan speak in tiers. Only `runners/claude-code.ts` and the `modelTiers` setting name Claude or its models, so another agent later is a new runner plus a setting.
- **Boundaries and contracts:** the six contracts above are the only ways the parts talk.
- **Resilience:** the write queue retries and never drops a write. Kaneo down means a back-off, and the watchdog logs locally. A dead session is retried once with WIP saved, and usage limits pause instead of failing.
- **Right-sized:** one watcher process plus the watchdog. No queue service, no runners.

### What happens to `lib/watch.ts`

- **Deleted:** the build path, about 1,000 lines (`runCard`, `buildOne`, `wrapUp`'s session, `supervise`, `verdict`, `sessionOutcome`, `startCard`, `watchMoves`, `endState`, `FIX_LINE`, `PROGRESS_LINE`, `supervisionTick`, the stall kill and the end-state grace).
- **Order:** first, the whole file is split move-only into `lib/watch/*` (Task 1), with the build path parked in `lib/watch/card-run.ts` and the spawn plumbing in `lib/watch/card-spawn.ts`. Every existing test passes unchanged after each move. Only then is the team built on top (Tasks 4–12), and the old build path deleted (Task 12). Moving and changing never share a task.
- **Moved:** the session spawn plumbing (`onVm`, `inContainer`, `claudeArgs`, settings, wrappers, hooks, git config, keys per session) goes to `team/role-session.ts`, by a move-only commit before any change (Task 10). The transcript keeping and readable-record upload (TEMPER-88) and the quiet "still running" line (TEMPER-92) move with it and are kept per role session.
- **Split:** the rest is split, unchanged, into the `lib/watch/*` files above (Task 1). Until Task 12, `lib/watch.ts` re-exports the names today's tests import, and Task 12 points those tests at the new homes and drops the re-exports.
- **What's left:** `lib/watch.ts` keeps only the entry point. Every importer (`lib/vm/*`, the tests) imports from the new homes, with no re-export facade.
- **Tests:** `test/watch.test.mjs` is split by area to match, move-only (Task 2), the single-session tests are deleted with their code, and tests of kept behaviour that drove `/temper:card` are re-pointed at a role session.

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- Commit subjects are `<type>(TEMPER-98): <what>`, lowercase, at most 80 characters, with no body and no trailer: not even Co-Authored-By. One logical change per commit.
- The decision core (`lib/team/{types,handoff,plan,models,pipeline,escalate,user-moves,qa-levels,display,decide}.ts`) imports no `node:*` module and no I/O module.
- No new file over 400 lines and no function over 60 lines in `lib/team/**`, `lib/watch/**` or `lib/watchdog/**` (lint-enforced from Task 3, with temporary ignores that Tasks 10, 12 and 17 remove).
- Values from the card:
  - Points are 1, 2, 3, 5, 8 or 13, and a card is built only at 5 or less.
  - Question caps are 3 per task and 3 per card (settings `questionsPerTask`, `questionsPerCard`), reset by the user's `Answer:`.
  - "Still working" is capped at 3 in a row.
  - The quiet limit is 15 minutes, and a stall limit below 15 is raised to 15.
  - Fix rounds go up after the same finding twice or any finding three times.
  - A dead session is retried once.
  - Board writes stay at or below 100 a minute.
  - The poll runs every 30 to 60 s.
- Models:
  - Code and plans speak in tiers, `basic|standard|strong`. The watcher setting `modelTiers` maps each tier to a real model, by default basic=Haiku, standard=Sonnet, strong=Opus.
  - Engineer: exact code is basic; described in words or several files is standard; design or risky work is strong; when unsure, standard.
  - Reviewer: standard at least, strong for large or risky tasks, and never the Engineer's tier, except that a strong Engineer gets a strong Reviewer in a fresh session.
  - Fix rounds: each one steps the Engineer up one tier, and its Reviewer is one tier up as well, strong at most.
  - Tech lead: strong. QA and Investigator: standard.
- Only the user's own comment that starts with `Answer:` unblocks a card: never the bot's, and never on a card labelled `watchdog`.
- `/temper:work` and `temper limits` are unchanged.
- AI never pushes, opens PRs, merges into main or fixes tools.

## Review Focus

1. **A handoff from an older round, or a file with no `done` line, beside a fresh one:** only the session that just ran counts, and a half-written file is not a handoff. Tested in Task 4 (`handoff.test.ts`) and Task 6 (`pipeline.test.ts`).
2. **A watcher restart while a role session is still running:** the session is reaped, leftover work is committed as WIP, and the role is retried once, never twice. Tested in Task 9 (`decide.test.ts`, "restart mid-session") and Task 12 (seam 1b "dead session retried").
3. **An `Answer:` written by the bot, on a card that isn't Blocked, or on a watchdog ticket:** ignored. Tested in Task 7 (`user-moves.test.ts`).
4. **Kaneo rate-limits or fails during a batch of board writes:** writes are kept and retried in order, and the decision is not repeated. Tested in Task 11 (`write-queue.test.ts`).
5. **A plan with a malformed task line (no model, or an unknown model):** Path C to the Tech lead, never a crash or a default model. Tested in Task 4 (`plan.test.ts`) and Task 9.

---

### Task 1: split today's `lib/watch.ts` into `lib/watch/*`, move only

- Model: standard — a mechanical move, no behaviour change
- Files: lib/watch/{settings,options,status,boards,card-state,landing,follow-ups,keys,refusals,cycle,card-spawn,card-run}.ts, lib/watch.ts, lib/vm/*.ts (imports only)

**Interfaces:**
- Every function, type and constant keeps its name, signature and body. Only its module changes:
  - the kept groups go to their homes in the Code design;
  - the spawn plumbing (`onVm`, `inContainer`, `claudeArgs`, the settings, wrappers, hooks and git config writers) goes to `lib/watch/card-spawn.ts`;
  - the old build path (`runCard`, `buildOne`, `wrapUp`, `supervise`, `verdict`, `sessionOutcome`, the transcript and comment helpers, `FIX_LINE`, `PROGRESS_LINE`, `supervisionTick`) goes to `lib/watch/card-run.ts`, to be deleted in Task 12.
- `lib/vm/*` importers point at the new homes.
- `lib/watch.ts` keeps the entry point, plus re-exports of exactly the names the tests import today (`FIX_LINE`, `SANDBOX_NOT_BUILT`, `SANDBOX_UNFINISHED_WARNING`, `UNSANDBOXED_WARNING`, `readWatchSettings`, `runCycle`, `runWatcher`, `supervisionTick`), so that no test changes.

- [ ] **Step 1:** Move one group per commit, in this order: settings, options, status, keys, refusals, card-state, boards, landing, follow-ups, card-spawn, card-run, cycle. Each is a cut and paste, plus imports and exports, and nothing else.
- [ ] **Step 2: After each move**, run `pnpm typecheck` and `node --test test/watch.test.mjs test/version-manager.test.mjs`, plus the `test/vm-*.test.ts` files that import the moved names. Expected: PASS, with no test file changed (`git diff --stat -- test` is empty).
- [ ] **Step 3: Commit each move** as `refactor(TEMPER-98): move <group> out of watch.ts`.

### Task 2: split `test/watch.test.mjs` by area, move only

- Model: standard — a mechanical move
- Files: test/watch.test.mjs (deleted), test/helpers/watch-setup.mjs, test/watch-{build,landing,keys,boards,status-pause,sandbox,time-cost,settings}.test.mjs

**Interfaces:**
- The shared setup (lines 1–212 today, plus the helpers further down) moves to `test/helpers/watch-setup.mjs`.
- Each test moves word for word into its area file, with `watch-build.test.mjs` holding the single-session tests that Task 12 deletes.
- The total test count is unchanged, and so is each test's body.

- [ ] **Step 1: Move the setup**, then the tests, area by area.
- [ ] **Step 2: Run** `node --test test/watch-*.test.mjs`. Expected: PASS, with the same count as `test/watch.test.mjs` had (239).
- [ ] **Step 3: Commit** `test(TEMPER-98): split the watcher tests by area`.

### Task 3: lint limits for the new code

- Model: basic — exact config, given below
- Files: eslint.config.js, test/lint-limits.test.ts

**Interfaces:**
- Produces lint rules that every later task must pass, run as part of `pnpm lint`.
- `lib/watch/card-run.ts` and `lib/watch/card-spawn.ts` are listed in a temporary `ignores` for the size rules. Task 10 removes the `card-spawn.ts` entry and Task 12 the `card-run.ts` entry.

- [ ] **Step 1: Write the failing test** `test/lint-limits.test.ts`, using ESLint's `ESLint` API on `eslint.config.js`:
  - `'a 401-line file under lib/team is refused'`: lint text of 401 lines at the path `lib/team/x.ts` and assert a `max-lines` message.
  - `'the decision core cannot import node:fs'`: `import fs from 'node:fs';` at `lib/team/decide.ts` gives a `no-restricted-imports` message.
  - `'lib/land.ts is not limited'`: 401 lines at `lib/land.ts` give no `max-lines` message.
- [ ] **Step 2: Run** `node --test test/lint-limits.test.ts`. Expected: FAIL.
- [ ] **Step 3: Add config blocks:**
  - For `files: ['lib/team/**/*.ts','lib/watch/**/*.ts','lib/watchdog/**/*.ts','lib/watch.ts']`: `max-lines: ['error', {max: 400, skipBlankLines: true, skipComments: true}]`, `max-lines-per-function: ['error', {max: 60, skipBlankLines: true, skipComments: true}]`, `complexity: ['error', 12]`.
  - For the core files listed in Global Constraints: `no-restricted-imports` with patterns `node:*`, `**/board.ts`, `**/kaneo.ts`, `**/session.ts`, `**/safe-git.ts`, `**/land.ts`.

  A moved file from Task 1 that breaks a size, function-size or complexity rule is not reshaped here. List it in the temporary ignores with a comment naming the task that fixes it: Task 12 for `card-run.ts`, and Task 17 for the kept watcher files.
- [ ] **Step 4: Run** the test and `pnpm exec eslint lib/watch lib/watch.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `chore(TEMPER-98): lint size, complexity and purity limits for team code`.

### Task 4: the handoff and plan contracts

- Model: standard — two parsers, described in words
- Files: lib/team/types.ts, lib/team/handoff.ts, lib/team/plan.ts, test/team-handoff.test.ts, test/team-plan.test.ts

**Interfaces:**
- Produces in `types.ts`:
  - `type Role = 'tech-lead'|'engineer'|'reviewer'|'qa'|'check'|'investigator'`
  - `type Tier = 'basic'|'standard'|'strong'`
  - `type TaskRef = number | 'card'`
  - `type Handoff = { task: TaskRef; role: Role; round: number; sessionId: string; fields: Record<string, string|string[]>; questions: string[]; stuck: string|null }`
  - `type PlanTask = { n: number; name: string; tier: Tier; reason: string; files: string[] }`
  - plus the `CardFacts`, `Counters`, `Event`, `Action`, `Decision` and `TeamSettings` given in Task 9 (declare them all here, so later tasks only consume them).
- Produces in `handoff.ts`:
  - `handoffName(task, role, round, sessionId): string`
  - `parseHandoffName(file): {task, role, round, sessionId} | null`
  - `parseHandoff(file, text): Handoff | {error: string}`
  - `REQUIRED: Record<Role, string[]>`, with the values in contract 2
  - `handoffFor(handoffs: Handoff[], sessionId): Handoff | null`
- Produces in `plan.ts`: `parsePlan(md): {tasks: PlanTask[]} | {error: string}`.

- [ ] **Step 1: Write the failing tests:**
  - `'a handoff name round-trips'`: `handoffName(3,'engineer',2,'s-1')` gives `'3.engineer.r2.s-1.md'`, and parses back.
  - `'a handoff without a done line is no handoff'`: `parseHandoff(...)` gives `{error: /done/}`.
  - `'a reviewer handoff needs verdict and findings'`: missing `verdict` gives an error naming `verdict`.
  - `'an investigator report needs path A|B|C and affects'`: `path: D` gives an error, and `path: B` with `affects: every card` parses.
  - `'question and stuck items are collected'`.
  - `'only the handoff of the given session counts'`: two engineer handoffs for task 1 (r1 s-a, r2 s-b), and `handoffFor(list,'s-a')` is the r1 file even though r2 exists.
  - `'a plan task carries its tier, reason and files'`.
  - `'a task line without a Model line is an error naming the task'`.
  - `'an unknown tier is an error'` (`- Model: Opus` is refused: plans name tiers, not models).
- [ ] **Step 2: Run** `node --test test/team-handoff.test.ts test/team-plan.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the signatures above. Models are matched case-insensitively. Files are split on commas and trimmed.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): handoff and plan contracts for role sessions`.

### Task 5: model choice

- Model: basic — exact rules from Global Constraints
- Files: lib/team/models.ts, test/team-models.test.ts

**Interfaces:**
- Produces:
  - `engineerTier(task: PlanTask, round: number): Tier`: the plan's tier, stepped up `round-1` times.
  - `reviewerTier(task: PlanTask, round: number): Tier`
  - `stepUp(t: Tier): Tier`
  - `ROLE_TIER: Record<'tech-lead'|'qa'|'investigator'|'check', Tier>`, set to `strong`, `standard`, `standard` and `standard`.
- The Reviewer rule:
  - Round 1: one up from the plan's tier, which gives basic → standard and standard → strong. strong → strong.
  - Round r ≥ 2: one up from that round's Engineer tier, strong at most.
  - "Large or risky" is the Tech lead's call, recorded as strong in the plan, so it needs no separate flag.
- [ ] **Step 1: Write the failing tests:**
  - `'a basic engineer is reviewed by standard'`
  - `'a standard engineer is reviewed by strong'`
  - `'a strong engineer is reviewed by strong'`
  - `'round 2 steps a basic engineer to standard, reviewed by strong'`
  - `'strong stays strong on every round'`
  - `'the reviewer is never the engineer tier below strong'`: a property loop over all tiers and rounds 1–4.
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): engineer and reviewer model tiers`.

### Task 6: the pipeline: the next step from committed handoffs

- Model: strong — the core state machine
- Files: lib/team/pipeline.ts, test/team-pipeline.test.ts

**Interfaces:**
- Consumes: `Handoff`, `PlanTask`, `parsePlan` and the `models.ts` functions.
- Produces:
  - `type Step = { kind: 'run'; role: Role; task: TaskRef; round: number; tier: Tier; reason: string } | { kind: 'merge-base' } | { kind: 'ops' } | { kind: 'spike-answer' } | { kind: 'size-question'; points: number } | { kind: 'done' }`
  - `nextStep(facts: CardFacts, counters: Counters): Step`
- Order per type:
  - **Story/Improvement:** tech-lead(card) → then for each plan task, in order: engineer r → reviewer r, with round r+1 while the reviewer's verdict is `blocking` → merge-base → qa L1 → check → ops.
  - **Bug:** the same, but the tech-lead handoff must carry `failing-test`. Without it, rerun the tech-lead as round 2.
  - **Chore:** the same as Story, minus QA when every task's `Files` are docs-only (`*.md`).
  - **Spike:** tech-lead → spike-answer.
  - A check verdict of `blocking`: a card-level engineer round (task `card`) → reviewer → qa L1 → check.
- Points:
  - From `facts.points`, else from the tech-lead's `points:`.
  - A value over 5 gives `size-question`.
  - With no points, the Tech lead runs first.
- [ ] **Step 1: Write the failing tests**, one per line below, built from small fixture handoffs:
  - `'a fresh story starts with the tech lead on the strong tier'`
  - `'after the plan, task 1 engineer runs on the plan tier'`
  - `'a blocking review starts round 2 on a stepped-up tier'`
  - `'a clean review moves to the next task'`
  - `'after the last task the base is merged before QA'`
  - `'QA then check then ops'`
  - `'a blocking check sends a card-level fix round through reviewer and QA again'`
  - `'a bug tech-lead handoff without failing-test runs the tech lead again'`
  - `'a docs-only chore skips QA'`
  - `'a spike goes to spike-answer after the tech lead'`
  - `'points over 5 from the tech lead is a size question'`
  - `'a card with no handoffs resumes at the tech lead'` (cutover)
  - `'a stale r1 handoff never stands in for r2'`
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement** `nextStep` as a lookup over the handoff list, with one small function per stage, each under 60 lines.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): role pipeline per card type from committed handoffs`.

### Task 7: user moves and unblocking

- Model: standard
- Files: lib/team/user-moves.ts, test/team-user-moves.test.ts

**Interfaces:**
- Produces: `userEvents(card: {column, labels, comments: {authorId, text, createdAt}[], movedTo?: {column, byUser: boolean}}, botId: string, since: string): Event[]`. It returns the events `answer {text}`, `moved {to: 'ready'|'backlog'|'done'}` and `resumed`.
- [ ] **Step 1: Write the failing tests:**
  - `'the user Answer: on a Blocked card is an answer'`
  - `'a bot Answer: is ignored'`
  - `'Answer: on a card that is not Blocked is ignored'`
  - `'Answer: on a watchdog card is ignored'`
  - `'answer is case-sensitive at the start: "answer:" is not an answer'`
  - `'Blocked to Ready with no Answer is a retry'`
  - `'Backlog parks, Done closes'`
  - `'comments before the block are not answers'`
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): read answers and board moves on blocked cards`.

### Task 8: escalation and guards

- Model: strong — the loop guards are subtle
- Files: lib/team/escalate.ts, lib/team/qa-levels.ts, test/team-escalate.test.ts, test/team-qa-levels.test.ts

**Interfaces:**
- Produces:
  - `afterTrouble(state: {trail: Role[], counters}, trouble: {kind: 'stuck'|'question'|'findings'|'report', …}, settings): {to: 'engineer'|'tech-lead'|'user'|'pause-all'; counters}`. It applies:
    - Path A goes to the user, and to `pause-all` when it affects every card;
    - Path B: one Engineer fix round, then the Tech lead, then the user;
    - Path C: the Tech lead, then the user;
    - the question caps;
    - at most 2 hops;
    - a problem goes up only.
  - `fixRoundExit(history: {round, findingIds: string[]}[]): 'continue'|'escalate'`: escalate on the same finding id in 2 rounds, or on round 3.
  - `quietVerdicts(looks: ('working'|'stuck')[]): 'look-again'|'stuck'`: the fourth look is stuck.
  - `qaFailure(level: 1|2|3, landed: boolean, priorFailures: number): {kind: 'fix-round'} | {kind: 'bug-card'} | {kind: 'escalate'}`.
- [ ] **Step 1: Write the failing tests**, one per rule:
  - `'path A affecting every card pauses all'`
  - `'path B gives one engineer round then the tech lead then the user'`
  - `'path C goes to the tech lead then the user'`
  - `'never more than 2 hops before the user'`
  - `'a fourth question on a task goes to the user'`
  - `'the user answer resets the caps'`
  - `'the same finding after 2 rounds escalates'`
  - `'any finding after 3 rounds escalates'`
  - `'three still-working looks then stuck'`
  - `'a QA failure after landing makes a Bug card'`
  - `'a second failure at the same level escalates without a new Bug card'`
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): escalation paths, loop guards and exit kinds`.

### Task 9: `decide`, and what the card shows

- Model: strong — composes the whole core
- Files: lib/team/decide.ts, lib/team/display.ts, (types in lib/team/types.ts), test/team-decide.test.ts, test/team-display.test.ts

**Interfaces (declared in `types.ts` in Task 4, implemented here):**
- `CardFacts = { ticket; type; column; labels; points: number|null; slug; base; qaFileOnMain: boolean; plan: PlanTask[]|{error}|null; handoffs: Handoff[]; dependsOnBlocked: boolean; prChangesRequested: string[]|null; costUsd: number; costLimitUsd: number|null }`
- `Counters = { trail: Role[]; questions: {perTask: Record<string,number>; card: number}; fixHistory: Record<string,{round:number; findingIds:string[]}[]>; retries: number; looks: ('working'|'stuck')[]; checkFailures: number; qaFailures: Record<'1'|'2'|'3', number> }`
- `Event`:
  - `{kind:'tick'} | {kind:'claimed'} | {kind:'session-ended'; sessionId; end: RunEnd; costUsd}` with `RunEnd = {kind: 'ok'|'died'|'usage-limit'|'outage'; resetAt?: string}` (declared in `types.ts`; the runner produces it)`
  - `| {kind:'quiet'; minutes} | {kind:'look'; verdict:'working'|'stuck'} | {kind:'flag'}`
  - `| {kind:'answer'; text} | {kind:'moved'; to} | {kind:'resumed'} | {kind:'landed'; epicDone; initiativeDone} | {kind:'landing-conflict'}`
- `Action`:
  - `{kind:'start'; role; task; round; tier; reason} | {kind:'investigate'; about: string}`
  - `| {kind:'block'; questions: {text; options: string[]; recommendation: string}[]} | {kind:'label'|'unlabel'; name} | {kind:'comment'; text} | {kind:'move'; column}`
  - `| {kind:'merge-base'} | {kind:'wip-commit'} | {kind:'ready-to-land'} | {kind:'bug-card'; blocks: string; text} | {kind:'pause'; until?: string} | {kind:'wait'}`
- `TeamSettings = { questionsPerTask: 3; questionsPerCard: 3; quietMinutes: 15; maxLooks: 3 }` (defaults).
- `display.ts`:
  - `roleLabel(role)` gives `role:<role>`, and `pointsLabel(n)` gives `points:<n>`.
  - `roleComment({role, tier, model, reason, costUsd, totalUsd, summary})`
  - `blockedNote(questions)`
  - `taskCount(done, total)` gives `tasks: <done>/<total>`.
- [ ] **Step 1: Write the failing tests**, scenario by scenario. Each is facts plus counters plus an event, asserting the actions:
  - `'claim without the QA file on main is path A'`
  - `'claim of an 8-point card is a size question to the user'`
  - `'session ended ok → start the next step with its label and comment'`
  - `'cost over the per-card limit blocks before starting'`
  - `'usage limit → pause until reset, no retry counted'`
  - `'dead session → wip-commit then the same role again; second death → block'`
  - `'restart mid-session: a session-ended died event retries once'`
  - `'quiet 15 minutes → investigate; flag → investigate'`
  - `'answer → the top role in the trail runs again and the caps reset'`
  - `'moved to Ready with no answer → retry the stuck role once'`
  - `'moved to Backlog → wait; Done → wait and nothing more is started'`
  - `'PR changes requested → card-level engineer round'`
  - `'landing conflict → path B'`
  - `'spike answered → dependents unblocked by unblocking the spike'`
  - `'a malformed plan → tech lead again (path C), then the user'`
  - `'only one block note per block, holding every open question'`
  - `'unknown state → block with a reason, never a silent wait'`
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement** `decide` as a dispatch on `event.kind` into small handlers, each calling `nextStep`, `afterTrouble` and the display helpers.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): the flow lead's decide and card display`.

### Task 10: role sessions that run without being awaited

- Model: strong — moves risky spawn code
- Files: lib/watch/card-spawn.ts → lib/team/role-session.ts (git mv), lib/team/runner.ts, lib/team/runners/claude-code.ts, lib/watch/card-run.ts (imports), lib/watch/settings.ts (`modelTiers`), eslint.config.js (drops the card-spawn ignore), test/helpers/fake-claude.mjs, test/team-role-session.test.mjs, test/team-claude-runner.test.ts

**Interfaces:**
- Consumes: `startSession` (`lib/session.ts`), `writeSessionSettings`, the keys, `card-container`, `transcripts`, `session-record` and `relay.parseStreamLine`.
- Produces:
  - In `runner.ts`:
    - `type RunSpec = { role; ticket; task; round; sessionId; base; tier: Tier; cwd; env; pidFile; stderrLog }`
    - `type RunEvent = { kind: 'activity'; at } | { kind: 'line'; text } | { kind: 'usage'; usage: Usage }`
    - `interface AgentRunner { start(spec: RunSpec, onEvent: (e: RunEvent) => void): Run; classifyEnd(end: {code, signal, lastLines: string[], result?: unknown}): RunEnd }`
    - `interface Run { ended(): {code, signal, lastLines, result} | null; stop(): Promise<void> }`
  - In `runners/claude-code.ts`: `claudeCodeRunner({ claude, pluginDir, modelTiers, settingsFor }): AgentRunner`. It builds contract 1's command (with `--model modelTiers[tier]`), parses stream-json with `relay.parseStreamLine` into `RunEvent`s, and `classifyEnd` recognises a usage limit (`/usage limit|rate limit|resets? at/i`, reading a reset time when one is given) and an outage (`/overloaded|5\d\d|ECONNRESET|API Error/`).
  - In `role-session.ts`: `startRole(o: Options, ctx: Ctx, card: Card, step: {role, task, round, tier, sessionId, base}, worktree: string, runner: AgentRunner): RoleSession`
  - `type RoleSession = { sessionId; role; tier; startedAt; poll(now): {state: 'running'; lastActivityAt} | {state: 'ended'; end: RunEnd; usage: Usage|null}; stop(): Promise<void> }`
  - The watcher setting `modelTiers` (in `lib/watch/settings.ts`) defaults to `{ basic: 'haiku', standard: 'sonnet', strong: 'opus' }`. Each value is a non-empty string.
  - `keepRecord(o, ctx, card, session): Promise<{readable?: string; links?}>`, which reuses the TEMPER-88 upload.
- Moved unchanged first, in its own commit: `lib/watch/card-spawn.ts` becomes `lib/team/role-session.ts` with `git mv`, and only imports are updated (`refactor(TEMPER-98): move card spawning to lib/team`). This keeps `onVm`, `inContainer`, `claudeArgs`, `writeCardSettings`, `writeWrappers`, `writeHooks` and `writeCardGitConfig`, the quiet "still running" line, and per-session keys named `temper <ticket> <session id>`. The existing watcher tests pass unchanged after it.
- Changed: role sessions go through the runner interface. The old `claudeArgs` stays as it is for `runCard` until Task 12 deletes it.
- [ ] **Step 1: Write the failing tests** (they spawn the fake claude from `test/helpers/fake-claude.mjs`, extended in this task to key on `<ticket>:<role>#<round>`, then `<ticket>:<role>`, then `<role>`, then `<ticket>`, then `*`, and given a `handoff: {task, role, round, fields}` action that writes and commits the handoff in its cwd):
  - `'startRole returns before the session ends'`: a script with `sleep: 500`; `poll` says running immediately.
  - `'the role prompt and --model match contract 1, with the tier mapped through modelTiers'`
  - `'a modelTiers setting maps strong to another model name'`
  - `'a usage-limit exit is classified usage-limit with its reset time'` (in `team-claude-runner.test.ts`)
  - `'an overloaded API is an outage'`
  - `'a non-zero exit without a result is died'`
  - `'role-session.ts names no Claude model or claude flag'`: a grep test that only `runners/claude-code.ts` and `settings.ts` mention `haiku|sonnet|opus|--model`, among `lib/team/**`.
  - `'poll reports the end with usage from the result'`
  - `'the session key is deleted after the session ends'`
- [ ] **Step 2: Run** `node --test test/team-role-session.test.mjs test/team-claude-runner.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the runner interface, the Claude Code runner, and `startRole` and `poll`** in a second commit, on top of the move. The old `runCard` keeps working through the unchanged functions until Task 12.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): role sessions that start without being awaited`.

### Task 11: facts, actions, the write queue and counters

- Model: standard — I/O described in words
- Files: lib/team/facts.ts, lib/team/act.ts, lib/team/write-queue.ts, lib/team/counters-store.ts, test/team-write-queue.test.ts, test/team-act.test.mjs

**Interfaces:**
- Produces:
  - `gatherFacts(o, ctx, card): Promise<CardFacts>`. It reads `git ls-tree`/`git show` on `origin/main` for `.claude/skills/qa/SKILL.md`, and the committed `handoffs/` on the card branch.
  - `createWriteQueue({perMinute: 100, now, sleep}): {push(write: () => Promise<void>): void; flush(): Promise<void>}`
  - `act(o, ctx, card, actions: Action[], q): Promise<Event[]>`: the events that come back, such as `merge-base` failing → `landing-conflict`.
  - `loadCounters(o, ticket): Counters` and `saveCounters(o, ticket, c)`
- Git actions:
  - **Worktree:** `ensureWorktree` creates `<kind>/<TICKET>-<slug>` from the base if it is missing.
  - **WIP:** `wip-commit` runs `git add -A && git commit -m "chore(<TICKET>): wip before retry"` only when `git status --porcelain` is non-empty.
  - **Base:** `merge-base` runs `git merge --no-edit origin/<base>`.
  - **Ready to land:** `ready-to-land` deletes `.scratch/<slug>` in a `chore(<TICKET>): remove scratch` commit, then labels the card `ready-to-land`, which the existing landing picks up.
- [ ] **Step 1: Write the failing tests:**
  - `'101 writes in a minute wait for the next minute'` (fake clock)
  - `'a failed write is retried in order and never dropped'`
  - `'act wip-commit commits only when dirty'`
  - `'act ready-to-land removes .scratch before labelling'`
  - `'counters survive a reload'`
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): flow lead facts, actions, write queue and counters`.

### Task 12: the Flow lead takes over the cycle

- Model: strong — removes the old build
- Files: lib/team/flow-lead.ts, lib/watch/cycle.ts, lib/watch/landing.ts, lib/watch/card-run.ts (deleted), lib/watch.ts (re-exports dropped), eslint.config.js (drops the card-run ignore), test/watch-build.test.mjs (deleted), test/watch-*.test.mjs (re-pointed), test/team-flow.test.mjs (seam 1b), test/version-manager.test.mjs

**Interfaces:**
- Produces: `createFlowLead(o): { tick(m: Memo, ctxs: Ctx[]): Promise<void>; running(): RoleSession|null; stopAll(): Promise<void> }`.
- `tick` never awaits a session. On each tick it:
  1. reads the flag file;
  2. polls the running session;
  3. turns its end into an event;
  4. reads user moves for Blocked and active cards;
  5. runs `decide` and `act`;
  6. claims the next card (with today's `pickAcross` order) when nothing is running;
  7. starts at most one Investigator alongside.
- `cycle()` calls `tick` where `buildOne` was. `writeStatus` sets `lastPollAt` and `session` on every cycle.
- **Landing:**
  - After each Story lands on a project branch, `watch/landing.ts` merges `origin/main` into the project branch. A conflict becomes a `landing-conflict` event.
  - When the landing completes an Epic, a `landed` event with `epicDone` starts QA L2 in the project branch's checkout. When it completes the Initiative, `initiativeDone` starts QA L3 there, and a pass means Ops opens the project PR (`openProjectPrFor`).
  - This replaces the old wrap-up session.
- **Extra unit tests:**
  - `'main is merged into the project branch after a story lands'`
  - `'an epic's last landing starts QA L2 on the project branch'`

  These go in `test/team-flow.test.mjs` as facts-level tests of `act`/landing, not whole-process tests.
- [ ] **Step 1: Write the five seam 1b tests** in `test/team-flow.test.mjs`, reusing `test/helpers/watch-setup.mjs` (from Task 2):
  - `'claim to PR: tech lead, one task engineer and reviewer, QA, check, then landed as a PR'`
  - `'a dead session is retried once with its work saved as WIP'`
  - `'never waits: while a role session sleeps, the board is polled and status.json lastPollAt advances'`
  - `'Blocked, then the user Answer:, then the card continues with the top role'`
  - `'a usage-limit exit pauses the watcher and posts one line'`
- [ ] **Step 2: Run** `node --test test/team-flow.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `flow-lead.ts`.** Wire it into `cycle` in place of `buildOne`, then delete `lib/watch/card-run.ts`, its lint ignore, and the re-exports in `lib/watch.ts`.
- [ ] **Step 4: Rework the watcher tests:**
  - **Delete** `test/watch-build.test.mjs`, which holds the tests the map marks OLD-BUILD: fix lines, stall, still-running and transcript, session comment, verdict, linger, late progress line, and `/temper:card` resume wording.
  - **Re-point** the VIA tests at a role session. The prompt assertions become `/temper:role-tech-lead <T> task=card round=1 session=… base=<b>`. Tests that needed a built branch use a `handoff` + `commit` script, or seed the branch and label directly.
  - **Re-point** imports of `lib/watch.ts` at the new homes.
  - **Keep** the DIRECT tests unchanged.
  - **`version-manager.test.mjs`:** update its `cardScript` the same way.
- [ ] **Step 5: Run** `node --test test/team-flow.test.mjs test/watch-*.test.mjs test/version-manager.test.mjs` and `pnpm exec eslint lib/watch lib/watch.ts lib/team`. Expected: PASS, with no lint ignores left.
- [ ] **Step 6: Commit** `feat(TEMPER-98): the flow lead runs cards as role sessions and never waits`.

### Task 13: the watchdog

- Model: standard
- Files: lib/watchdog/{judge,ticket,run}.ts, lib/bin/temper.ts, lib/vm/{service,install,uninstall,status,logs,update,checks}.ts, lib/paths.ts, test/watchdog.test.ts, test/watchdog-run.test.mjs, test/vm-*.test.ts (unit expectations)

**Interfaces:**
- `judge({status, now, quietMinutes, frozenMinutes, flagRaised}): Issue[]`, where `Issue = {kind: 'watcher-frozen'|'quiet-session'; since; ticket?}`. The watcher is frozen when `now - lastPollAt > frozenMinutes` (a setting, `watchdogFrozenMinutes`, default 15). A session is quiet when `now - session.lastActivityAt ≥ quietMinutes`.
- `ticketText(open: Issue[], resolved: Issue[]): string`, and `ticketMove(existing: {column}|null, open: Issue[]): 'create'|'update'|'close'|'none'`. A closed ticket is never reopened: a new issue creates a new ticket.
- `runWatchdog(o: {home, client, now, sleep, signal}): Promise<void>`, with a 60-second loop.
- A hidden `temper watchdog` verb, like `run`.
- The unit:
  - `temper-watchdog.service` (Description `temper watchdog`, `Restart=on-failure`) is written, enabled, removed, renewed and reported next to `temper-watch`.
  - `temper logs` shows both units.
  - `STATE_FILES` allows `watchdog-flag.json` and `watchdog.json`.
- [ ] **Step 1: Write the failing tests:**
  - `'a poll older than 15 minutes is a frozen watcher, and 14 minutes is not'`
  - `'the frozen threshold follows the watchdogFrozenMinutes setting'`
  - `'a 15-minute quiet session raises the flag once'`
  - `'one ticket per board with a checklist'`
  - `'all resolved closes the ticket'`
  - `'a closed ticket is never reopened'`
  - `'Kaneo down: the issue goes to events.log and the ticket is retried next loop'`
  - `'only the watchdog writes its ticket'`: the Flow lead never calls the ticket writer (a grep test over `lib/team`).
  - `'install writes and enables both units'`, in the vm tests.
- [ ] **Step 2: Run** `node --test test/watchdog.test.ts test/watchdog-run.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** The unit follows the `temper-update` timer precedent in `service.ts`.
- [ ] **Step 4: Run** those tests and `node --test test/vm-install.test.ts test/vm-uninstall.test.ts test/vm-status.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): a separate watchdog service with one ticket per board`.

### Task 14: the role skills

- Model: strong — skill text that drives every session
- Files:
  - Create: `skills/role-rules/SKILL.md` and `skills/role-{tech-lead,engineer,reviewer,qa,check,investigator}/SKILL.md`.
  - Delete: `skills/card/`.
  - Change: `test/skills-text.test.mjs`, `test/credentials-text.test.mjs`, `test/package.test.ts`.

**Interfaces:**
- Each role skill:
  - takes contract 1's arguments and loads `temper:role-rules` and `temper:progress`;
  - does one job;
  - writes its handoff (contract 2) last, commits it with the code, and ends with `done`;
  - prints one summary line for the comment.
- What each one does:
  - **Tech lead:** writes `plan.md` with contract 3's fixed lines, picks models with the Engineer rule, and sets `points`. For a Bug, it finds the root cause and shows the failing test failing. For a Spike, it does the research (`mattpocock-skills:research`) and gives `options` and a `recommendation`.
  - **Engineer:** one task, with targeted tests only, and updates the docs that ship with it. For a Bug, the failing test is committed with the fix. For a Chore, the targeted tests run after each move.
  - **Reviewer:** checks the task's diff against the plan, reads the Engineer's evidence without rerunning it, and gives each finding as `blocking|minor: <id> <text>`.
  - **QA:** loads the repo's `.claude/skills/qa/SKILL.md`, checks the card's criteria (L1), the Epic's journeys (L2) or the whole regression list (L3), and saves screenshots to the ignored `.scratch/<slug>/shots/`.
  - **Check:** loads `temper:check` in `review` mode with the full panel, the quality seat and the architecture reviewer on, and only reports.
  - **Investigator:** read-only, with no edits: it gathers evidence and writes `path`/`affects`/`cause`/`evidence`.
- `role-rules`:
  - never push, never open PRs or merge;
  - never fix tools;
  - on trouble, write only the raw error as `stuck:` and stop;
  - red tests mid-task are normal;
  - write only in the worktree and `$TMPDIR`;
  - use the board only through `temper-board`.
- [ ] **Step 1: Write the failing skill-text tests:**
  - `'every role skill writes its handoff last and ends with done'`
  - `'the tech lead writes the three fixed plan lines'`
  - `'the reviewer never reruns the engineer\'s tests'`
  - `'the investigator changes nothing'`
  - `'the check role only reports'`
  - `'role-rules forbid push, PR, merge and tool fixes'`
  - `'no file mentions /temper:card'`

  Delete the tests that read `skill('card')`. Keep the intent of each kept rule by pointing it at `role-rules` or the matching role.
- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs test/credentials-text.test.mjs test/package.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write the skills.** Take their text from `skills/card` sections (rules 21–134, Read the card, Bug, Chore, Spike, Choosing the review, the Testing step), then delete `skills/card/`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): one skill per role, replacing the card skill`.

### Task 15: `/temper:team`, the QA-file offer and the references

- Model: standard
- Files:
  - Rename `commands/project.md` to `commands/team.md`.
  - Change: `commands/setup.md`, `commands/work.md`, `skills/kinds/SKILL.md`, `skills/work-kaneo/SKILL.md`, `skills/work-refactor/SKILL.md`, `lib/safe-git.ts:121` (comment), `README.md`, `test/skills-text.test.mjs`, `test/credentials-text.test.mjs`.
- `team.md` keeps `project.md`'s startup, resume, grill, design step, tree and Go, and adds:
  - **Every size:** a bug, improvement or story becomes one card with no Initiative, and the work-kaneo switch is removed.
  - **Points:** the grill proposes 1, 2, 3, 5, 8 or 13 with the anchors, and the user confirms. An 8 or 13 is split with the user. Each card gets a `points:N` label.
  - **Size decided after the grill:** one card (its own branch and PR to main) or a project (an Initiative tree on a project branch).
  - **QA-file gate before Go:** if `.claude/skills/qa/SKILL.md` is missing on the default branch, suggest `/temper:setup`. A new app may name "the QA file comes from card X".
  - **No plan approval after Go.**
- `setup.md` gets a new pass after pass 3: offer a starter `.claude/skills/qa/SKILL.md`, covering how to run the app, its journeys and the regression list. "Five passes" becomes "Six passes". `/temper:work` stays unchanged, except where it names `/temper:project`, which becomes `/temper:team`.
- [ ] **Step 1: Write the failing skill-text tests:**
  - `'team proposes fibonacci points and builds only 5 or less'`
  - `'team checks the QA file before Go'`
  - `'team covers a single card with no initiative'`
  - `'setup offers a starter QA file'`
  - `'no file mentions /temper:project'`

  Re-point the `command('project')` tests at `command('team')`.
- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs test/credentials-text.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Make the edits.**
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-98): /temper:team for every size with points and a qa file gate`.

### Task 16: an eval case per role

- Model: standard
- Files: `evals/role-<role>-<case>/{prompt.md,graders/*.md}` for six roles (two cases each), `README.md` (how to run), `test/evals-layout.test.ts`

**Interfaces:**
- Each case is a folder with a `prompt.md` (frontmatter: `name`, `runs: 3`, `allowed_tools`) and its graders: `file_exists` and `regex` on the handoff file's contents, plus `tool_used` with `tool: Skill` matching `role-<role>`.
- Run on demand, or before a release, with `claude plugin eval . --case 'role-*' --trust-plugin`. It needs the network, so it is never in the gates.
- Before writing, confirm the frontmatter keys against `claude plugin eval --help` on this machine.
- [ ] **Step 1: Write the failing test** `test/evals-layout.test.ts`: every role has at least two `evals/role-<role>-*/prompt.md`, and each has a `graders/` folder holding at least one grader.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Write the cases.** For example, the investigator is given a fake broken `gh` and must write `path: A` and `affects: every card`; the reviewer is given a diff with a blocking bug and must write `verdict: blocking`.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `test(TEMPER-98): eval cases per role, run on demand`.

### Task 17: reshape the kept watcher functions over the limits, behaviour unchanged

- Model: standard — a refactor under existing tests
- Files: the `lib/watch/*.ts` files still in Task 3's temporary ignores, and eslint.config.js (the last ignores removed)

**Interfaces:** the exported names and behaviour are unchanged. Only the function bodies are split into named helpers in the same file, or moved to a new one-job file under `lib/watch/`. A new file is recorded as a ruling.

- [ ] **Step 1:** Run `pnpm exec eslint lib/watch` with the ignores removed, and list the failures.
- [ ] **Step 2:** Reshape one function per commit. After each, run the `test/watch-*.test.mjs` file for that area. Expected: PASS, with no test changed.
- [ ] **Step 3:** Run `pnpm exec eslint lib/watch lib/watch.ts lib/team lib/watchdog`. Expected: no errors, and no ignores left in `eslint.config.js`.
- [ ] **Step 4: Commit** each reshape as `refactor(TEMPER-98): split <function> into named steps`.

## Self-review notes

- **Spec coverage:**
  - Stories 1–12 → Task 15
  - 13–22 → Tasks 6, 9, 11 and 12
  - 23–31 → Tasks 6, 9 and 14
  - 32–39 → Tasks 5, 6, 8 and 14
  - 40–48 → Tasks 6, 8, 11 and 14
  - 49–51 → Tasks 6, 9 and 14
  - 52–64 → Tasks 8, 9, 10, 11 and 12
  - 65–76 → Tasks 7, 9 and 11
  - 77–79 → Tasks 8, 11 and 12
  - 80–84 → Task 13
  - 85–88 → the Code design and Tasks 1, 2, 3 and 17
  - 89 → Task 16
  - 90 → TEMPER-101
- **Cost limit:** kept from today (`temper limits`), and now summed across role sessions (`facts.costUsd`).
- **Not hard-wired to Claude (the user's ruling during Task 1):** plans and the core speak in tiers (`basic|standard|strong`), the `modelTiers` setting maps them to models, and sessions run through an agent runner interface with one Claude Code runner. Task 4 still had model names when Task 1 started, so it is written in tiers from the start; nothing already finished needs redoing.
- **Order (the user's ruling at the start line):** move first (Tasks 1–2), then build (3–16), then reshape what was only moved (17). Moving and changing never share a task or a commit.
