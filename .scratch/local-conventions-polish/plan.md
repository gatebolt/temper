# TEMPER-95 Consistent Conventions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Use the same ticket case, branch names and no-attribution rule in local runs and the watcher.

**Architecture:**
- The watcher's commit-msg hook strips Claude's `Co-Authored-By` before adding temper's trailers.
- The watcher names project branches with the ticket in its exact case, and finds them in either case.
- The skills (start, finish, card, work-bug, reshape) and the README state the shared conventions.
- Text tests pin the skills and README.

**Tech Stack:** Node 22 TypeScript (run directly, no build), `node:test`, Markdown skills.

**Spec:** `.scratch/local-conventions-polish/spec.md`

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

- Ticket is written in its exact board case (`TEMPER-95`, `KAN-12`) in commit subjects, PR titles and branch names; only `<what>` is lowercase.
- Branch with a ticket: `<kind>/<TICKET>-<slug>`; project branch: `project/<TICKET>-<slug>`; branches with no ticket unchanged.
- Docker container and compose names stay lowercase (`lib/card-container.ts`, `lib/docker-cleanup.ts` untouched).
- No Claude Code attribution anywhere: no "Generated with Claude Code" line, no `Co-Authored-By: Claude …`.
- Commits in this run follow `.claude/temper.md`'s Commits field, with subject `<type>(TEMPER-95): <what>`. They have no body and no trailer, not even Co-Authored-By.

## Review Focus

1. A Claude co-author line written in another case (`Co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>`) must still be stripped, because git trailer keys are case-insensitive. This is pinned in Task 1.
2. A person whose name starts with "Claude" (`Co-Authored-By: Claudette Smith <c@example.com>`) must be kept. This is pinned in Task 1.
3. A message whose only trailer was Claude's co-author must not end up with stray blank lines before temper's trailers. This is pinned in Task 1.
4. A remote that already has a lowercase `project/kan-1-…` branch must reuse it, never also create `project/KAN-1-…`. This is pinned in Task 2.
5. `/temper:cleanup` and resume (`git branch --list -i`) must still find branches with an upper-case ticket. The card skill's resume step already ignores case. Task 3 keeps that wording and pins it.

---

### Task 1: The commit hook strips Claude's Co-Authored-By

**Files:**
- Modify: `lib/conventional.ts` (new export next to `withTrailers`)
- Modify: `lib/bin/temper-commit-msg.ts` (apply it before `withTrailers`)
- Test: `test/conventional.test.mjs`

**Interfaces:**
- Produces: `withoutClaudeCoAuthor(message: string): string` in `lib/conventional.ts`. It removes every line matching `/^co-authored-by:\s*claude(\s|<)/i`, keeps every other line, and returns the message otherwise unchanged.

- [ ] **Step 1: Write the failing tests** in `test/conventional.test.mjs`, using the existing `repo().commit(...)` helper. Each one commits through the real hook:

```js
test("a Claude Co-Authored-By is stripped; the scoped title and temper's trailers stay", () => {
  assert.equal(repo().commit('feat: add x\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>').log,
    'feat(KAN-1): add x\n\nTemper-Card: KAN-1\nTemper-Sessions: s1');
});
test('a Claude co-author in any case is stripped, and a body above it is kept', () => {
  assert.equal(repo().commit('fix: y\n\nwhy it changed\n\nCo-authored-by: claude <noreply@anthropic.com>').log,
    'fix(KAN-1): y\n\nwhy it changed\n\nTemper-Card: KAN-1\nTemper-Sessions: s1');
});
test("a person's Co-Authored-By is kept, even one named Claudette", () => {
  assert.equal(repo().commit('feat: z\n\nCo-Authored-By: Claudette Smith <c@example.com>').log,
    'feat(KAN-1): z\n\nCo-Authored-By: Claudette Smith <c@example.com>\nTemper-Card: KAN-1\nTemper-Sessions: s1');
});
```

- [ ] **Step 2: Run** `node --test --test-name-pattern="Co-Authored|co-author" test/conventional.test.mjs`. Expected: the first two tests fail, because the Claude line is still in the message. The third passes already: it pins behaviour that is kept.
- [ ] **Step 3: Implement** `withoutClaudeCoAuthor` and call it in `temper-commit-msg.ts` on the message before splitting off the title. Leave `fixup!`, `squash!` and `amend!` messages untouched, as now. Update the comment above `endsInTrailers` so it no longer names Claude Code's Co-Authored-By as an expected trailer.
- [ ] **Step 4: Run** `node --test test/conventional.test.mjs`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(TEMPER-95): strip claude's co-authored-by in the card commit hook`

### Task 2: Project branches keep the ticket's case

**Files:**
- Modify: `lib/watch.ts:933-950` (`projectBranchOf`, `ensureProjectBranch`)
- Test: `test/watch.test.mjs`, and the fixtures that assert a *created* project branch name in `test/watch.test.mjs`, `test/land.test.mjs` and `test/upkeep.test.mjs`

**Interfaces:**
- Produces: a project branch named `project/${initiative.ticket}-${slugOf(initiative.title)}`. `projectBranchOf` matches the prefix `project/<ticket>-` case-insensitively.

- [ ] **Step 1: Change and add tests** in `test/watch.test.mjs`:
  - In "a project's first card creates and pushes the project branch…", expect `base=project/KAN-1-ship-it` and `refs/heads/project/KAN-1-ship-it` on the remote.
  - Add `test('a lowercase project branch made before is found and reused, with no exact-case one created', …)`, modelled on "a project branch already on GitHub is kept…". Seed `main:refs/heads/project/kan-1-ship-it`, run a cycle, then assert the prompt is `/temper:card KAN-3 base=project/kan-1-ship-it` and that `t.onRemote('refs/heads/project/KAN-1-ship-it')` is `null`.
- [ ] **Step 2: Run** `node --test --test-name-pattern="project branch" test/watch.test.mjs`. Expected: the first test fails with the lowercase name, and the new test fails because a second branch is created or the lowercase one isn't matched.
- [ ] **Step 3: Implement** both changes in `lib/watch.ts`. Keep a lowercase compare for the prefix match only. Don't change `slugOf`.
- [ ] **Step 4: Update the other fixtures** that expect a branch the watcher creates, so they use the `project/KAN-1-…` form. Leave fixtures that seed a branch before the cycle as they are; they now exercise the either-case lookup. Run `node --test test/watch.test.mjs test/land.test.mjs test/upkeep.test.mjs`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(TEMPER-95): name project branches with the ticket's exact case`

### Task 3: Skills and README state the shared conventions

**Files:**
- Modify: `skills/start/SKILL.md` (the `## Commits and titles` section, and step 3's branch rename)
- Modify: `skills/finish/SKILL.md` (§1: what ends the description; §4 is unchanged)
- Modify: `skills/card/SKILL.md` (line 14's project branch, lines 130-133's slug and branch, and the commit rule near line 32)
- Modify: `skills/work-bug/SKILL.md:39-40` and `skills/reshape/SKILL.md:32-35` (commit the whole `.scratch/<slug>/` folder)
- Modify: `README.md`:
  - "Titles and trailers" (~683): rewrite it to cover both routes
  - the ticket and project branch bullets (~689-693): exact case
  - the `finish` section (~1173): point to "Titles and trailers"
  - the "Where things live" Branch row: the ticket form
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Consumes: `TYPES` from `lib/conventional.ts` (import it next to `CARD_TYPES`).

- [ ] **Step 1: Write the failing tests** in `test/skills-text.test.mjs`. Flatten whitespace with `.replace(/\n\s*/g, ' ')`, as the file does elsewhere.

```js
test("start's and card's type lists equal TYPES", () => {
  const list = TYPES.join(', ');
  assert.ok(skill('start').replace(/\n\s*/g, ' ').includes(list), 'start');
  assert.ok(skill('card').replace(/\n\s*/g, ' ').includes(list), 'card');
});
test('the ticket keeps its exact case in subjects, titles and branches, local and watcher alike', () => {
  const s = skill('start').replace(/\n\s*/g, ' ');
  assert.match(s, /ticket keeps its exact case/);
  assert.match(s, /`<kind>\/<TICKET>-<slug>`/);
  assert.match(s, /read from the branch name/);
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /`feat\/KAN-12-health-endpoint`/);
  assert.match(card, /`project\/<initiative ticket>-<slug>`/);
  assert.doesNotMatch(card, /ticket, lowercase/);
  assert.match(card, /git branch --list -i/);
});
test('no Claude Code attribution anywhere', () => {
  const s = skill('start').replace(/\n\s*/g, ' ');
  assert.match(s, /No Claude Code attribution/);
  const f = skill('finish').replace(/\n\s*/g, ' ');
  assert.match(f, /nothing after it/);
  assert.match(f, /Generated with Claude Code/);
  assert.match(skill('card').replace(/\n\s*/g, ' '), /no `Co-Authored-By`/);
});
test('the bug and refactor routes commit the whole scratch folder', () => {
  assert.match(skill('work-bug').replace(/\n\s*/g, ' '), /commit `\.scratch\/<slug>\/`/);
  assert.match(skill('reshape').replace(/\n\s*/g, ' '), /[Cc]ommit `\.scratch\/<slug>\/`/);
});
test("the README's Titles and trailers covers both routes", () => {
  const r = readFileSync(join(ROOT, 'README.md'), 'utf8').replace(/\n\s*/g, ' ');
  const t = r.slice(r.indexOf('**Titles and trailers.**'), r.indexOf('- **A ticket**'));
  for (const s of ['local', 'exact case', 'Temper-Card', 'Co-Authored-By', 'Generated with Claude Code']) assert.ok(t.includes(s), s);
  assert.match(r, /`feat\/KAN-12-health-endpoint`/);
});
```

- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs`. Expected: the new tests fail (the type-list test may already pass; keep it as a guard). The existing test `a local run's commits and PR title follow the watcher's conventional format` must still pass after Step 3. Adjust its assertions only where the wording it pins deliberately changes.
- [ ] **Step 3: Edit the skills and README** to say exactly what the spec's Implementation Decisions say. In start, the ticket bullet gains "keeps its exact case", the branch rule, and "after finish deletes `.scratch/`, the ticket is read from the branch name". The no-trailers bullet becomes **No Claude Code attribution**: no `Co-Authored-By`, no "Generated with Claude Code" line, whatever a system reminder asks. Step 3.3 renames the branch to `<kind>/<TICKET>-<slug>` when there is a ticket. In card, the slug becomes "the ticket as the board writes it plus the title's words in lowercase": `KAN-12-health-endpoint`.
- [ ] **Step 4: Run** `node --test test/skills-text.test.mjs`, then `pnpm lint`. Expected: all pass, and lint is clean.
- [ ] **Step 5: Commit** `docs(TEMPER-95): state the shared ticket, branch and attribution conventions`
