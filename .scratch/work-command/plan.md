# `/temper:work` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace `/temper:feature`, `/temper:bug`, `/temper:refactor` and `/temper:ticket` with one command, `/temper:work local|kaneo`, routed by a typed word, then the repo's `- Build:` line, then `local`.

**Architecture:** The four old command files move almost word for word into four internal skills (`work-feature`, `work-bug`, `work-refactor`, `work-kaneo`). A new short command, `commands/work.md`, parses its argument, picks the route, settles the kind on the local route, and loads one of those skills. `/temper:project` refuses `local`; `/temper:setup` writes the `- Build:` line.

**Tech Stack:** Claude Code plugin markdown (commands, skills), Node test runner text tests (`test/skills-text.test.mjs`), TypeScript only for one uninstall message.

**Spec:** `.scratch/work-command/spec.md`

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
- The removed commands get no shortcuts: no `commands/feature.md`, `bug.md`, `refactor.md` or `ticket.md`, not even a stub that redirects.
- `local` must not need Kaneo: no `temper-board` call and no `temper-preflight creds` on that route.
- Moved text stays word for word except where it names a removed command or `$ARGUMENTS`; each route behaves exactly as the removed command did.
- Exact copy, verbatim:
  - project's refusal: *A project needs a board: it's built by the watcher. For local work, use `/temper:work local`.*
  - local research refusal: *Research is a Spike card: use /temper:work kaneo.*
  - local new-app refusal: *A new app is a project: use /temper:project.*
- No TypeScript parser for the `- Build:` line. No version bump.
- Plain, short sentences in all user-facing text, matching the existing commands' voice.

## Review Focus

- `/temper:work build a CSV export` (an ask starting with "build") must route as a new ask, not resume: pinned in Task 2's test.
- `/temper:work local` with no ask: asks what the work is, then the kind; pinned in Task 2.
- A `- Build:` line with odd spacing or case (`- Build:  Kaneo`): the router reads the value trimmed and lowercase; anything else stops. Pinned in Task 2.
- `/temper:project local` in a repo whose Build line says `kaneo`: still refused, before any board call. Pinned in Task 3.
- A moved skill still naming a removed command, e.g. "recommend `/temper:bug`": pinned by Task 4's sweep test.

---

### Task 1: Move the four commands into internal skills

**Files:**
- Move (`git mv`): `commands/feature.md` → `skills/work-feature/SKILL.md`; `commands/bug.md` → `skills/work-bug/SKILL.md`; `commands/refactor.md` → `skills/work-refactor/SKILL.md`; `commands/ticket.md` → `skills/work-kaneo/SKILL.md`
- Modify: `skills/kinds/SKILL.md`, `commands/project.md` (only its pointer to `ticket.md` and its `/temper:ticket` mentions)
- Test: `test/skills-text.test.mjs`, `test/credentials-text.test.mjs`

**Interfaces:**
- Produces: skills `temper:work-feature`, `temper:work-bug`, `temper:work-refactor`, `temper:work-kaneo`. Each takes as its arguments what `/temper:work` hands it: for `work-feature` either the ask or the word `build`; for the others the ask. Grill sections keep their headings: `work-feature` `### A2. The grill`, `work-bug` `## 2. The grill`, `work-refactor` `## 3. The grill`, `work-kaneo` `## 2. The grill`.

- [ ] **Step 1: Retarget the existing tests.** In `test/skills-text.test.mjs` replace every `command('feature')` with `skill('work-feature')`, `command('bug')` with `skill('work-bug')`, `command('refactor')` with `skill('work-refactor')`, `command('ticket')` with `skill('work-kaneo')`, keeping every assertion. In loops over names (`['ticket', 'project']`, `['feature', 'bug', 'refactor']`), read each name through a small helper `doc(name)` that returns `skill('work-kaneo')` for `ticket`, `skill('work-<name>')` for feature/bug/refactor and `command(name)` otherwise. Update the kinds-pointer test:

```js
test('every grill section the kinds skill points to exists', () => {
  const refs = [...skill('kinds').matchAll(/`\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/(work-[\w-]+)\/SKILL\.md`, section `(#+ [^`]+)`/g)];
  assert.deepEqual(refs.map((r) => r[1]).sort(), ['work-bug', 'work-feature', 'work-refactor']);
  for (const [, name, heading] of refs) assert.ok(skill(name).split('\n').includes(heading), `${name}: ${heading}`);
});
```

Add:

```js
test('the four old commands are gone and live on as internal skills', () => {
  for (const name of ['feature', 'bug', 'refactor', 'ticket']) assert.ok(!existsSync(join(ROOT, 'commands', `${name}.md`)), name);
  for (const name of ['work-feature', 'work-bug', 'work-refactor', 'work-kaneo']) {
    const s = skill(name);
    assert.match(s, new RegExp(`^name: ${name}$`, 'm'), name);
    assert.match(s, /Load when \/temper:work tells you to\./, name);
    assert.doesNotMatch(s, /\$ARGUMENTS|^argument-hint:/m, name);
  }
  assert.match(skill('work-kaneo'), /Load `temper:kinds`/);
});
```

In `test/credentials-text.test.mjs`, swap `'commands/ticket.md'` for `'skills/work-kaneo/SKILL.md'`. Add `existsSync` to the `node:fs` import.

- [ ] **Step 2: Run them to see them fail.** `node --test test/skills-text.test.mjs test/credentials-text.test.mjs`. Expected: FAIL (ENOENT on `skills/work-feature/SKILL.md`).

- [ ] **Step 3: Move the files and rewrite their heads.** `git mv` each file. Replace each frontmatter with `name:` and a `description:` that keeps the old one's first sentence and ends with `Load when /temper:work tells you to.` (for example work-bug: `"Fixes a bug locally: a short grill, then Superpowers finds the root cause and fixes it test-first, then temper checks it and opens a pull request. Load when /temper:work tells you to."`). Drop `argument-hint`. Rename each `# temper <x>` title to `# Work: <feature|bug|refactor|kaneo>`. Replace `$ARGUMENTS` with wording that says the ask is what `/temper:work` passed (work-feature: "`/temper:work` passes either an ask or `build`."; work-bug: "Behaviour that exists and is wrong: the ask `/temper:work` passed."; and so on). "With no ask given, ask…" lines stay.

- [ ] **Step 4: Rewrite the mentions of removed commands inside the moved text.**
  - work-feature: "recommend `/temper:bug`" → "recommend `/temper:work local` again, as a bug"; "Then type **`/temper:feature build`**" → "Then type **`/temper:work build`**"; in the pinned "Handing back to temper" block, "hand control back to `/temper:feature`" → "hand control back to `/temper:work`"; B5's "running `/temper:feature build` again" → "running `/temper:work build` again".
  - work-bug: both "`/temper:feature`" → "`/temper:work local`, as a feature".
  - work-refactor: "recommend `/temper:bug` or `/temper:feature` first" → "recommend `/temper:work local` first, as a bug or a feature".
  - work-kaneo: keep its §1 startup, its own preflight and its grill exactly. Its intro "This command grills…" may say "This skill grills…"; its §1 refusal (*run /temper:setup first.*) stays verbatim. Where it reads `${CLAUDE_PLUGIN_ROOT}/commands/project.md`, keep it (project stays a command).
  - Wherever the moved stop paragraphs say the worktree is empty "and that you'll remove it if they ask", keep that, and in work-feature, work-bug and work-refactor add after it: "Then tell them to run `/temper:work local <ask>` again." where the stop names another kind.

- [ ] **Step 5: Update `skills/kinds/SKILL.md`.** Description: "Load when /temper:work or /temper:project tells you to." §2 table header `| Kind | `/temper:work kaneo` | `/temper:project` |`; the line under it says "made with `/temper:work kaneo`". §3 pointers become `${CLAUDE_PLUGIN_ROOT}/skills/work-bug/SKILL.md`, section `## 2. The grill`; `…/skills/work-feature/SKILL.md`, section `### A2. The grill`; `…/skills/work-refactor/SKILL.md`, section `## 3. The grill`. §3's "the command that builds that kind alone" → "the skill that builds that kind locally". §4: "From `/temper:ticket`" → "From `/temper:work kaneo`", "the ticket's existing switch" stays. Add to §1, after the code block: "On `/temper:work`'s local route this question is asked alone, before the worktree exists; the kind's own questions come in the skill the kind loads."

- [ ] **Step 6: Update `commands/project.md`'s ticket hand-off.** "Arriving from `/temper:ticket`'s switch" → "Arriving from `/temper:work kaneo`'s switch"; *Became a single card via /temper:ticket* → *Became a single card via /temper:work kaneo*; "read `${CLAUDE_PLUGIN_ROOT}/commands/ticket.md` and follow it from its section 2" → "load `temper:work-kaneo` and follow it from its section 2".

- [ ] **Step 7: Run the tests.** `node --test test/skills-text.test.mjs test/credentials-text.test.mjs`. Expected: PASS.

- [ ] **Step 8: Commit.** `git add -A commands skills test && git commit -m "move feature, bug, refactor and ticket into internal work skills"`

### Task 2: Add `/temper:work`, the router

**Files:**
- Create: `commands/work.md`
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Consumes: Task 1's four skills; `temper:kinds` §1.
- Produces: the command `/temper:work [local|kaneo] <ask>` and `/temper:work build`.

- [ ] **Step 1: Write the failing tests.**

```js
test('work picks its route: a typed word, then the Build line, then local', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  assert.match(w, /first word is exactly `local` or `kaneo`, that word is the route and the rest is the ask/);
  assert.match(w, /Otherwise the route is the `- Build:` line's value in `\.claude\/temper\.md`; with no such line, it is `local`/);
  assert.match(w, /Read the value trimmed, in lower case/);
  assert.match(w, /With no ask left, ask what the work is/);
  assert.match(w, /neither `local` nor `kaneo`, say \*The `- Build:` line in `\.claude\/temper\.md` says `<value>`, which is neither `local` nor `kaneo`\.\* and stop/);
});

test('work resumes only when the whole argument is build', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  assert.match(w, /When the whole argument is exactly `build`, load `temper:work-feature` with `build`/);
  assert.match(w, /`\/temper:work build a CSV export` is a new ask, routed like any other/);
  assert.match(w, /ignores the `- Build:` line/);
});

test('work asks the kind first on the local route and loads its skill, refusing research and new apps', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  const local = w.slice(w.indexOf('## 2. Local'), w.indexOf('## 3. Kaneo'));
  assert.match(local, /before any worktree/);
  assert.match(local, /Load `temper:kinds` and ask only its first question/);
  for (const [kind, s] of [['feature', 'work-feature'], ['improvement', 'work-feature'], ['bug', 'work-bug'], ['refactor', 'work-refactor']]) {
    assert.match(local, new RegExp(`\\*\\*${kind}\\*\\*[^*]*\`temper:${s}\``), kind);
  }
  assert.match(local, /\*Research is a Spike card: use \/temper:work kaneo\.\*/);
  assert.match(local, /\*A new app is a project: use \/temper:project\.\*/);
  assert.match(local, /no `temper-board` call and no `temper-preflight creds`/);
  assert.doesNotMatch(local.replace(/no `temper-board` call and no `temper-preflight creds`/, ''), /temper-board|temper-preflight/);
});

test('work hands the kaneo route to the work-kaneo skill', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  assert.match(w.slice(w.indexOf('## 3. Kaneo')), /Load `temper:work-kaneo` with the ask/);
});
```

- [ ] **Step 2: Run them to see them fail.** `node --test test/skills-text.test.mjs`. Expected: FAIL (ENOENT `commands/work.md`).

- [ ] **Step 3: Write `commands/work.md`.** Frontmatter: `description: "Do one piece of work: build it here (local) or put it on the Kaneo board for the watcher (kaneo). Without local or kaneo, the repo's Build line decides, else local."` and `argument-hint: "[local|kaneo] <ask> | build"`. Body sections, each ending in a "Done when" line like the other commands:
  - Intro: `The ask: $ARGUMENTS`, one paragraph on the two routes, "Load `temper:progress` before the first step."
  - `## 1. The route`: the resume rule first ("When the whole argument is exactly `build`, load `temper:work-feature` with `build`. It resumes a local feature after `/to-spec`, and ignores the `- Build:` line. Only the whole argument resumes: `/temper:work build a CSV export` is a new ask, routed like any other."). Then: "If the first word is exactly `local` or `kaneo`, that word is the route and the rest is the ask." Then: "Otherwise the route is the `- Build:` line's value in `.claude/temper.md`; with no such line, it is `local`." Read the value trimmed, in lower case. "When it is neither `local` nor `kaneo`, say *The `- Build:` line in `.claude/temper.md` says `<value>`, which is neither `local` nor `kaneo`.* and stop." With no ask left, ask what the work is.
  - `## 2. Local`: "This route makes no `temper-board` call and no `temper-preflight creds`: it needs no board." The kind is settled first, before any worktree, because the branch name and a refactor's baseline depend on it: "Load `temper:kinds` and ask only its first question, alone." Then by kind: **feature** or **improvement** → load `temper:work-feature` with the ask; **bug** → `temper:work-bug`; **refactor** → `temper:work-refactor`; **research** → say *Research is a Spike card: use /temper:work kaneo.* and stop; **new app** → say *A new app is a project: use /temper:project.* and stop. The loaded skill asks the kind's own questions and does not ask the kind again; when its grill shows another kind, it stops and the user runs `/temper:work local <ask>` again.
  - `## 3. Kaneo`: "Load `temper:work-kaneo` with the ask. It checks the board link and the Kaneo key, grills the ask into one card, and offers Ready. A repo with no board is told to run `/temper:setup`."

- [ ] **Step 4: Run the tests.** `node --test test/skills-text.test.mjs`. Expected: PASS.

- [ ] **Step 5: Commit.** `git add commands/work.md test/skills-text.test.mjs && git commit -m "add /temper:work, routing local and kaneo work by word, build line or default"`

### Task 3: Project refuses `local`; setup writes the Build line; uninstall names `/temper:work kaneo`

**Files:**
- Modify: `commands/project.md` (§0), `commands/setup.md` (pass 3, pass 4 intro, pass 4 step 5 and its Done line), `lib/vm/uninstall.ts:375`
- Test: `test/skills-text.test.mjs`, `test/vm-uninstall.test.ts:532`

**Interfaces:**
- Consumes: the route words from Task 2.

- [ ] **Step 1: Write the failing tests.**

```js
test('project refuses local before any board call, whatever the Build line, and drops kaneo', () => {
  const p = command('project').replace(/\n\s*/g, ' ');
  const refusal = p.indexOf('If the first word of the ask is `local`');
  assert.ok(refusal > -1 && refusal < p.indexOf('temper-preflight node'));
  assert.match(p, /say \*A project needs a board: it's built by the watcher\. For local work, use `\/temper:work local`\.\* and stop, whatever the `- Build:` line says/);
  assert.match(p, /A first word of `kaneo` is dropped/);
  assert.doesNotMatch(p, /\/temper:ticket/);
});

test('setup always writes the Build line, suggesting local', () => {
  const s = command('setup').replace(/\n\s*/g, ' ');
  assert.match(command('setup'), /^- Build: <local or kaneo>$/m);
  assert.match(s, /\*\*Build\*\* — where `\/temper:work` builds[^.]*suggest `local`/);
  assert.match(s, /`\.claude\/temper\.md` is written with every field, the `Build:` line,/);
  assert.doesNotMatch(s, /\/temper:ticket/);
});
```

In `test/vm-uninstall.test.ts:532`, expect `which \/temper:work kaneo may use here`.

- [ ] **Step 2: Run them to see them fail.** `node --test test/skills-text.test.mjs` and `node --test test/vm-uninstall.test.ts`. Expected: FAIL on the three new expectations.

- [ ] **Step 3: Project.** At the top of §0, as a new step 1 (renumber the rest): "If the first word of the ask is `local`, say *A project needs a board: it's built by the watcher. For local work, use `/temper:work local`.* and stop, whatever the `- Build:` line says. A first word of `kaneo` is dropped. This command never reads the `- Build:` line."

- [ ] **Step 4: Setup.** Pass 3: add a field to the list, after Commits: "**Build** — where `/temper:work` builds when neither `local` nor `kaneo` is typed: `local` on this machine, `kaneo` as a card for the watcher. Ask once, and suggest `local`; when the file already has a `- Build:` line, offer its value first." Add `- Build: <local or kaneo>` to the fenced shape after `- Commits:`. Pass 4's intro: "`/temper:work kaneo` and `/temper:project` write cards…". Pass 4's Done line: "`.claude/temper.md` is written with every field, the `Build:` line, the `Board:` line and the `GitHub:` line". The board is still linked whatever Build says.

- [ ] **Step 5: Uninstall.** `lib/vm/uninstall.ts:375`: `/temper:ticket` → `/temper:work kaneo`.

- [ ] **Step 6: Run the tests.** Same commands as Step 2. Expected: PASS.

- [ ] **Step 7: Commit.** `git add commands/project.md commands/setup.md lib/vm/uninstall.ts test && git commit -m "project refuses local, setup writes the build line, uninstall names work kaneo"`

### Task 4: README, and no shipped file names a removed command

**Files:**
- Modify: `README.md`
- Test: `test/skills-text.test.mjs`

**Interfaces:**
- Consumes: everything above; the README describes it.

- [ ] **Step 1: Write the failing tests.** Change the README section test's list from `` '`/temper:ticket`' `` to `` '`/temper:work`' ``. Add:

```js
test('no shipped file names a removed command', () => {
  const files = [...DOCS, 'lib/vm/uninstall.ts'];
  for (const file of files) {
    assert.doesNotMatch(readFileSync(join(ROOT, file), 'utf8'), /\/temper:(feature|bug|refactor|ticket)\b|`\/(feature|bug|refactor|ticket)`/, file);
  }
});

test('the README explains the work routes and the Build line', () => {
  const r = readme();
  assert.match(r, /`\/temper:work local`/);
  assert.match(r, /`\/temper:work kaneo`/);
  assert.match(r, /`- Build: local`/);
  assert.match(r, /`\/temper:work build`/);
});
```

- [ ] **Step 2: Run them to see them fail.** `node --test test/skills-text.test.mjs`. Expected: FAIL on the README.

- [ ] **Step 3: Rewrite the README's references.** Every place `grep -nE "temper:(ticket|feature|bug|refactor)|\`/(feature|bug|refactor|ticket)\`|commands/(feature|bug|refactor|ticket)" README.md` lists:
  - "How to use it": one short paragraph up front on `/temper:work [local|kaneo]`, the `- Build:` line and the `local` default. "Build something new", "Fix a bug" and "Reshape code…" show `/temper:work local …` examples; step 4 of the feature walk-through is `/temper:work build`. "When a run stops": `/temper:work build`.
  - Board work: the `### /temper:ticket` section becomes `### /temper:work` with the `kaneo` route (`/temper:work kaneo add a health endpoint`), noting that with `- Build: kaneo` the word can be left out; Requirements and "Before you start" name `/temper:work kaneo`. Project's grill line says "as `/temper:work kaneo`", and the project section says it refuses `local`.
  - Workflows: the `/temper:feature`, `/temper:bug`, `/temper:refactor` headings become `/temper:work local` — a feature (or improvement), a bug, a refactor; `/temper:ticket and /temper:project` becomes `/temper:work kaneo and /temper:project`. The "Side by side" table's columns read `local feature`, `local bug`, `local refactor`, `/review`, `/cleanup`, `kaneo`, `/project`; the line under it says "the local feature route has five review seats…".
  - Design decisions, "Living alongside Superpowers" and "Not supported": the same renames.
  - Files: under `commands/`, drop `feature.md`, `bug.md`, `refactor.md`, `ticket.md`, add `work.md  /temper:work: one piece of work, local or on the board`; under `skills/`, add `work-feature`, `work-bug`, `work-refactor`, `work-kaneo`, each with a short line.
  - Setup's section: mention that setup writes `- Build: local` or `- Build: kaneo`.

- [ ] **Step 4: Run the tests.** `node --test test/skills-text.test.mjs`. Expected: PASS.

- [ ] **Step 5: Commit.** `git add README.md test/skills-text.test.mjs && git commit -m "document /temper:work in the readme and test no file names a removed command"`
