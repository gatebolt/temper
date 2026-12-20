# Targeted task checks and progress inside a task: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Card and local builds run only targeted tests inside a task, with the full gates once after the last task, and the watcher posts a line while a card session is quiet so a busy build can't look stuck.

**Architecture:** Tasks 1 and 2 are skill text, tested in `test/skills-text.test.mjs`. They tell the plan writer the Gates line is checked once after the last task, and they put one shared rule in the plan's Global Constraints, so every implementer's brief carries it. Task 3 adds a quiet-session line to the watcher's supervise loop in `lib/watch.ts`. It reads the card session's transcript with the existing agent-tree reader (`readTree`), and is tested through `runCycle` in `test/watch.test.mjs`.

**Tech Stack:** TypeScript on Node (`node --test`), Markdown skills.

**Spec:** `.scratch/fast-task-checks-progress/spec.md` (decisions on TEMPER-92).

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

## Global Constraints

- Gates: `pnpm install --frozen-lockfile; pnpm typecheck; pnpm lint; claude plugin validate .; pnpm test`.
- Commits: subject line only, with no body and no trailer (not even Co-Authored-By); lowercase, at most 80 characters, saying what changed; one logical change per commit.
- Checks inside a task: for each file you change, run only the test files that mention it (by path, file name, or the name it's known by; search `test/`). No gate command and no full `pnpm test` inside a task. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- The shared rule text below must appear **word for word**, the same in `skills/card/SKILL.md` and `skills/work-feature/SKILL.md`. Tests match on these exact phrases. Line breaks inside it are free; the words are not.

  **PLAN-WRITER** (given to `superpowers:writing-plans` before it writes):

  > Before it writes, tell it: the Gates line is checked once, after the last task; it is never a Global Constraint or a task step, and no task step runs the Gates line or the compose e2e. A criterion such as "survives a second run" is a test that does the setup twice, never a rerun of the stack.

  **GLOBAL-LINE** (added as a line of the plan's `## Global Constraints`):

  > - Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.

- The watcher's line shape, exactly: `<TICKET> <phase>: <step> — still running: <command> (<N> min)` or `<TICKET> <phase>: <step> — still working (<N> min since last line)`. `<phase>: <step>` is the part of the session's last progress line before ` — `, without the ticket. With no progress line yet it is `card: session`. The interval is 5 minutes (`5 * 60_000` ms), with no user setting.

## Review Focus

1. A transcript that is missing, unreadable, or too large (over `treeLimitBytes`): the watcher posts `still working`, never throws, and keeps supervising. (Task 3, test "a quiet session with no transcript gets a still working line".)
2. The watcher's own line must not move `lastProgress`, `lastLine`, the fix-round count or `current`'s phase. Otherwise a stall limit never fires, or "Got to:" names the watcher's line. (Task 3, test "watcher lines don't keep a stalled session alive".)
3. A running `now:` call that is itself an `Agent …` call (a controller waiting on a child): use the deepest running agent whose call isn't `Agent `. If there is none, use `still working`. (Task 3, covered by the `running` fixture, whose root waits on agents.)
4. The tree's `since` timestamps come from real transcript times, while the test clock is fake: minutes are `Math.max(0, Math.round((now - since) / 60000))`, never negative. (Task 3, asserted as `\(\d+ min\)`.)
5. A session that keeps posting its own lines never gets a watcher line. (Task 3, test "a session that keeps posting gets no watcher line".)

---

### Task 1: The card skill tells the plan writer, every implementer and the Bug path to check narrowly

**Files:**
- Modify: `skills/card/SKILL.md`, in three places:
  - the rules list (after the **Stack skills** bullet, ~l.23);
  - the **Budgets** bullet (~l.89);
  - `## Story and Improvement` steps 3 and 5 (~l.231–256).
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Produces: the PLAN-WRITER and GLOBAL-LINE text from Global Constraints, in the card skill. Task 2 copies the same words.

- [ ] **Step 1: Write the failing tests** in `test/skills-text.test.mjs`. Use the file's `skill()` helper, and squash whitespace with `.replace(/\n\s*/g, ' ')` as the neighbouring tests do.

```js
test('the card tells the plan writer the Gates line runs once, after the last task', () => {
  const c = skill('card').replace(/\n\s*/g, ' ');
  const story = c.slice(c.indexOf('## Story and Improvement'), c.indexOf('## Bug'));
  assert.match(story, /the Gates line is checked once, after the last task; it is never a Global Constraint or a task step, and no task step runs the Gates line or the compose e2e/);
  assert.match(story, /a test that does the setup twice, never a rerun of the stack/);
  assert.match(story, /- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite\./);
  assert.match(story, /may run the compose e2e once, to see them pass, never twice/);
  assert.match(story, /This overrides "run the full suite once before committing"/);
  assert.match(story, /`## Global Constraints`/);
});

test('the card controller runs every gate once after the last task, and check reuses it', () => {
  const c = skill('card').replace(/\n\s*/g, ' ');
  const story = c.slice(c.indexOf('## Story and Improvement'), c.indexOf('## Bug'));
  assert.match(story, /run every gate command once yourself/);
  assert.match(story, /before the final whole-branch review/);
});

test('every card writer checks narrowly; a reshape step keeps its gates', () => {
  const c = skill('card').replace(/\n\s*/g, ' ');
  const rules = c.slice(c.indexOf('## The rules of an unattended card'), c.indexOf('## 1. Read the card'));
  assert.match(rules, /\*\*Checks while working\.\*\*/);
  assert.match(rules, /an implementer, a fix agent or the Bug path/);
  assert.match(rules, /run only the test files that mention it/);
  assert.match(rules, /the compose e2e at most once/);
  assert.match(rules, /A reshape step keeps its own rule/);
});

test('the watcher\'s still-running lines are not progress', () => {
  const c = skill('card').replace(/\n\s*/g, ' ');
  assert.match(c, /`still running:` or `still working`/);
  assert.match(c, /they are not progress/);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test --test-name-pattern="plan writer the Gates line|controller runs every gate once after|every card writer checks narrowly|still-running lines are not progress" test/skills-text.test.mjs`
Expected: 4 failing, on the missing phrases.

- [ ] **Step 3: Write the card skill text**
  - **Rules list:** a new bullet after **Stack skills**, starting `- **Checks while working.**`. It says that whoever writes code here (an implementer, a fix agent or the Bug path) runs only the test files that mention each file it changes, never a gate command or the full suite, and the compose e2e at most once, only when it adds or changes integration or e2e tests, to see them pass. It also says the full gates run once after the last task, at `temper:check`, and at the finish-equivalent's fresh clone. It ends with: "A reshape step keeps its own rule: the Gates once on each step's commit."
  - **Budgets bullet:** append one sentence: "While a session posts no progress line for 5 minutes, the watcher posts `still running:` or `still working` lines for it, every 5 minutes; they are not progress, and they don't reset the stall clock."
  - **Story step 3:** before "Load `superpowers:writing-plans` on it", add the PLAN-WRITER text word for word. In step 3's instruction, after the pinned section is added, say: "Add this line to the plan's `## Global Constraints`:" followed by the GLOBAL-LINE as a fenced markdown block.
  - **Story step 5:** append: "After the last task, before the final whole-branch review, run every gate command once yourself; `temper:check`'s first gate run reuses it while `HEAD` hasn't moved."

- [ ] **Step 4: Run them to see them pass**

Run: the same command as Step 2. Then run `node --test test/skills-text.test.mjs`, since this file mentions `SKILL.md`.
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add skills/card/SKILL.md test/skills-text.test.mjs
git commit -m "card builds run targeted tests in a task and the gates once after the last"
```

---

### Task 2: The local build gives its plan writer the same rule

**Files:**
- Modify: `skills/work-feature/SKILL.md`, B2 (~l.120) and B3 (~l.127–155)
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Consumes: the PLAN-WRITER and GLOBAL-LINE words, which Task 1 put in the card skill.

- [ ] **Step 1: Write the failing test**

```js
test('the local build and the card give the plan writer the same check rule, word for word', () => {
  const squash = (s) => s.replace(/\n\s*/g, ' ');
  const f = squash(skill('work-feature'));
  const b2b3 = f.slice(f.indexOf('### B2. Write the plan'), f.indexOf('### B4.'));
  const c = squash(skill('card'));
  for (const phrase of [
    'the Gates line is checked once, after the last task; it is never a Global Constraint or a task step, and no task step runs the Gates line or the compose e2e',
    'a test that does the setup twice, never a rerun of the stack',
    '- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite.',
    'may run the compose e2e once, to see them pass, never twice',
  ]) {
    assert.ok(b2b3.includes(phrase), `work-feature: ${phrase}`);
    assert.ok(c.includes(phrase), `card: ${phrase}`);
  }
  assert.match(b2b3, /`## Global Constraints`/);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test --test-name-pattern="same check rule, word for word" test/skills-text.test.mjs`
Expected: FAIL on `work-feature: …`.

- [ ] **Step 3: Write the work-feature text**
  - **B2:** after "Load `superpowers:writing-plans`…", add the PLAN-WRITER text word for word.
  - **B3:** after the pinned section's fenced block, say: "Add this line to the plan's `## Global Constraints`:" followed by the GLOBAL-LINE as a fenced markdown block.
  - Keep the pinned "Handing back to temper" text as it is: existing tests match it.

- [ ] **Step 4: Run it to see it pass**

Run: `node --test test/skills-text.test.mjs`
Expected: all pass, including the existing "feature implementers test by reference…" tests.

- [ ] **Step 5: Commit**

```bash
git add skills/work-feature/SKILL.md test/skills-text.test.mjs
git commit -m "local builds give the plan writer the same targeted-check rule as cards"
```

---

### Task 3: The watcher posts a line while a card session is quiet

**Files:**
- Modify: `lib/watch.ts`:
  - `CardRun` (~l.156);
  - the `Limits` type and defaults (~l.70, ~l.183–190);
  - `startCard`'s `onLine` (~l.1386);
  - `supervise` (~l.1414–1445);
  - a new helper beside `sessionTree` (~l.1559).
- Modify: `README.md`, the `temper logs` bullet (~l.550)
- Test: `test/watch.test.mjs`

**Interfaces:**
- Consumes: `readTree(file): Tree`, `clearTreeCache()` and `AgentNode.now: { call, since } | null` from `lib/agent-tree.ts`; `findTranscript(home, sessionId, env)` from `lib/transcripts.ts`; the `treeBytes(file)` and `o.limits.treeLimitBytes` already used by `sessionTree`.
- Produces:
  - `quietMs: number` in the watcher's limits, defaulting to `5 * 60_000`. It is internal and not in `watch.json`; tests set it like `tickMs`.
  - `CardRun.lastLineAt: number | null` (when the session last posted a progress line) and `CardRun.quietPostedAt: number | null`.
  - `function quietLine(o: Options, card: Card, run: CardRun): string`, which returns the whole line, ticket included.

- [ ] **Step 1: Write the failing tests** in `test/watch.test.mjs`, next to the TEMPER-82 stall tests (~l.673). Use the existing `setup`, `runCycle`, `installFixture`, `FIXTURE_FACTS`, `MIN`, `tempDir` and `ready`/`done` helpers. Pass `limits: { stallMs: null, quietMs: 5 * MIN }` unless a test says otherwise.

```js
test('a quiet session gets a still running line naming the deepest running command, every 5 minutes', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } },
      { emit: 'build: task 2/5 — email sign-in' }, { sleep: 200 },
      { advanceClock: 6 * MIN }, { sleep: 200 }, { advanceClock: 5 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const quiet = t.events().split('\n').filter((l) => / — still running: /.test(l));
  assert.equal(quiet.length, 2, t.events());
  for (const l of quiet) assert.match(l, /^KAN-1 build: task 2\/5 — still running: pnpm test \(\d+ min\)$/);
});

test('a session that keeps posting gets no watcher line', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const steps = Array.from({ length: 4 }, (_, i) => [{ emit: `build: task ${i + 1}/4 — go` }, { sleep: 100 }, { advanceClock: 4 * MIN }]).flat();
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...steps, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.doesNotMatch(t.events(), /still (running|working)/);
});

test('a quiet session with no transcript gets a still working line', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 card: session — still working \(\d+ min since last line\)$/m);
});

test('watcher lines don\'t keep a stalled session alive', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    limits: { stallMs: undefined, quietMs: 5 * MIN }, watch: '{ "stallMinutes": 20 }',
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 200 },
      ...Array.from({ length: 5 }, () => [{ advanceClock: 5 * MIN }, { sleep: 200 }]).flat(), { sleep: 20_000 }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /still working/);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — stall 20 min. Got to: KAN-1 build: task 1/1 — start'),
    t.comments('s').join('\n'));
});
```

Check how the existing stall test sets its tick (`supervisionTick`) and whether `ready` already ends the script. Match those patterns, keeping the assertions above. The `running` fixture's deepest running agent's call is `pnpm test`: confirm it with `FIXTURE_FACTS.running` and use that value.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test --test-name-pattern="still running line|keeps posting gets no watcher line|still working line|don't keep a stalled session alive" test/watch.test.mjs`
Expected: the first, third and fourth fail (no such lines). The second may already pass; it guards against noise.

- [ ] **Step 3: Implement it**
  - **Limits:** add `quietMs` to the type, defaulting to `5 * 60_000`.
  - **`startCard`:** set `run.lastLineAt = run.started`. In `onLine`, where a `PROGRESS_LINE` is seen, also set `run.lastLineAt = o.now()` and `run.quietPostedAt = null`.
  - **`supervise`:** each tick, after the stall check and before the `initiative` skip:
    - if `t - Math.max(run.lastLineAt, run.quietPostedAt ?? 0) >= o.limits.quietMs`, call `o.post(quietLine(o, card, run))` and set `run.quietPostedAt = t`;
    - never touch `lastProgress`, `lastLine`, `current` or fix rounds.
  - **`quietLine`:**
    - `<phase>: <step>` is `run.lastLine` with the ticket prefix removed, cut before ` — `, or `card: session`.
    - Find the transcript as `sessionTree` does. With none, or bytes over `treeLimitBytes`, or any throw, return the `still working` form.
    - Otherwise walk `readTree(file).root` depth-first and pick the deepest node with `status === 'running'` (the root counts as running) whose `now` is set and whose `now.call` doesn't start with `'Agent '`. Use the first line of its call, cut to 60 characters with `…` as `nowLine` does, and minutes `Math.max(0, Math.round((o.now() - now.since) / 60000))`.
    - With no such node, use `still working (<minutes since run.lastLineAt> min since last line)`.
    - Always `clearTreeCache()` in `finally`.
  - **README:** append to the `temper logs` bullet: "While a card session posts nothing for 5 minutes, the watcher adds a line every 5 minutes, such as `ROW-46 build: task 2/5 — still running: docker compose run --rm e2e (6 min)`, so a busy build doesn't look stuck."

- [ ] **Step 4: Run them to see them pass**

Run: `node --test test/watch.test.mjs`
Expected: all pass, including the TEMPER-82 stall tests and the agent-tree comment tests.

- [ ] **Step 5: Commit**

```bash
git add lib/watch.ts test/watch.test.mjs README.md
git commit -m "the watcher posts a still running line while a card session is quiet"
```
