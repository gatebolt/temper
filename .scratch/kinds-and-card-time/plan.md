# Kinds and card time Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/temper:ticket` and `/temper:project` grill by the kind of work (with an architecture step for big asks and `/temper:overhaul` retired), and the watcher logs a Kaneo time entry for every card session and land.

**Architecture:** A new shared skill `temper:kinds` holds the classification; both commands load it. The board module gains one Kaneo call (`POST /time-entry`), and the watcher calls it after `runCard`'s session and after each land. `temper-review-plan` gains a `docs only` line that the card skill's Chore section branches on.

**Tech Stack:** Node ESM (`.mjs`), `node --test`, Markdown commands and skills for Claude Code.

**Spec:** `.scratch/kinds-and-card-time/spec.md` (Kaneo facts: `.scratch/kinds-and-card-time/research/kaneo-time-entries.md`)

## Global Constraints

- Gates: `claude plugin validate .; node --test 'test/*.test.mjs'`.
- Commits: subject line only, no body, no trailer (not even Co-Authored-By); lowercase, at most 80 characters; one logical change per commit, each passing its gates.
- Time-entry descriptions are exactly `temper: card session — tokens in <n> / out <n>, $<cost>` and `temper: landing — landed` / `temper: landing — failed: <reason>`; `<cost>` formatted by the watcher's existing `dollars()`.
- A time-entry failure posts `watch: note — time entry for <ticket> failed: <reason>` and nothing else: never blocks, never retries.
- The existing per-session `Duration … min, tokens …, cost …` comment and `cardCostLimitUsd` stay unchanged.
- Review plan line is exactly `docs only: yes|no (<reason>)`, printed fourth.
- The docs-only comment is exactly `Live test: skipped — docs only`.
- No file may mention `/temper:overhaul` or `commands/overhaul.md` once Task 6 lands.
- `.claude-plugin/plugin.json` version `0.15.0`.
- Prose in commands and skills follows the house style already there: short sentences, numbered steps, a `Done when` line per section.

## Review Focus

1. A session whose result never arrived (`run.usage` null, crashed claude): it must still log an entry with tokens 0 / $0.00, not throw. Test in Task 2.
2. A Kaneo refusal of the time entry must not stop the per-session comment or the Blocked verdict that follows it. Test in Task 2 (refusal case asserts the comment still lands).
3. A land that is skipped (`skip: true`) or aborted logs nothing; only `ok` or a real failure does. Test in Task 2.
4. A diff whose only changes are under `.scratch/` is not docs-only (nothing changed). Test in Task 3.
5. A docs-only diff that also touches `.claude/temper.md` or a `.json` config is not docs-only. Test in Task 3.

---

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

---

### Task 1: Board can log a time entry

**Files:**
- Modify: `lib/board.mjs` (inside `createBoard`, beside `comment`; add to the returned object)
- Modify: `test/helpers/fake-kaneo.mjs` (state `timeEntries: []`, `refuseTimeEntries: false`; route `POST time-entry`)
- Test: `test/board.test.mjs`

**Interfaces:**
- Produces: `board.timeEntry(ref, { start, end, description })` — `ref` as `comment` takes it (card id or `#n`/ticket); `start`, `end` are `Date` or epoch ms; resolves to Kaneo's created entry. Sends `POST /time-entry` with `{ taskId: card.id, startTime: new Date(start).toISOString(), endTime: new Date(end).toISOString(), description }`. Logs event `#<n> board: time entry`.
- Produces (fake): `fake.state.timeEntries` (array of posted bodies plus `id`), `fake.state.refuseTimeEntries` (when true, answers 403 `{ message: 'missing task:update permission', code: 'FORBIDDEN' }`). The route validates `taskId` names a task (404 otherwise) and `startTime <= endTime` (400 otherwise), like Kaneo.

- [ ] **Step 1: Write the failing test** in `test/board.test.mjs`, using the file's existing boot/client helpers:

```js
test('timeEntry posts the card, ISO start and end, and the description', async () => {
  // boot(); a card in the project; board = createBoard({ client, projectId: project.id, workspaceId: 'ws1' })
  await board.timeEntry(card.id, { start: Date.UTC(2026, 11, 17, 9), end: Date.UTC(2026, 11, 17, 9, 30), description: 'temper: x' });
  assert.deepEqual(fake.state.timeEntries.map(({ id, ...e }) => e), [
    { taskId: card.id, startTime: '2026-12-17T09:00:00.000Z', endTime: '2026-12-17T09:30:00.000Z', description: 'temper: x' },
  ]);
});
test('timeEntry rejects when Kaneo refuses it', async () => {
  fake.state.refuseTimeEntries = true;
  await assert.rejects(board.timeEntry(card.id, { start: 0, end: 1, description: 'x' }), /task:update/);
});
```

- [ ] **Step 2: Run** `node --test test/board.test.mjs` — expect FAIL (`board.timeEntry is not a function`).
- [ ] **Step 3: Implement** the fake route and `timeEntry` as in Interfaces.
- [ ] **Step 4: Run** `node --test test/board.test.mjs` — expect PASS.
- [ ] **Step 5: Commit** `git commit -m "board: log a kaneo time entry on a card"`.

### Task 2: Watcher logs work time for sessions and lands

**Files:**
- Modify: `lib/watch.mjs` — `runCard` (after the existing per-session comment) and `landAll` (around `o.land(...)`)
- Test: `test/watch.test.mjs`

**Interfaces:**
- Consumes: `ctx.board.timeEntry(ref, { start, end, description })` from Task 1.
- Produces: internal helper `logTime(o, ctx, card, start, end, description)` in `lib/watch.mjs`: awaits `ctx.board.timeEntry(card.id, …)`; on any throw posts `watch: note — time entry for ${card.ticket} failed: ${firstLine(err)}` via `o.post` and returns.

Behaviour:
- `runCard`: after the `Duration …` comment, `logTime` from `run.started` to `run.started + ms`, description `temper: card session — tokens in ${usage.input_tokens ?? 0} / out ${usage.output_tokens ?? 0}, ${dollars(usage.cost_usd ?? 0)}`. Skip only when `run.started` is null (the session never spawned). The comment is posted before the entry, so a refused entry can't cost the comment.
- `landAll`: note `o.now()` before `o.land`; after it, when `result?.ok` log `temper: landing — landed`; when `result && !result.ok && !result.skip && !result.aborted` log `temper: landing — failed: ${result.reason}`; otherwise log nothing. Log before the fix-round branch.

- [ ] **Step 1: Write the failing tests** in `test/watch.test.mjs`, reusing `setup`, `runCycle`, `ready`, `failingLand` and `t.comments`:

```js
const entriesOf = (t, key) => fake.state.timeEntries.filter((e) => e.taskId === t.tasks[key].id); // use the file's fake handle

test('a card session logs one time entry with its tokens and cost', async () => {
  const resultEvent = { total_cost_usd: 1.25, modelUsage: { a: { inputTokens: 1010, outputTokens: 205 } } };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, { resultEvent }] } });
  await runCycle(t.opts);
  const [entry, ...rest] = entriesOf(t, 's');
  assert.equal(rest.length, 0);
  assert.equal(entry.description, 'temper: card session — tokens in 1010 / out 205, $1.25');
  assert.ok(Date.parse(entry.startTime) <= Date.parse(entry.endTime));
  assert.ok(t.comments('s').some((c) => c.includes('Duration ')));
});
test('a session with no result still logs its time, at zero tokens', /* script without result event; expect 'tokens in 0 / out 0, $0.00' */);
test('a refused time entry is a note, and the card goes on', async () => {
  // fake.state.refuseTimeEntries = true before runCycle; story moves Done
  // assert: events match /watch: note — time entry for KAN-1 failed: /, card is Done, Duration comment present
});
test('a land logs one landing entry', /* card labelled ready-to-land; default land succeeds → description 'temper: landing — landed' */);
test('a failed land logs its reason', /* land: failingLand → 'temper: landing — failed: <failingLand's reason>' */);
test('a skipped land logs nothing', /* land returning { ok: false, skip: true, reason: 'x' } → no landing entry */);
```

- [ ] **Step 2: Run** `node --test test/watch.test.mjs` — expect the new tests to FAIL (no entries).
- [ ] **Step 3: Implement** `logTime` and the two call sites as in Behaviour.
- [ ] **Step 4: Run** `node --test test/watch.test.mjs` — expect PASS, existing tests included.
- [ ] **Step 5: Commit** `git commit -m "watch: log a kaneo time entry for every card session and land"`.

### Task 3: Review plan says when a diff is docs only

**Files:**
- Modify: `lib/review-plan.mjs` (`reviewPlan` return), `bin/temper-review-plan` (fourth line)
- Test: `test/review-plan.test.mjs`

**Interfaces:**
- Produces: `reviewPlan(...)` returns also `docsOnly: boolean` and `docsOnlyReason: string`. `docsOnly` is true when at least one changed file is outside `.scratch/` and every such file passes the existing `isDocs`. Reasons: `'every change is docs'`, `'the diff changes <first non-docs file>'`, `'nothing outside .scratch changed'`.
- Produces: CLI prints a fourth line `docs only: yes|no (<reason>)`; `--json` carries both fields.

- [ ] **Step 1: Write the failing tests** with the file's `repo()`/`commit()` helpers:

```js
test('a branch of only docs is docs only', () => {
  // commit { 'docs/architecture.md': '# a\n', 'docs/adr/0001-store.md': '# b\n' }
  // reviewPlan({ cwd }).docsOnly === true; reason 'every change is docs'
});
test('one code file makes it not docs only', /* + 'lib/x.mjs' → false, reason names lib/x.mjs */);
test('config beside docs is not docs only', /* docs + '.claude/temper.md' change → false */);
test('only .scratch changes are not docs only', /* '.scratch/s/spec.md' only → false, 'nothing outside .scratch changed' */);
test('the CLI prints the docs only line fourth', /* run BIN --cwd; 4th line matches /^docs only: yes \(every change is docs\)$/ */);
```

- [ ] **Step 2: Run** `node --test test/review-plan.test.mjs` — expect FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** `node --test test/review-plan.test.mjs` — expect PASS.
- [ ] **Step 5: Commit** `git commit -m "review-plan: say when a diff is docs only"`.

### Task 4: Card skill runs a docs-only Chore and reads the design

**Files:**
- Modify: `skills/card/SKILL.md` — `## Chore`, `## Choosing the review` (the plan is now four lines), and the start of the Story and Improvement, Bug and Chore pipelines
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Consumes: the `docs only:` line from Task 3.

Content to add:
- `## Choosing the review`: it prints four lines; the fourth, `docs only: yes|no (<reason>)`.
- `## Chore`: a paragraph after step 2: run `temper-review-plan --cwd .` once the docs are written; when it says `docs only: yes`, the pin has nothing to cover and passes, the reshape is one step that adds the docs, no tests are added, no coverage figure is stated, and the Testing step is replaced by a comment `Live test: skipped — docs only`. The baseline, `temper:check` and the finish-equivalent's fresh-clone gates still run.
- In the Story and Improvement, Bug and Chore pipelines (or once in `## 1. Read the card` if that is where all three start): when `docs/architecture.md` exists in the worktree, read it before planning, and follow it; a card that must depart from it says why in a Decisions line.

- [ ] **Step 1: Write the failing test** in `test/skills-text.test.mjs`:

```js
test('the card skill runs a docs-only Chore without tests or a live run', () => {
  const chore = skill('card').split('## Chore')[1].split('\n## ')[0].replace(/\n\s*/g, ' ');
  assert.match(chore, /`docs only: yes`/);
  assert.match(chore, /no tests are added/);
  assert.match(chore, /`Live test: skipped — docs only`/);
  assert.match(chore, /baseline, `temper:check` and the finish-equivalent's fresh-clone gates still run/);
});
test('card sessions read docs/architecture.md before planning', () => {
  assert.match(skill('card').replace(/\n\s*/g, ' '), /`docs\/architecture\.md` exists[^.]*read it before planning/);
});
```

- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs` — expect FAIL.
- [ ] **Step 3: Edit** `skills/card/SKILL.md` as in Content.
- [ ] **Step 4: Run** `node --test test/skills-text.test.mjs` — expect PASS.
- [ ] **Step 5: Commit** `git commit -m "card: docs-only chores skip tests and the live run; read the design"`.

### Task 5: The kinds skill and the grills that load it

**Files:**
- Create: `skills/kinds/SKILL.md` (frontmatter `name: kinds`, description `"Settles the kind of an ask — bug, improvement, feature, refactor, new app or research — and the grill questions, card types and design step that kind needs. Load when /temper:ticket or /temper:project tells you to."`)
- Modify: `commands/ticket.md` (section 2), `commands/project.md` (section 2, a new architecture step, a wide-refactor part, section 3's Chores)
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Produces: `temper:kinds`, holding, in this order:
  1. **The first question**: a proposed kind, which the user confirms, asked as question 1 of round 1.
  2. **The kinds table** exactly as in the spec's Implementation Decisions.
  3. **Each kind's questions**, by reference, each written as ``${CLAUDE_PLUGIN_ROOT}/commands/<name>.md``, section ``<heading>`` — bug: `commands/bug.md` section `## 2. The grill`; feature and improvement: `commands/feature.md` section `### A2. The grill`; refactor: `commands/refactor.md` section `## 3. The grill`. Read at grill time; ask only the questions, not the worktree or spec steps around them. Research: the question, what evidence would decide it, the cards it affects.
  4. **Switching**: say *This is really a <kind>: switching*, keep the grill record, ask the new kind's questions. From `/temper:ticket`, a switch to new app or a wide refactor (or a feature that needs the design step) uses the ticket's existing switch to `/temper:project`.
  5. **The design step's trigger**: new app; a wide refactor; a feature that changes the data model, a public API or a cross-module interface. `/temper:project` only.
- `commands/ticket.md` section 2: load `temper:kinds` first; the type follows the kind; research creates `type:spike` (a Spike's contents: question, investigation, decision, affected cards); the "Too big" switch also fires for the kinds the skill says need a project.
- `commands/project.md`:
  - Section 2: load `temper:kinds` first; after the kind is confirmed, `card-label --json '{"ref":"<initiative>","name":"kind:<kind>"}'`.
  - New step **The design**, before any card is drafted, when the kind needs it: write a `## Design` section into the Initiative (modules and interfaces, data model, seams, decisions with reasons), show it, ask once *Design OK?*; no cards are drafted until yes; a no revises the design. Then the tree's first card: a Chore `Record the design` with the Initiative as parent, whose body says to commit `docs/architecture.md` from the `## Design` section and ADRs in `mattpocock-skills:domain-modeling`'s format, behaviour unchanged, no tests; at the go it is linked as a blocker of every epic, as the gates Chore is.
  - New part **A wide refactor**: the grill settles the target shape, the seams, which callers move in batches that can each land alone, and what's out, with `mattpocock-skills:codebase-design` as its vocabulary; behaviour stays exactly as it is; code that moves with no test covering it is named, and a Story pinning it comes first; the cards are Chores in the order add the new shape beside the old, move the callers across in batches, delete the old, each green; it ends in the one project PR every project gets.
  - Section 3: the `Record the design` Chore is linked as a blocker of every feature epic alongside the gates and Docker Chores.

- [ ] **Step 1: Write the failing tests** in `test/skills-text.test.mjs`:

```js
test('every grill section the kinds skill points to exists', () => {
  const refs = [...skill('kinds').matchAll(/`\$\{CLAUDE_PLUGIN_ROOT\}\/commands\/(\w+)\.md`, section `(#+ [^`]+)`/g)];
  assert.deepEqual(refs.map((r) => r[1]).sort(), ['bug', 'feature', 'refactor']);
  for (const [, name, heading] of refs) assert.ok(command(name).split('\n').includes(heading), `${name}: ${heading}`);
});
test('ticket and project load the kinds skill first', () => {
  for (const name of ['ticket', 'project']) assert.match(command(name), /Load `temper:kinds`/);
});
test('project asks Design OK? before drafting cards, and records the design first', () => {
  const p = command('project').replace(/\n\s*/g, ' ');
  assert.match(p, /\*Design OK\?\*/);
  assert.match(p, /no cards are drafted until yes/i);
  assert.match(p, /`Record the design`/);
  assert.match(p, /`docs\/architecture\.md`/);
  assert.match(p, /`kind:<kind>`/);
});
test('project plans a wide refactor as expand and contract', () => {
  assert.match(command('project').replace(/\n\s*/g, ' '), /add the new shape beside the old, move the callers across in batches, delete the old/);
});
```

- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs` — expect FAIL.
- [ ] **Step 3: Write** `skills/kinds/SKILL.md` and edit both commands as in Interfaces.
- [ ] **Step 4: Run** `node --test test/skills-text.test.mjs test/credentials-text.test.mjs` and `claude plugin validate .` — expect PASS.
- [ ] **Step 5: Commit** `git commit -m "ticket and project: grill by kind, with a design step for big asks"`.

### Task 6: Retire /temper:overhaul, document, bump to 0.15.0

**Files:**
- Delete: `commands/overhaul.md`
- Modify: `commands/refactor.md` ("Too wide" stop → recommend `/temper:project`, which plans it as Chores on one project branch and one PR), `skills/progress/SKILL.md` (drop "overhaul part B" and `` `overhaul` `` from the examples), `README.md` (every overhaul mention found by `grep -n -i overhaul README.md`: its walkthrough, resume notes, the `### /temper:overhaul` section, the comparison table's column, the scratch table row, the design notes, the layout tree entry; add the kinds grill and design step under `/temper:ticket`/`/temper:project`, and a line on time entries where the watcher's per-session comment is described), `.claude-plugin/plugin.json` (`"version": "0.15.0"`)
- Test: `test/skills-text.test.mjs`

- [ ] **Step 1: Write the failing test**:

```js
test('no file mentions the retired overhaul command', () => {
  const out = spawnSync('git', ['grep', '-n', '-i', '-E', 'temper:overhaul|commands/overhaul\\.md|/overhaul', '--', ':!.scratch', ':!test/skills-text.test.mjs'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(out.stdout, '');
});
```

- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs` — expect FAIL listing README and refactor lines.
- [ ] **Step 3: Make the changes** in Files. Remove the README's overhaul table column cleanly (every row loses one cell).
- [ ] **Step 4: Run** `node --test test/skills-text.test.mjs` and `claude plugin validate .` — expect PASS; `git grep -n -i overhaul -- ':!.scratch' ':!test/skills-text.test.mjs'` prints nothing.
- [ ] **Step 5: Commit** `git commit -m "retire /temper:overhaul, document kinds and time entries, bump to 0.15.0"`.
