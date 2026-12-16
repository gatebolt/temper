# Recognised Standards in Every Workflow — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every temper workflow holds code to its stack's recognised standards. That takes two new skills (`temper:stack-skills`, `temper:standards`), a new Architecture seat, and a reworked `temper:check` panel.

**Architecture:** temper is a Claude Code plugin made of markdown skills, commands and agents, plus `.mjs` helpers in `lib/`. This change is all markdown. Every workflow already runs `temper:check`, so the panel and blocking rules change once, there. Writers get one line each that loads `temper:stack-skills`. `/temper:setup` gets one step that loads `temper:standards`. `lib/` isn't touched.

**Tech Stack:** Markdown skills/commands/agents; Node `node:test` text assertions in `test/skills-text.test.mjs`; `claude plugin validate .`.

**Spec:** `.scratch/recognised-standards/spec.md`

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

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

- No rules and no `Skills:` field in `.claude/temper.md` or in setup's template. It keeps Gates, Risky paths, Verify and Commits only.
- The repo's own tool config always wins and is never overridden or extended.
- `lib/` is not modified. Edits to `commands/setup.md` and `skills/card/SKILL.md` stay as small as possible: one step and one bullet.
- `commands/feature.md`, `commands/bug.md` and `commands/refactor.md` must never contain the word `light`, nor `temper-review-plan` or `--full`. An existing test pins this.
- Stack skills: at most four per run or task. A missing one is reported under Not checked and never stops a run. Nothing about `superpowers:test-driven-development` is carried over from PR #16.
- Blocking means a breach of a recognised standard: lint, type, framework convention, stack-skill rule, architecture issue, security above Low, or spec. Smells and taste are not blocking.
- `plugin.json` version `0.13.0`. If TEMPER-23 merges first, bump to `0.14.0` on rebase.
- Commits: subject line only, no body, no trailer; lowercase, at most 80 characters.
- Prose style matches the existing skills: plain sentences, "Done when …" closing each step.

## Review Focus

1. **A changed-files gate with nothing to check.** `eslint` (and `ruff check`) with no file arguments lints the whole repo. `temper:standards` must say the script passes, without running the tool, when no matching file changed. Pinned in Task 5.
2. **Deleted and renamed files in the diff.** The changed-files list must leave out deleted paths, or the tool errors on a missing file. Pinned in Task 5 (`--diff-filter=d` or equivalent wording).
3. **First setup versus a configured repo.** When `.claude/temper.md` is new (setup just wrote it, uncommitted) and the user accepts tools, the file itself moves into the `chore/standard-tools` PR with its Gates line, and is removed from the main checkout, so settings and tools land together and no run names a script before it exists. When it's already committed, the PR changes its Gates line. Declined → setup behaves as today. Pinned in Task 5.
4. **A docs-only diff on a light panel.** Architecture must not sit on a diff with no code. Pinned in Task 3.
5. **A stack framework with no installed skill.** The run carries on and the verdict's Not checked names it. Pinned in Tasks 1 and 3.

---

### Task 1: `temper:stack-skills` skill

**Files:**
- Create: `skills/stack-skills/SKILL.md`
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Produces: the skill `temper:stack-skills`, with sections `## The stack`, `## Choosing`, `## Writing`, `## Reviewing` and `## What to record`. Later tasks say "load `temper:stack-skills`' Writing section" or "… Reviewing section".

- [ ] **Step 1: Write the failing test** `the stack-skills skill picks skills from the stack, never from temper.md`:

```js
const s = skill('stack-skills').replace(/\n\s*/g, ' ');
assert.match(s, /name: stack-skills/);
for (const h of ['## The stack', '## Choosing', '## Writing', '## Reviewing', '## What to record']) assert.ok(s.includes(h), h);
assert.match(s, /package\.json/);
assert.match(s, /at most four/);
assert.match(s, /Not checked/);
assert.match(s, /`Skills:`/);
assert.doesNotMatch(s, /Skills field|declared|test-driven-development/);
```

- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs`. Expected: FAIL (ENOENT on `skills/stack-skills/SKILL.md`).

- [ ] **Step 3: Write `skills/stack-skills/SKILL.md`**, adapted from `git show origin/feat/build-code-quality:skills/skill-routing/SKILL.md`.
  - Frontmatter: `name: stack-skills`. Description: "Chooses the installed skills that fit a repo's stack, for writing code and for reviewing it. Load when a temper command or skill tells you to."
  - Keep: reading the stack from manifests (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `Gemfile` and the like) and from framework config; at most four skills, the stack's frameworks first; Writing (load the chosen skills before writing code, and add more that fit as you go while the total stays at four); Reviewing (choose independently from the diff and the stack, judge against each, and make each finding name the skill and the rule; a breach of a skill's rule is blocking); the `Skills:` report line; What to record (skills writers loaded, skills reviewers chose, the gap).
  - New: a framework in the stack with no installed skill is noted as `no installed skill for <framework>`, which `check` lists under Not checked. A skill that isn't available is skipped, never a stop.
  - Drop: the Skills field, declared skills, Installed, Settling a missing skill, and every TDD paragraph.

- [ ] **Step 4: Run** `node --test test/skills-text.test.mjs` and `claude plugin validate .`. Expected: PASS.

- [ ] **Step 5: Commit** `add the stack-skills skill: pick skills from the repo's stack`

### Task 2: `temper:architecture-reviewer` agent

**Files:**
- Create: `agents/architecture-reviewer.md`
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Produces: agent `temper:architecture-reviewer`. The caller gives it a fixed point and the stack skills chosen. It returns a table of findings, each rated **blocking** or **note**.

- [ ] **Step 1: Write the failing test** `the architecture reviewer blocks only on conventions and clear-cut structure`:

```js
const a = readFileSync(join(ROOT, 'agents', 'architecture-reviewer.md'), 'utf8').replace(/\n\s*/g, ' ');
assert.match(a, /name: architecture-reviewer/);
assert.match(a, /tools: Read, Grep, Glob, Bash/);
assert.match(a, /`mattpocock-skills:codebase-design`/);
assert.match(a, /never edits/i);
for (const b of [/framework convention/i, /circular dependenc/i, /layer boundary/i]) assert.match(a, b);
assert.match(a, /\*\*note\*\*/);
assert.match(a, /never install/i);
```

- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs`. Expected: FAIL (ENOENT).

- [ ] **Step 3: Write `agents/architecture-reviewer.md`**, shaped like `agents/comments-reviewer.md`.
  - Frontmatter: `tools: Read, Grep, Glob, Bash`, `model: sonnet`, `maxTurns: 30`. Pick a color other than purple.
  - Scope: `git diff <fixed point>...HEAD`. Read the project's `CLAUDE.md` or `AGENTS.md` first, and the repo's own architecture docs or ADRs win.
  - Load `mattpocock-skills:codebase-design` for its vocabulary.
  - **Blocking:** a framework-convention breach (as the framework's docs or a chosen stack skill define it), a circular dependency the branch introduces, and an import that crosses a layer boundary the framework defines.
  - Everything else (depth, seams, naming, taste) is a **note**.
  - Cycles are found by reading imports, or with madge or dependency-cruiser only if the repo already has it. Never install a tool.
  - Report: a table of `path:line`, the finding, **blocking** or **note**, and one line of reasoning. Say plainly when it's clean.

- [ ] **Step 4: Run** `node --test test/skills-text.test.mjs` and `claude plugin validate .`. Expected: PASS.

- [ ] **Step 5: Commit** `add the architecture-reviewer agent`

### Task 3: `temper:check` — the Architecture seat, recognised standards, stack skills

**Files:**
- Modify: `skills/check/SKILL.md` (What the caller gives you → Panel; §2 panel table and light-panel paragraph; §3 fix brief; §5 verdict template)
- Test: `test/skills-text.test.mjs` (update `check keeps the full panel as its default and offers a light one`; add new tests)

**Interfaces:**
- Consumes: `temper:stack-skills` Reviewing and Writing sections (Task 1); `temper:architecture-reviewer` (Task 2).
- Produces: the verdict line `- Architecture: <outcome> | not run — no code in the diff`, and seat name `Architecture`.

- [ ] **Step 1: Write the failing tests**
  - Update `check keeps the full panel…`: keep its three asserts, and add `assert.match(check, /`light` seats Standards, Spec, Architecture and[^.]*Quality/)`.
  - New test `check seats Architecture and judges standards against recognised tools and stack skills`. Normalise whitespace, take the panel slice (`## 2. The review panel` to `## 3.`), then:

```js
assert.match(panel, /\*\*Architecture\*\*[^\n]*`temper:architecture-reviewer`/);
assert.match(panel, /`temper:stack-skills`' Reviewing section/);
assert.match(panel, /recognised standards/);
assert.match(panel, /stack-skill rule/);
assert.match(panel, /no code/);  // Architecture doesn't sit on a diff of only tests, config, docs, lockfiles or generated files
assert.match(check, /- Architecture: <outcome> \| not run — no code in the diff/);
assert.match(check, /no installed skill for/);
const fixes = check.slice(check.indexOf('## 3. Fixes'), check.indexOf('## 4.'));
assert.match(fixes, /`temper:stack-skills`' Writing section/);
```

- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs`. Expected: the new asserts FAIL.

- [ ] **Step 3: Edit `skills/check/SKILL.md`**
  - **Panel bullet:** `light` seats Standards, Spec, Architecture and, when the quality seat is yes, Quality; Comments and Security don't sit.
  - **§2:**
    - Before the seats go out, load `temper:stack-skills`' Reviewing section and choose the stack skills from the diff and the stack.
    - Standards row: `code-review` judges against the repo's documented rules, the recognised standards of its stack (the rules its lint, format and type tools enforce, and the framework's conventions) and each chosen stack skill. Blocking is a documented rule, recognised standard or stack-skill rule broken.
    - New Architecture row: the `temper:architecture-reviewer` agent, given the fixed point and the chosen stack skills; blocking is anything it rates blocking.
    - Architecture sits on both panels except when the diff changes no code (only tests, config, docs, lockfiles or generated files): then it's `not run — no code in the diff`.
    - Smells and anything rated note are not blocking.
  - **§3 fix brief:** the fix agent loads `temper:stack-skills`' Writing section before it changes code.
  - **§5 template:** add `- Architecture: <outcome> | not run — no code in the diff` after Spec, and `- Stack skills: <skills chosen> | none fit` after Quality. Not checked lists each `no installed skill for <framework>`.

- [ ] **Step 4: Run** `node --test test/skills-text.test.mjs`. Expected: PASS.

- [ ] **Step 5: Commit** `seat architecture and judge standards against recognised tools in check`

### Task 4: writers load the stack skills

**Files:**
- Modify: `commands/feature.md` (B3's pinned section, B5's brief), `commands/bug.md` (§4), `skills/reshape/SKILL.md` (§3), `skills/card/SKILL.md` (one new bullet in "The rules of an unattended card")
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Consumes: `temper:stack-skills`' Writing section (Task 1).

- [ ] **Step 1: Write the failing test** `every writer loads the stack skills before writing code`:

```js
const writers = [['feature', command('feature')], ['bug', command('bug')], ['reshape', skill('reshape')], ['card', skill('card')]];
for (const [name, text] of writers) assert.match(text.replace(/\n\s*/g, ' '), /`temper:stack-skills`' Writing section/, name);
const f = command('feature').replace(/\n\s*/g, ' ');
const pinned = f.slice(f.indexOf('## Handing back to temper'), f.indexOf('### B4.'));
assert.match(pinned, /`temper:stack-skills`/);  // survives compaction inside plan.md
const b5 = f.slice(f.indexOf('### B5. Build'), f.indexOf('### B6.'));
assert.match(b5, /stack skills/);
```

- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Edit**
  - feature B3 template: add a paragraph, "Before writing code, every implementer loads `temper:stack-skills`' Writing section."
  - feature B5: carry the stack skills rule into every implementer's brief, alongside the test rule.
  - bug §4: one sentence before the fix, saying the same.
  - reshape §3: one sentence, which covers refactor, overhaul and card Chores.
  - card: one bullet, "**Stack skills.** Whoever writes code here (you, an implementer, a fix agent) loads `temper:stack-skills`' Writing section first."
  - Don't introduce the word `light` into feature, bug or refactor.

- [ ] **Step 4: Run** `node --test test/skills-text.test.mjs`. Expected: PASS, including `feature, bug and refactor keep today's review`.

- [ ] **Step 5: Commit** `have every writer load the stack skills`

### Task 5: `temper:standards` skill and setup's new step

**Files:**
- Create: `skills/standards/SKILL.md`
- Modify: `commands/setup.md`: "Three passes" becomes "Four passes", and a new `## 4. Standard tools` loads `temper:standards`. Nothing else changes in setup.
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Consumes: `temper:stack-skills`' `## The stack` (Task 1), to name the stack skills that would apply.
- Produces: the skill `temper:standards`; the branch name `chore/standard-tools`.

- [ ] **Step 1: Write the failing tests**
  - `setup loads the standards skill and keeps temper.md free of rules`:

```js
const setup = command('setup');
assert.match(setup, /## 4\. Standard tools/);
assert.match(setup, /Load `temper:standards`/);
assert.match(setup, /Four passes/);
assert.doesNotMatch(setup, /Skills:/);
```

  - `the standards skill offers recognised tools for empty categories only, in their own pull request`: normalise whitespace, then

```js
const s = skill('standards').replace(/\n\s*/g, ' ');
for (const t of ['ESLint', 'typescript-eslint', 'Prettier', 'Ruff', 'gofmt', 'go vet', 'staticcheck', 'rustfmt', 'Clippy']) assert.ok(s.includes(t), t);
assert.match(s, /linter, formatter(,| and) type checker/);
assert.match(s, /never touched/);           // a covered category, even thinner than recommended
assert.match(s, /changed since the merge-base/);
assert.match(s, /no matching file changed/); // passes without running the tool
assert.match(s, /deleted/);                  // deleted paths are left out
assert.match(s, /`chore\/standard-tools`/);
assert.match(s, /`gh pr create`/);
assert.match(s, /declin/);                   // declined → carry on with what exists
assert.match(s, /`\.claude\/temper\.md` itself/); // first setup: the new file travels in the tools PR
assert.match(s, /behaves as today/);         // declined on first setup: temper.md stays uncommitted, as now
assert.match(s, /would apply but aren't installed/);
assert.doesNotMatch(s, /install prompt|\/plugin install/);
```

- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Write `skills/standards/SKILL.md`** (frontmatter `name: standards`, description "Offers a repo the recognised lint, format and type tools its stack lacks, in their own pull request. Load when /temper:setup tells you to.") with these sections, each ending "Done when …":
  1. **The stack.** Read it as `temper:stack-skills`' `## The stack` does.
  2. **The recognised tools.** A table of stack × category (linter, formatter, type checker): JS/TS → ESLint + typescript-eslint recommended, Prettier, `tsc --noEmit`; Python → Ruff (lint), Ruff (format), none; Go → go vet + staticcheck, gofmt, the compiler; Rust → Clippy, rustfmt, the compiler. For any other stack, name the ecosystem's dominant official or de facto tools and say why; the user confirms.
  3. **What's missing.** Check per category. A category the repo already covers is never touched, even when its setup is thinner than recommended. Only empty categories are offered.
  4. **Present but not gated.** A tool configured in the repo whose command isn't in Gates is proposed for Gates: as-is if it passes on the whole repo now, in the changed-files form otherwise.
  5. **Changed files only.** A script in the repo (e.g. a `lint:changed` package script, or `scripts/<tool>-changed.sh`) runs the tool on files changed since the merge-base with `origin/<default branch>` (falling back to the local default branch), leaving out deleted paths and keeping only the tool's file types. When no matching file changed it exits 0 without running the tool. The Gates line calls the script.
  6. **The offer.** Show what would be added (tools, config with recommended settings, scripts, Gates commands) and ask once. If declined, nothing is added and setup carries on with what exists.
  7. **The tools pull request.** `git worktree add .claude/worktrees/standard-tools -b chore/standard-tools origin/<default branch>`. Add the tools as dev dependencies with their recommended config and the scripts. If `.claude/temper.md` is committed on the default branch, update its Gates line here. If it's new (the uncommitted file setup just wrote), put `.claude/temper.md` itself, with the new Gates line, in this PR and remove the uncommitted copy from the main checkout: one PR brings settings and tools together, and no Gates line names a script before it exists. Tell the user to commit nothing and merge the PR instead. Commit following the Commits field, push, `gh pr create`, report the URL. The main checkout is otherwise left as it was. If the user declines tools, setup behaves as today: `.claude/temper.md` stays uncommitted for them to commit.
  8. **Stack skills.** One line naming the stack skills that would apply but aren't installed, or none. No install prompts.

- [ ] **Step 4: Edit `commands/setup.md`.** Change "Three passes" to "Four passes", and append `## 4. Standard tools`: "Load `temper:standards`. When the user accepts tools on a first setup, the new `.claude/temper.md` goes in the tools pull request instead of being left uncommitted. Done when it has opened the tools pull request, the user has declined it, or nothing is missing."

- [ ] **Step 5: Run** `node --test test/skills-text.test.mjs` and `claude plugin validate .`. Expected: PASS.

- [ ] **Step 6: Commit** `add the standards skill and offer missing tools from setup`

### Task 6: README and version

**Files:**
- Modify: `README.md` (the `check` steps under "The shared ending", `/temper:setup` under "Set up a repo", the Files list), `.claude-plugin/plugin.json`
- Test: `test/skills-text.test.mjs` (update `the plugin version is bumped…`)

- [ ] **Step 1: Update the failing test.** Rename it to `the plugin version is bumped for recognised standards in every workflow`, and expect `'0.13.0'`. Add:

```js
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
for (const t of ['architecture-reviewer', 'temper:standards', 'temper:stack-skills', 'chore/standard-tools']) assert.ok(readme.includes(t), t);
```

- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Edit the README** to describe:
  - the panel's Architecture seat, and Standards judged against the recognised standards and stack skills
  - the light panel seating Standards, Spec, Architecture and Quality
  - setup's tools pull request, scoped to changed files
  - stack skills picked automatically

  Add the new skill and agent files to the Files list. Set `plugin.json` `version` to `0.13.0`.

- [ ] **Step 4: Run** `node --test test/skills-text.test.mjs` and `claude plugin validate .`. Expected: PASS.

- [ ] **Step 5: Commit** `describe recognised standards in the readme and bump to 0.13.0`
