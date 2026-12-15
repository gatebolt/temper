# Builders Follow the Grill's Decisions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

**Goal:** `/temper:auto`'s cards carry the grill's decisions as binding Constraints and an Out of scope list, card sessions remove any breach before landing, a fixed list of welcome extras is never flagged, and Docker applies only where the app runs or needs a service.

**Architecture:** Prompt-text changes only, in `commands/auto.md` (what the grill writes on cards) and `skills/card/SKILL.md` (how a card session builds, reviews and tests). Each rule is pinned by a wording test in `test/skills-text.test.mjs`, the existing seam.

**Tech Stack:** Markdown prompts; Node's built-in test runner (`node --test`).

**Spec:** `.scratch/builders-follow-grill-decisions/spec.md`

## Global Constraints

- Only `commands/auto.md`, `skills/card/SKILL.md`, `.claude-plugin/plugin.json` and `test/skills-text.test.mjs` change. `skills/check`, `skills/finish`, `skills/start`, every other command and `lib/` stay untouched (R3).
- Gates: `claude plugin validate .; node --test 'test/*.test.mjs'` — all green after every task (`test/credentials-text.test.mjs` scans the same two prompt files).
- Commits: subject line only, no body, no trailer (not even Co-Authored-By); lowercase, at most 80 characters; one logical change per commit.
- Prose style: match the files' existing voice — short declarative sentences, plain words, `**Bold lead.**` bullets in the card skill's rules list.
- Version: `.claude-plugin/plugin.json` goes from `0.10.0` to `0.11.0`.
- The welcome extras, exactly these five: validating config and environment input with a clear error (such as PORT); graceful shutdown on SIGINT/SIGTERM; coverage thresholds and test-runner config; clearer error messages and `--help` text; tests beyond the acceptance criteria.
- Extras' limits: an extra never adds a dependency, a service, a deployment or infrastructure file (Dockerfile, compose, CI) or a user-visible feature; a card's Constraint beats an extra.
- Test-first and the 90% changed-line coverage are never ruled out.

## Review Focus

1. A leftover sentence still says every project needs `docker compose` (auto.md step 7, the card skill's rules list, the testing standard) — Task 1 and Task 3 each assert its absence.
2. The "Only this card changes … becomes a new card in Backlog" rule read as covering a breach — Task 2 pins the sentence that excludes breaches.
3. A welcome extra that adds a Dockerfile or a dependency read as allowed — Task 2 pins the limits next to the list.
4. The Epic in Testing live run under No Docker — it reuses the Testing step's wording ("as in the Testing step"), so Task 3's Testing-step test covers it; Task 3 also asserts the epic step still points there.
5. An older card with no `## Constraints` section — Task 2 pins "has no constraints".

---

### Task 1: The grill writes Constraints and Out of scope, and settles the service question

**Files:**
- Modify: `commands/auto.md` (section 2 step 4's card contents; step 7; section 3's existing-repo paragraph)
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Produces: the card sections `## Constraints` and `## Out of scope`, and the Constraint wording `No Docker: <reason>`, which Tasks 2 and 3 refer to by those exact names.

- [ ] **Step 1: Write the failing tests** (append to `test/skills-text.test.mjs`)

```js
const auto = () => readFileSync(join(ROOT, 'commands', 'auto.md'), 'utf8').replace(/\n\s*/g, ' ');

test('the grill writes Constraints and Out of scope on every story, bug and chore', () => {
  const a = auto();
  for (const type of ['Story', 'Bug', 'Chore']) {
    const entry = a.slice(a.indexOf(`**${type}:**`), a.indexOf('- **', a.indexOf(`**${type}:**`) + 4));
    assert.match(entry, /Out of scope/, type);
    assert.match(entry, /Constraints/, type);
  }
  assert.match(a, /Constraints[^.]*copied word for word from the Initiative's grill record/);
});

test('the grill settles whether the app runs or needs a service, and docker follows it', () => {
  const a = auto();
  assert.match(a, /runs a service[^.]*or needs one to run against/);
  assert.match(a, /`No Docker: <reason>` is a Constraint on every card/);
  assert.doesNotMatch(a, /Every project needs a working `docker compose` setup/);
  assert.match(a, /Docker Chore[^.]*only when the app runs a service or needs one/);
});

test('the grill can rule out a standard, but never test-first or coverage', () => {
  const a = auto();
  assert.match(a, /rule out any other temper standard/);
  assert.match(a, /Test-first and the 90% changed-line coverage are never ruled out/);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test test/skills-text.test.mjs`
Expected: the three new tests FAIL; the existing ones pass.

- [ ] **Step 3: Edit `commands/auto.md`**

- Step 4's card contents: Story becomes "user-story line, acceptance criteria, Out of scope, Constraints, task checklist, …"; Bug becomes "repro, expected vs actual, Out of scope, Constraints, root cause, regression-test link"; add a Chore entry: "scope, Out of scope, Constraints, task checklist, Decisions, review record". Then one sentence: `Constraints` are the grill decisions that bind the card, each with its reason, copied word for word from the Initiative's grill record; `Out of scope` says what the card must not add.
- Step 7: before the Foundations text, the grill settles and records one decision — whether the app runs a service (a server, API or UI reached over the network) or needs one to run against (a database, queue or cache). Either way keeps today's compose text. Neither: `No Docker: <reason>` is a Constraint on every card; the gates Chore adds no compose file and no `e2e` service, and the `Gates:` line runs the integration and e2e tests directly. Remove "Every project needs a working `docker compose` setup." and make the compose sentences conditional on the service case.
- Step 7 (end): the grill can rule out any other temper standard the same way, as a Constraint with its reason. Test-first and the 90% changed-line coverage are never ruled out.
- Section 3, existing repo: "a Docker Chore if there is no compose file" becomes "a Docker Chore, only when the app runs a service or needs one and there is no compose file".

- [ ] **Step 4: Run the gates**

Run: `claude plugin validate . && node --test 'test/*.test.mjs'`
Expected: PASS, every test.

- [ ] **Step 5: Commit**

```bash
git add commands/auto.md test/skills-text.test.mjs
git commit -m "grill writes constraints and out of scope on cards, docker only for services"
```

---

### Task 2: Card sessions treat a breach as a defect, and never flag the welcome extras

**Files:**
- Modify: `skills/card/SKILL.md` ("The rules of an unattended card"; "Choosing the review" step 2)
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Consumes: the `## Constraints` and `## Out of scope` card sections from Task 1.

- [ ] **Step 1: Write the failing tests**

```js
test('a card fixes a breach of its constraints or out of scope before landing', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /breaks a Constraint or adds an Out-of-scope item is a blocking finding/);
  assert.match(card, /removed in this card before `ready-to-land`/);
  assert.match(card, /never a follow-up card, never a question, never a `Needs you:` note/);
  assert.match(card, /A breach of this card's Constraints or Out of scope is never such a change/);
  assert.match(card, /A card with no `## Constraints` section has no constraints/);
});

test('the welcome extras are listed, limited, and never a breach', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  for (const extra of [/config and environment input/, /SIGINT\/SIGTERM/, /coverage thresholds/, /`--help` text/, /tests beyond the acceptance criteria/]) {
    assert.match(card, extra);
  }
  assert.match(card, /never adds a dependency, a service, a deployment or infrastructure file/);
  assert.match(card, /A card's Constraint beats an extra/);
  assert.match(card, /An extra is never a breach/);
  const choosing = card.slice(card.indexOf('## Choosing the review'), card.indexOf('## The Testing step'));
  assert.match(choosing, /Constraints and Out of scope are binding/);
  assert.match(choosing, /welcome extras/);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test test/skills-text.test.mjs`
Expected: the two new tests FAIL.

- [ ] **Step 3: Edit `skills/card/SKILL.md`**

- New rules bullet, **Constraints and Out of scope bind.**: anything in the branch that breaks a Constraint or adds an Out-of-scope item is a blocking finding, removed in this card before `ready-to-land`: never a follow-up card, never a question, never a `Needs you:` note. A card with no `## Constraints` section has no constraints.
- New rules bullet, **Always-welcome extras.**: the five from Global Constraints, then the limits sentence ("An extra never adds a dependency, a service, a deployment or infrastructure file (Dockerfile, compose, CI), or a user-visible feature."), "A card's Constraint beats an extra.", "An extra is never a breach."
- The **Only this card changes.** bullet gains: "A breach of this card's Constraints or Out of scope is never such a change: it is fixed here."
- "Choosing the review" step 2 gains: tell `check` the spec's Constraints and Out of scope are binding (a breach is blocking under the Spec seat) and give it the welcome extras as not to be flagged.

- [ ] **Step 4: Run the gates**

Run: `claude plugin validate . && node --test 'test/*.test.mjs'`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add skills/card/SKILL.md test/skills-text.test.mjs
git commit -m "card fixes constraint breaches before landing and never flags welcome extras"
```

---

### Task 3: A No Docker card tests the built program directly; bump to 0.11.0

**Files:**
- Modify: `skills/card/SKILL.md` (the **Docker compose.** rules bullet; "The Testing step"; "The Definition of Done for a Story"; "The testing standard")
- Modify: `.claude-plugin/plugin.json` (`version`)
- Test: `test/skills-text.test.mjs` (new test; replace the `0.10.0` assertion)

**Interfaces:**
- Consumes: the `No Docker: <reason>` Constraint from Task 1.

- [ ] **Step 1: Write the failing tests**

Replace `assert.equal(plugin.version, '0.10.0');` with `'0.11.0'`, and add:

```js
test('a No Docker card tests the built program directly, under $TMPDIR', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.doesNotMatch(card, /Every project needs a working `docker compose` setup/);
  const testing = card.slice(card.indexOf('## The Testing step'), card.indexOf('## The finish-equivalent'));
  assert.match(testing, /`No Docker` Constraint/);
  assert.match(testing, /throwaway folder under `\$TMPDIR`/);
  const epic = card.slice(card.indexOf('## Epic in Testing'), card.indexOf('## Initiative'));
  assert.match(epic, /as in the Testing step/);
  const dod = card.slice(card.indexOf('## The Definition of Done'), card.indexOf('## The testing standard'));
  assert.match(dod, /`No Docker` Constraint/);
  const standard = card.slice(card.indexOf('## The testing standard'));
  assert.match(standard, /runs a service or needs one to run against/);
  assert.match(standard, /`No Docker` Constraint/);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test test/skills-text.test.mjs`
Expected: the new test and the version test FAIL.

- [ ] **Step 3: Edit `skills/card/SKILL.md` and `plugin.json`**

- **Docker compose.** bullet: add that a card with a `No Docker` Constraint has no compose project and never adds one.
- The Testing step: steps 3–5 apply when the app has compose. With a `No Docker` Constraint, instead build the program and run it as a user would — the CLI invoked with real arguments and files — in a throwaway folder under `$TMPDIR`; exercise every acceptance criterion, then try to break it; remove the folder. Steps 1, 2, 6 and 7 are unchanged.
- Definition of Done: the live-run line reads "run from a container on the compose network, or, under a `No Docker` Constraint, against the built program in a throwaway folder under `$TMPDIR`".
- The testing standard: "Every project needs a working `docker compose` setup." becomes "A project that runs a service or needs one to run against has a working `docker compose` setup."; the compose-network sentence applies to that case; add "Under a `No Docker` Constraint, integration, e2e and live runs call the built program directly."
- `.claude-plugin/plugin.json`: `"version": "0.11.0"`.

- [ ] **Step 4: Run the gates**

Run: `claude plugin validate . && node --test 'test/*.test.mjs'`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add skills/card/SKILL.md .claude-plugin/plugin.json test/skills-text.test.mjs
git commit -m "test no-docker cards against the built program, bump to 0.11.0"
```
