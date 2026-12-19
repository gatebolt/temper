# TEMPER-82: gates and Docker Stories, busy-is-progress, settable limits, session data — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `/temper:project`'s gates and Docker cards Stories, count every streamed session event as progress, make the stall time and cost limit `temper limits` settings that are off by default, and record every session's per-model tokens in a session log that `temper logs --sessions` shows.

**Architecture:** The watcher (`lib/watch.ts`) reads `watch.json` each cycle through `readWatchSettings`, so the limits become nullable settings there. The stream parser (`lib/relay.ts`) marks activity and per-model usage. `lib/transcripts.ts` sums a stopped session's tokens from its transcript files. The VM CLI (`lib/vm/`) gains a `limits` command and a `--sessions` mode for `logs`, and both follow the `auto-update` and `logs` patterns.

**Tech Stack:** Node 24 TypeScript (type-stripping), `node:test`, pnpm. Gates: `pnpm install --frozen-lockfile; pnpm typecheck; pnpm lint; claude plugin validate .; pnpm test`.

**Spec:** `.scratch/gates-stories-and-watch-limits/spec.md` (decisions in `decisions.md`, research in `research/stream-token-counts.md`, both beside it).

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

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

## Global Constraints

- Commits: subject line only, with no body and no trailer (not even Co-Authored-By); lowercase, at most 80 characters, saying what changed; one logical change per commit, and each commit passes its gates.
- Run a single test file with `node --test test/<file>` (the repo runs `.ts` and `.mjs` directly).
- No price list or cost estimate anywhere in temper. A stopped session's cost is "unknown" (`null`).
- `stallMinutes` is a positive whole number of minutes. `cardCostLimitUsd` is a positive number of US dollars. For both, an absent key (or `null`) means off. There is no default value.
- `0` for either limit is refused, with a message pointing to `off`. Docs write `temper limits cost 40`, never `$40` (the shell turns `$40` into `0`).
- With the stall time off, the supervise tick is 30 s. With it set, the tick is `min(30 s, stallMs / 4)`.
- `sessions.jsonl` lives beside `events.log` in `~/.local/state/temper-watch/` and follows its rules: a known state file, never rotated, removed by uninstall.
- Text style in docs and messages: plain words, as the existing commands and README use.

## Review Focus

- A `watch.json` written by an older temper with `"cardCostLimitUsd": 25` (the old default, written by hand): kept as a $25 limit, not dropped. → Task 3 test.
- A hand-edited `watch.json` with `"stallMinutes": "30"` (a string) or `30.5`: refused with the key named, not coerced. → Task 3 test.
- A transcript line that isn't JSON, or an assistant message without `usage` or `model`: skipped, and the rest still summed. → Task 5 test.
- A `sessions.jsonl` with a truncated last line (the watcher was killed mid-write): `temper logs --sessions` notes it and shows the rest. → Task 7 test.
- `temper limits stall 30 extra`, or `temper limits speed 3`: a usage error naming the two forms, with nothing written. → Task 4 test.

---

### Task 1: The gates card and the Docker card are Stories

**Files:**
- Modify: `commands/project.md` (section 2 step 8, around l.186–208; section 3, around l.223–228)
- Modify: `README.md` (`/temper:project` section, around l.457–460)
- Test: `test/skills-text.test.mjs` (the Docker test at ~l.92–97; add a new test)

**Interfaces:** none.

- [ ] **Step 1: Write the failing tests** in `test/skills-text.test.mjs`. Change the existing assertion `/Docker Chore[^.]*only when the app runs a service or needs one/` to `/Docker Story[^.]*only when the app runs a service or needs one/`, and add:

```js
test('project makes the gates card and the Docker card Stories, and Record the design a Chore', () => {
  const a = command('project').replace(/\s+/g, ' ');
  assert.match(a, /its first card is the gates Story/);
  assert.match(a, /add the gates Story first/);
  assert.match(a, /a Docker Story, only when the app runs a service or needs one/);
  assert.doesNotMatch(a, /gates Chore|Docker Chore/);
  assert.match(a, /a Chore titled `Record the design`/);
  const r = readme().replace(/\s+/g, ' ');
  assert.match(r, /An existing repo gets that Story too/);
});
```

Use the file's existing helpers for reading the command and the README (look at how `project()` and other README tests read them; add a `readme()` helper only if none exists).

- [ ] **Step 2: Run it to see it fail.** `node --test test/skills-text.test.mjs` → FAIL on the new assertions.

- [ ] **Step 3: Edit the text.** In `commands/project.md`, change "the gates Chore adds no compose file" to "the gates Story adds no compose file". Change "its first card is the gates Chore. It brings…" to "…the gates Story. It brings…". Change "the Chore adds an `e2e` service" to "the Story adds an `e2e` service". Change "add the gates Chore first" to "add the gates Story first". Change "and a Docker Chore, only when…" to "and a Docker Story, only when…". Change "from the Chore to the epic" to "from the Story to the epic". Where the gates and Docker cards are created, add that they get the Story contents of step 5 and type `story`. Leave every wide-refactor Chore and `Record the design` alone. In `README.md`, change "An existing repo gets that Chore too" to "An existing repo gets that Story too".

- [ ] **Step 4: Run it to see it pass.** `node --test test/skills-text.test.mjs` → PASS.

- [ ] **Step 5: Commit.** `git commit -m "make project's gates and docker cards stories, not chores"`

---

### Task 2: Every streamed event counts as progress

**Files:**
- Modify: `lib/relay.ts` (`parseStreamLine`)
- Modify: `lib/watch.ts` (`startCard`'s `onLine`, ~l.1370–1390)
- Test: `test/relay.test.mjs`, `test/watch.test.mjs`

**Interfaces:**
- Produces: `parseStreamLine(jsonText, ticket)` returns `{ lines: string[]; activity: boolean; usage?: Usage; done?: { exitOk: boolean }; versions?: Versions }`. `activity` is `true` for any line that parses as a JSON object, and `false` otherwise.

- [ ] **Step 1: Write the failing tests.**
  - In `test/relay.test.mjs`, update the existing `deepEqual`s to include `activity: true`. Add `test('any JSON event is activity, and garbage is not')`, which asserts that `activity` is `true` for a `tool_use` assistant event, a `user` tool-result event and a `system` event, and `false` for `'not json'` and `'"a string"'`.
  - In `test/watch.test.mjs`, beside "progress lines keep a card alive past the stall limit", add `test('tool events alone keep a card alive past the stall limit')`. Its script repeats 8 times `{ raw: JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } }) }, { advanceClock: 5 * MIN }, { sleep: <as every5Min uses> }`, then `...ready`, with `limits: { stallMs: 20 * MIN }`. It asserts the run takes ≥ 40 min on the clock, the card has `ready-to-land`, and there is no `watch: blocked` event. Copy `every5Min`'s shape for the sleep.

- [ ] **Step 2: Run them to see them fail.** `node --test test/relay.test.mjs test/watch.test.mjs` → FAIL.

- [ ] **Step 3: Implement.** In `parseStreamLine`, return `activity: true` on every branch reached after a successful parse to an object, and `activity: false` for the parse failure and non-object branches. In `startCard`'s `onLine`, after parsing: `if (parsed.activity) run.lastProgress = o.now();`. Progress lines keep everything else they do.

- [ ] **Step 4: Run them to see them pass.** Same command → PASS, including the existing silence test.

- [ ] **Step 5: Commit.** `git commit -m "count every streamed session event as progress"`

---

### Task 3: Stall time and cost limit become optional settings, off by default

**Files:**
- Modify: `lib/watch.ts` (`Limits` type l.67–70, `DEFAULT_LIMITS` l.182–185, `DEFAULT_SETTINGS` l.187–193, `readWatchSettings` l.266–295, `resolveOptions` l.330–345, `costOver` l.539–540, `supervise` stall check l.1410–1412)
- Modify: `skills/card/SKILL.md` (Budgets bullet, l.89–92)
- Modify: `README.md` (`### Budgets`, l.715–727; the files table's watcher settings row, l.1168)
- Test: `test/watch.test.mjs`, `test/skills-text.test.mjs`

**Interfaces:**
- Produces: `readWatchSettings()` returns `stallMinutes: number | null` and `cardCostLimitUsd: number | null`, both `null` by default.
- Produces: `export function supervisionTick(stallMs: number | null): number` in `lib/watch.ts`, giving `30_000` for `null` and `Math.min(30_000, stallMs / 4)` otherwise.
- Produces: `Limits.stallMs: number | null` and `Limits.cardCostLimitUsd: number | null`.

- [ ] **Step 1: Write the failing tests** in `test/watch.test.mjs`:
  - Update "watch.json: missing gives the defaults…": the expected object has `cardCostLimitUsd: null, stallMinutes: null`.
  - `test('watch.json: stallMinutes and cardCostLimitUsd are read, null is off, bad values are refused')`. It asserts that `{"stallMinutes": 30, "cardCostLimitUsd": 40}` reads as 30 and 40, and that `{"stallMinutes": null}` reads as `null`. For each of `stallMinutes` = `0`, `-5`, `2.5`, `"30"` it asserts a throw matching `/stallMinutes must be a positive whole number of minutes/`. For each of `cardCostLimitUsd` = `0`, `-1`, `"abc"` it asserts a throw matching `/cardCostLimitUsd must be a positive number of US dollars/`.
  - `test('a watch.json that already sets cardCostLimitUsd keeps that limit')`: `watch: '{ "cardCostLimitUsd": 25 }'` with a session costing $30 (`resultEvent: { total_cost_usd: 30, usage: {} }`) that leaves the card In Progress with no `ready-to-land` label → Blocked with `budget exceeded — cost $30.00 of $25.00`.
  - `test('with no cost limit a card is never blocked for cost')`: no watch.json, two sessions costing $1000 each, the first leaving the card In Progress → no `budget exceeded` event, and the second session runs (`t.calls().length === 2`). Pre-seed a card state with `costUsd: 5000` too, and assert the session still starts.
  - Rewrite 'silence past 20 minutes stops it' as `test('with a stall time set, silence past it stops the session')`. It passes no `limits.stallMs` (pass `limits: { stallMs: undefined }` so the setup default doesn't apply) and `watch: '{ "stallMinutes": 20 }'`, and keeps the same assertions (`stall 20 min`).
  - `test('with no stall time, hours of silence do not stop the session')`: `limits: { stallMs: undefined }`, no watch.json, script `[{ emit: 'build: task 1/1 — start' }, { advanceClock: 5 * 60 * MIN }, { sleep: 300 }, ...ready]` → `ready-to-land`, with no `watch: blocked`.
  - `test('the supervise tick is 30 s with no stall time and a quarter of it otherwise')`: `supervisionTick(null) === 30_000`, `supervisionTick(20 * MIN) === 30_000`, `supervisionTick(60_000) === 15_000`.

  In `test/skills-text.test.mjs`, add `test('the card skill budgets name no fixed stall or cost, and count any streamed event')`. Read the card skill's `**Budgets.**` bullet and assert it does not match `/20\s+minutes|\$25/`, matches `/any event the session streams/`, and matches `/temper limits/`.

- [ ] **Step 2: Run them to see them fail.** `node --test test/watch.test.mjs test/skills-text.test.mjs` → FAIL.

- [ ] **Step 3: Implement in `lib/watch.ts`.**
  - `DEFAULT_SETTINGS` gets `stallMinutes: null` and `cardCostLimitUsd: null`, typed `number | null`. `readWatchSettings` validates a present non-null `stallMinutes` with `positiveInt` (error `~/.config/temper/watch.json: stallMinutes must be a positive whole number of minutes`). It keeps the `cardCostLimitUsd` error text and now checks only non-null values. An explicit `null` stays `null`.
  - Remove `stallMs` from `DEFAULT_LIMITS`. In `resolveOptions`, after reading settings, `limits.stallMs` takes `opts.limits.stallMs` when it is not `undefined`; otherwise `settings.stallMinutes * 60_000`, or `null`. `limits.cardCostLimitUsd ??= settings.cardCostLimitUsd`. Then `limits.tickMs ??= supervisionTick(limits.stallMs)`. Move the tick line below the settings read.
  - `costOver` returns `null` when `o.limits.cardCostLimitUsd === null`.
  - In `supervise`, the stall comparison runs only when `o.limits.stallMs !== null`.
  - Fix every other use that TypeScript now flags as possibly null.

- [ ] **Step 4: Update the text.**
  - `skills/card/SKILL.md` Budgets: "The watcher sets no total time limit. It stops a session only when the VM sets a stall time with `temper limits stall`, after that long without any event the session streams (a command, a result or a message), a commit or a card move. A card's cost, summed over its sessions, is capped only when the VM sets `temper limits cost`. Each card has 3 fix rounds." Keep the fix-round text after it unchanged.
  - README `### Budgets`: two bullets, **No stall limit unless one is set** and **No cost limit unless one is set**, each saying what it does and naming `temper limits stall 30` and `temper limits cost 40`, and saying a running watcher picks a change up from its next card. Keep the fix-rounds bullet.
  - README files table, watcher settings row: list `stallMinutes` and `cardCostLimitUsd` (both set by `temper limits`, absent means no limit) beside the others.

- [ ] **Step 5: Run the tests to see them pass.** `node --test test/watch.test.mjs test/skills-text.test.mjs` → PASS.

- [ ] **Step 6: Commit.** `git commit -m "make the stall time and cost limit optional settings, off by default"`

---

### Task 4: `temper limits`, and `temper status` shows the limits

**Files:**
- Create: `lib/vm/limits-command.ts`
- Modify: `lib/vm/main.ts` (import, `COMMANDS` after `autoUpdate`)
- Modify: `lib/vm/lock.ts` (`LockedBy` gains `'limits'`)
- Modify: `lib/vm/status.ts` (a `limitsLine` beside `autoUpdateLine`, printed after it)
- Modify: `README.md` (VM command list, after `temper auto-update`)
- Test: create `test/vm-limits-command.test.ts`; modify `test/vm-status.test.ts`

**Interfaces:**
- Consumes: `readWatchSettings` (Task 3), `writeWatchKey`, `WATCH_SHOWN`, `watchFile`, `isLink`, `locked`, `appendEvent`.
- Produces: `export const limits: Command` (name `limits`). `export function limitsLine(settings: { stallMinutes: number | null; cardCostLimitUsd: number | null } | null): string` in `lib/vm/status.ts`.

Exact text:
- Show: `Stall: off. Cost per card: off.`, or `Stall: 30 min. Cost per card: $40.00.`
- Set: `Stall set to 30 min. A running watcher uses it from its next card.`, `Stall limit off. …`, `Cost per card set to $40.00. …`, `Cost limit off. …`
- Already: `The stall limit is already 30 min.` / `already off.` (and the same for cost).
- Zero: `0 isn't a limit: temper limits stall off removes it` / `… cost off removes it`, with nothing changed.
- Bad value: `stall must be a positive whole number of minutes, or off`, and `cost must be a positive number of US dollars, or off`.
- Usage error: `say which: temper limits stall <minutes>|off or temper limits cost <dollars>|off`.
- Event: `limits: stall 30 min — set by temper limits stall 30`, `limits: cost off — set by temper limits cost off`.
- Status line: `Limits: stall off, cost off — temper limits sets them`, `Limits: stall 30 min, cost $40.00 — temper limits changes them`, `Limits: unknown — ~/.config/temper/watch.json can't be read`.

- [ ] **Step 1: Write the failing tests.** In `test/vm-limits-command.test.ts`, copy the `vm()` helper from `test/vm-auto-update-command.test.ts`, with `limits: (...args) => main(['limits', ...args], t.vm)`. Tests:
  - `no argument shows both off, and the values when set`: `{}`, `null` and `{"stallMinutes": 30, "cardCostLimitUsd": 40}`.
  - `stall 30 writes stallMinutes, keeps other settings and logs it`: from `{"cardCostLimitUsd": 40}` → `{ cardCostLimitUsd: 40, stallMinutes: 30 }`, the output, and the event line.
  - `cost 40 and cost 12.5 write cardCostLimitUsd`.
  - `stall off and cost off remove the key`.
  - `setting the value it has says already and writes nothing` (the file's text is unchanged).
  - `0 is refused with a pointer to off, for stall and cost, and nothing is written`.
  - `bad values are refused and nothing is written`: `stall -5`, `stall 2.5`, `stall abc`, `cost abc`, `cost -1` → exit 1, the bad-value message, and the file unchanged.
  - `a wrong shape is a usage error`: `stall`, `stall 30 extra`, `speed 3` → the usage message.
  - `an unreadable or linked watch.json changes nothing`: invalid JSON → the read error plus `Nothing was changed.`; a symlink → `~/.config/temper/watch.json is a link; nothing was changed.`
  In `test/vm-status.test.ts`, add a test asserting the `Limits:` line for no settings and for both set, following how that file asserts the `Auto-update:` line.

- [ ] **Step 2: Run them to see them fail.** `node --test test/vm-limits-command.test.ts test/vm-status.test.ts` → FAIL.

- [ ] **Step 3: Implement `lib/vm/limits-command.ts`.** Follow `auto-update-command.ts`: read with `readWatchSettings`, refuse an unreadable file or a link, compare, then `locked(vm, 'limits', …)` to `writeWatchKey(home, key, value ?? undefined)` and `appendEvent`. Parse the value with `/^\d+$/` for stall and `/^\d+(\.\d+)?$/` for cost, before the zero check. Write `help` in the style of `auto-update`'s: the forms, that both are off by default, that the other settings are kept, that the watcher needs no restart and uses a change from its next card, and the line `Type the dollars without a $: in a shell, $40 is read as 0.` Register it in `main.ts`, and add `'limits'` to `LockedBy`.

- [ ] **Step 4: Implement `limitsLine`** in `status.ts`. Have the status command read the settings once with a try/catch, the way `readAutoUpdate` does, and print `limitsLine(...)` right after the `Auto-update:` line.

- [ ] **Step 5: README.** After the `temper auto-update` bullet: "**`temper limits`** shows the stall time and the cost limit per card, both off by default. `temper limits stall 30` stops a session after 30 minutes with no activity; `temper limits cost 40` stops building a card once its sessions have cost $40 (type it without a `$`); `off` removes either. A running watcher uses a change from its next card. See [Budgets](#budgets)."

- [ ] **Step 6: Run the tests to see them pass.** Same command → PASS. Also run `node --test test/vm-entry.test.ts` if it lists the commands.

- [ ] **Step 7: Commit.** `git commit -m "add temper limits and show the limits in temper status"`

---

### Task 5: Tokens per model, from the result or from the transcripts

**Files:**
- Modify: `lib/relay.ts` (`Usage`, `resultUsage`)
- Modify: `lib/transcripts.ts` (add `transcriptUsage`; `keepTranscript` copies subagents)
- Modify: `lib/watch.ts` (after `session.reap()` in `runCard`, ~l.1606: fill `run.usage` from the transcripts when there was no result)
- Test: `test/relay.test.mjs`, `test/transcripts.test.mjs`, `test/watch.test.mjs`

**Interfaces:**
- Produces: `export type ModelTokens = Record<string, { in: number; out: number }>`. `Usage` gains an optional `models?: ModelTokens`.
- Produces: `resultUsage` sets `models` from `modelUsage`: per model, `in = inputTokens + cacheReadInputTokens + cacheCreationInputTokens` and `out = outputTokens`, with missing figures counted as 0. It sets `{}` when there is no `modelUsage`.
- Produces: `export function transcriptUsage(file: string): Usage | null` in `lib/transcripts.ts`. It reads `file` and every `path.join(path.dirname(file), <session id>, 'subagents', '*.jsonl')`, where the session id is `path.basename(file, '.jsonl')`. Across all files it keeps the **last** line per `message.id` among `type: 'assistant'` lines that have `message.usage` and `message.model`. It sums per model `in = input_tokens + cache_read_input_tokens + cache_creation_input_tokens` and `out = output_tokens`, and returns `{ input_tokens, output_tokens, cost_usd: null, models }`, with the totals summed over the models. It returns `null` when `file` doesn't exist or no message counted. Lines that aren't JSON are skipped.
- Produces: `keepTranscript` also copies `<dir>/<id>/subagents/*.jsonl` to `<stateDir>/transcripts/<ticket>/<id>/subagents/`. Its return value (the main file's path) is unchanged.

- [ ] **Step 1: Write the failing tests.**
  - `test/relay.test.mjs`: extend 'a result counts every model in modelUsage…' to assert `usage.models` per model. Add that a result with no `modelUsage` gives `models: {}`.
  - `test/transcripts.test.mjs`:
    - `transcriptUsage counts each message once, by its last copy`: a main file where `msg_1` appears twice (output 4, then 197) and `msg_2` once → out 197 + msg_2's, not 4 + 197.
    - `transcriptUsage adds the subagents' transcripts, per model`: a main file with `claude-opus-5-5` messages, plus `<id>/subagents/agent-a.jsonl` with `claude-haiku-5-5` messages → two model entries with their sums, and totals equal to their sum.
    - `transcriptUsage skips lines that are not JSON or lack usage or model, and is null with nothing to count`: also covers a missing file → `null`.
    - Extend `keepTranscript copies it…` to assert the subagent file is copied under `<id>/subagents/`, and that no subagent folder is fine.
  - `test/watch.test.mjs`: `test('a stopped session records its tokens from its transcript, with cost unknown')`. With `watch: '{ "stallMinutes": 20 }'` and `limits: { stallMs: undefined }`, the script is `[{ transcript: <two JSONL assistant lines for msg_1 (claude-opus-5-5, input 10, cache_read 90, output 50)> }, { emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }]`. Assert the session comment contains `tokens in 100 / out 50` and `cost unknown`. Check how the `transcript` action and the stall test combine, and how other tests read time entries; assert the time entry the same way if there is a helper.

- [ ] **Step 2: Run them to see them fail.** `node --test test/relay.test.mjs test/transcripts.test.mjs test/watch.test.mjs` → FAIL.

- [ ] **Step 3: Implement** `ModelTokens`, `models` in `resultUsage`, `transcriptUsage`, and the subagent copy in `keepTranscript`. In `runCard`, right after `await session.reap();` (before `account`): `if (!run.result) { const file = findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env); run.usage = (file && transcriptUsage(file)) ?? run.usage; }`.

- [ ] **Step 4: Run them to see them pass.** Same command → PASS.

- [ ] **Step 5: Commit.** `git commit -m "record tokens per model, from the transcripts when a session is stopped"`

---

### Task 6: The session log, `sessions.jsonl`

**Files:**
- Modify: `lib/paths.ts` (`statePaths` gains `sessions`; `STATE_FILES` matches `sessions.jsonl` with the same suffixes as `events.log`)
- Create: `lib/session-log.ts`
- Modify: `lib/watch.ts` (`postSessionComment` appends the line before posting; it gains a `temper: string | null` field, which both callers pass as `m.version`)
- Test: `test/paths.test.mjs`, create `test/session-log.test.mjs`, `test/watch.test.mjs`

**Interfaces:**
- Consumes: `Usage` with `models` (Task 5), `sessionOutcome`.
- Produces: `export type SessionRecord = { at: string; repo: string; ticket: string; type: string | null; session: string; temper: string | null; minutes: number; outcome: string; tokens: ModelTokens; costUsd: number | null }`.
- Produces: `export function appendSession(record: SessionRecord, { home, secrets }: { home?: string; secrets?: string[] }): void`. It writes one `JSON.stringify(record)` line, redacted with `redact`, to `statePaths(home).sessions`, creating the folder as `appendEvent` does.
- Produces: `export function readSession(line: string): SessionRecord | null` (null for a line that isn't a JSON object with a string `ticket` and `at`). Task 7 uses it.

- [ ] **Step 1: Write the failing tests.**
  - `test/paths.test.mjs`: `isStateName('sessions.jsonl')` is true, and so is `isStateName('sessions.jsonl.tmp')`. `statePaths(h).sessions` ends in `temper-watch/sessions.jsonl`.
  - `test/session-log.test.mjs`: `appendSession` appends one line per call, and the lines read back with `readSession`. A secret inside `outcome` is redacted. `readSession('{"at":')` and `readSession('[]')` are `null`.
  - `test/watch.test.mjs`: `test('each session adds one line to sessions.jsonl')`. Run a card session whose result is `resultEvent: { total_cost_usd: 0.6, modelUsage: { 'claude-opus-5-5': { inputTokens: 10, cacheReadInputTokens: 90, outputTokens: 50 } } }` and that ends ready to land. Read `join(t.state, 'sessions.jsonl')` and assert one line with `ticket: 'KAN-1'`, `type: 'story'`, `repo` equal to the board's repo, a `session` matching the uuid shape, `minutes` a number, `outcome: 'ready to land'`, `tokens: { 'claude-opus-5-5': { in: 100, out: 50 } }`, `costUsd: 0.6`, and `temper` as the watcher reports its version. Add a stalled session too: its line has `outcome: 'stalled'` and `costUsd: null`.

- [ ] **Step 2: Run them to see them fail.** `node --test test/paths.test.mjs test/session-log.test.mjs test/watch.test.mjs` → FAIL.

- [ ] **Step 3: Implement** `lib/session-log.ts` and the paths change. In `postSessionComment`, compute `outcome` once, then `appendSession({ at: new Date(o.now()).toISOString(), repo: ctx.host.repo, ticket: card.ticket, type: card.type ?? null, session: run.sessionId, temper, minutes: Math.round(ms / 60_000), outcome, tokens: run.usage?.models ?? {}, costUsd: run.usage?.cost_usd ?? null }, { home: o.home, secrets: o.secrets() })` inside a try/catch that posts `watch: note — session log not written: <first line>` on failure. Then post the comment. Use the version text form the session comment's versions line already uses, or `null`.

- [ ] **Step 4: Run them to see them pass.** Same command → PASS. Also run `node --test test/vm-uninstall.test.ts`, since uninstall uses `isStateName`.

- [ ] **Step 5: Commit.** `git commit -m "write one line per card session to sessions.jsonl beside events.log"`

---

### Task 7: `temper logs --sessions`

**Files:**
- Modify: `lib/vm/events.ts` (`recentEvents` takes the file to read: `recentLines(file: string, count, isWanted)`, and `recentEvents(home, …)` calls it with `statePaths(home).events`)
- Modify: `lib/vm/logs.ts` (a `--sessions` option; a `sessionRow` formatter; the sessions path in `run`; the help text)
- Modify: `README.md` (the `temper logs` bullet; the files table gains a row for `sessions.jsonl`)
- Test: `test/vm-logs.test.ts`

**Interfaces:**
- Consumes: `readSession`, `SessionRecord` (Task 6), `statePaths(home).sessions`.
- Produces: `export function sessionRow(r: SessionRecord): string` in `lib/vm/logs.ts`: `` `${r.ticket}  ${r.type ?? '—'}  ${r.minutes} min  ${r.outcome}  ${tokens}  ${cost}` ``. `tokens` is each model as `<model> in <n> / out <n>` with `toLocaleString('en-US')` numbers, joined by ` · `, or `tokens unknown` when the map is empty. `cost` is `$0.60`, or `cost unknown`. The time and day headers come from the existing `printer`, with `at = Date.parse(r.at)`.

- [ ] **Step 1: Write the failing tests** in `test/vm-logs.test.ts`. Write `sessions.jsonl` beside the events file in `setUp` from a new `sessions?: string` option, then:
  - `--sessions --no-follow shows one readable row per session`: two records → two rows, in the local time and with the day header as event lines have, one with `cost unknown` and `tokens unknown`.
  - `--sessions ROW-45 shows only that card's sessions`: records for `ROW-45`, `ROW-450` and `XROW-45` → only `ROW-45`.
  - `--sessions notes a line it can't read and shows the rest`: a truncated last line → stderr `temper: skipped a line of sessions.jsonl it can't read` (once per run), and the other rows.
  - `--sessions with no file or no rows says nothing is logged yet`: `no sessions logged yet` or `no sessions logged yet about ROW-45`.
  - `--sessions follows new rows`: start it without `--no-follow`, append a record, and wait for its row. Then stop, following how the existing follow tests stop and check the `tail` pid. It does not run journalctl (assert no journalctl call in the pids, or follow how a test asserts the journal isn't read).

- [ ] **Step 2: Run them to see them fail.** `node --test test/vm-logs.test.ts` → FAIL.

- [ ] **Step 3: Implement.** Generalise `recentEvents` into `recentLines(file, …)`. In `logs.run`, when `--sessions` is set: read the last 50 wanted lines of `statePaths(vm.home).sessions` with `recentLines`. A line is wanted when `readSession(line)` is null (so it can be noted) or its `ticket` equals the given ticket, case-insensitive. Print the rows with `printer`, then, unless `--no-follow`, `follow` it with `tail -c +<end+1> -F <file>`, the same way the events file is followed, with no journal. Update `help` to `Usage: temper logs [--sessions] [<ticket>] [--no-follow]`, with a paragraph saying what `--sessions` shows.

- [ ] **Step 4: README.** In the `temper logs` bullet add: "`temper logs --sessions` shows one row per card session instead (ticket, type, minutes, outcome, tokens per model and cost), and takes a ticket and `--no-follow` the same way." In the files table add "| Watcher session log | `~/.local/state/temper-watch/sessions.jsonl` | the same as the event log; one JSON line per card session; `temper logs --sessions` shows it |" after the event log row.

- [ ] **Step 5: Run the tests to see them pass.** `node --test test/vm-logs.test.ts` → PASS.

- [ ] **Step 6: Commit.** `git commit -m "add temper logs --sessions, showing the session log like the event log"`
