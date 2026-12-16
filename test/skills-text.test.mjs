import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const skill = (name) => readFileSync(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');
const command = (name) => readFileSync(join(ROOT, 'commands', `${name}.md`), 'utf8');

test('check keeps the full panel as its default and offers a light one', () => {
  const check = skill('check');
  assert.match(check, /\*\*Panel\*\* — `full`[^\n]*default/);
  assert.match(check, /not run — light panel/);
  assert.match(check, /\*\*Security sits only when the branch earns it\.\*\*/);
  assert.match(check.replace(/\n\s*/g, ' '), /`light` seats Standards, Spec, Architecture and[^.]*Quality/);
});

test('the card skill scales its review to the diff with temper-review-plan', () => {
  const card = skill('card');
  assert.match(card, /`temper-review-plan --cwd \.`/);
  assert.match(card, /--whole-branch-reviewed/);
  assert.match(card, /--reviewed/);
  assert.match(card, /`Reviewed: </);
  for (const line of card.split('\n').filter((l) => l.includes('Load `temper:check`'))) {
    assert.doesNotMatch(line, /quality seat \*\*(yes|no)\*\*/, line);
  }
  const all = card.replace(/\n\s*/g, ' ');
  assert.doesNotMatch(all, /quality seat \*\*(yes|no)\*\*/);
});

test('the card skill builds a plan of 3 tasks or fewer inline', () => {
  const card = skill('card');
  assert.match(card, /`superpowers:executing-plans`/);
  assert.match(card, /3 `### Task` headings or fewer/);
  assert.match(card, /`superpowers:subagent-driven-development`/);
});

test('a clean check records its sha, and later fixes are reviewed from it', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /clean verdict's comment ends with the line `Reviewed: <full sha of HEAD>`/);
  const testing = card.slice(card.indexOf('## The Testing step'), card.indexOf('## The finish-equivalent'));
  assert.match(testing, /--reviewed/);
  const finish = card.slice(card.indexOf('## The finish-equivalent'), card.indexOf('## The Definition of Done'));
  assert.match(finish, /--reviewed/);
  assert.match(finish, /`Reviewed: <sha>`/);
});

test('a check fixed from --reviewed judges the fix against its finding, not the whole spec', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  const choosing = card.slice(card.indexOf('## Choosing the review'), card.indexOf('## The Testing step'));
  assert.match(choosing, /fixed point came from `--reviewed`, the intent is the finding being fixed/);
  assert.match(choosing, /already reviewed clean against the spec/);
  assert.match(choosing, /fell back to the merge-base, the intent stays the spec/);
});

const auto = () => readFileSync(join(ROOT, 'commands', 'auto.md'), 'utf8').replace(/\n\s*/g, ' ');

test('the grill writes Constraints and Out of scope on every story, bug and chore', () => {
  const a = auto();
  for (const type of ['Story', 'Bug', 'Chore']) {
    const start = a.indexOf(`**${type}:**`);
    assert.ok(start >= 0, type);
    const ends = [a.indexOf('- **', start + 4), a.indexOf('. Constraints are', start)].filter((i) => i > 0);
    const entry = a.slice(start, Math.min(...ends));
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

test('a No Docker card tests the built program directly, under $TMPDIR', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.doesNotMatch(card, /Every project needs a working `docker compose` setup/);
  const testing = card.slice(card.indexOf('## The Testing step'), card.indexOf('## The finish-equivalent'));
  assert.match(testing, /`No Docker` Constraint/);
  assert.match(testing, /throwaway folder under `\$TMPDIR`/);
  const epic = card.slice(card.indexOf('## Epic in Testing'), card.indexOf('## Initiative'));
  assert.match(epic, /as in the Testing step/);
  assert.match(epic, /`No Docker` Constraint[^.]*direct/);
  const dod = card.slice(card.indexOf('## The Definition of Done'), card.indexOf('## The testing standard'));
  assert.match(dod, /`No Docker` Constraint/);
  const standard = card.slice(card.indexOf('## The testing standard'));
  assert.match(standard, /runs a service or needs one to run against/);
  assert.match(standard, /`No Docker` Constraint[^.]*call the built program directly/);
  assert.match(testing, /3\. Without a `No Docker` Constraint:/);
  assert.match(testing, /4\. With a `No Docker` Constraint on the card \(an epic included\)/);
  assert.ok(testing.indexOf('4. With a `No Docker`') < testing.indexOf('Live test log'));
  assert.match(standard, /the shipped program works for a real user/);
  assert.match(standard, /every story with a UI, API or CLI/);
});

test('the Epic card carries Constraints, and the service decision is settled for every ask', () => {
  const a = auto();
  const start = a.indexOf('**Epic:**');
  const entry = a.slice(start, a.indexOf('- **Story:**', start));
  assert.match(entry, /Constraints/);
  assert.match(a, /For every ask, a new app or an existing repo, the grill settles and records one decision first/);
  assert.match(a, /For a new app, the first epic is Foundations/);
});

test('cards a session creates copy Constraints, and the epic check intent carries them', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /A card a session creates copies its parent's or source card's `## Constraints` word for word and gets its own `## Out of scope`/);
  assert.match(card, /the epic's goal, scope and Constraints as the intent/);
  assert.match(auto(), /records it in the grill record as `No Docker: <reason>`/);
});

test('the bug review intent carries Out of scope and Constraints', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /the card's repro and expected behaviour, its Out of scope and its Constraints, as the intent/);
});

test('a breach is judged on what the branch changes, loses to no criterion, and blocks on budget', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /Anything this branch adds or changes that breaks a Constraint/);
  assert.match(card, /If the fix-round budget runs out first, the loop blocks the card/);
  assert.doesNotMatch(card, /A Constraint beats a conflicting acceptance criterion/);
});

test('the Gates format example is not compose-only, and compose is conditional', () => {
  const a = auto();
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(a, /`- Gates: npm ci; npm run build; npm test`: temper splits/);
  assert.match(card, /`- Gates: npm ci; npm run build; npm test`: temper splits/);
  assert.doesNotMatch(a, /`- Gates: [^`]*docker compose run --rm e2e`: temper splits/);
  assert.doesNotMatch(card, /`- Gates: [^`]*docker compose run --rm e2e`: temper splits/);
  assert.match(a, /When the app runs a service or needs one, it needs a working `docker compose` setup\. In that case, the Chore adds an `e2e` service/);
  assert.match(a, /In that case, the `Gates:` line runs those tests with `docker compose run --rm e2e`/);
});

test('the grill never saves a preference to memory from a single reply', () => {
  const a = auto();
  assert.match(a, /answers several questions in one reply, that is a one-off/);
  assert.match(a, /Never save a preference to memory from a single reply/);
  assert.match(a, /one question at a time stays the default/);
});

const readme = () => readFileSync(join(ROOT, 'README.md'), 'utf8').replace(/\n\s*/g, ' ');

test('the README makes the dependency install step hard to miss, and says how to see the cause', () => {
  const r = readme();
  const clone = r.slice(r.indexOf('### From a clone'), r.indexOf('### Keep it to the repos'));
  assert.match(clone, /> \*\*Install the dependencies first\.\*\*/);
  assert.match(clone, /drops temper entirely/);
  assert.match(clone, /--debug-file/);
  assert.match(clone, /is not installed/);
});

test('the README says tests skip compose under a No Docker constraint', () => {
  const r = readme();
  assert.match(r, /`No Docker` Constraint/);
});

test('check skips its first gate run only on the main session\'s own run of HEAD', () => {
  const check = skill('check').replace(/\n\s*/g, ' ');
  const s = check.slice(check.indexOf('## 1. Gates'), check.indexOf('## 2.'));
  assert.match(s, /main session/);
  assert.match(s, /current `HEAD`/);
  assert.match(s, /clean tree/);
  assert.match(s, /subagent's report doesn't count/);
  assert.match(s, /With a baseline, compare that run's output/);
});

test('finish skips its re-gate only when git shows nothing but .scratch deletions', () => {
  const finish = skill('finish').replace(/\n\s*/g, ' ');
  const s = finish.slice(finish.indexOf('## 3. Gates, once more'), finish.indexOf('## 4.'));
  assert.match(s, /`git diff --name-status <commit> HEAD`/);
  assert.match(s, /`D` under `\.scratch\/<slug>\/`/);
  assert.match(s, /no `Commit:` sha/);
  assert.match(s, /run every gate command again/);
  assert.match(s, /`finish: gates — skipped/);
});

test('feature implementers test by reference; the controller runs the gates once at the end', () => {
  const f = command('feature').replace(/\n\s*/g, ' ');
  const start = f.indexOf('## Handing back to temper');
  const pinned = f.slice(start, f.indexOf('```', start));
  assert.match(pinned, /the name it's known by/);
  assert.match(pinned, /none do, run no tests/);
  assert.match(pinned, /before the final whole-branch review, the controller/);
  assert.match(pinned, /not an implementer/);
});

test('feature carries the test rule into every implementer\'s brief', () => {
  const f = command('feature').replace(/\n\s*/g, ' ');
  const b5 = f.slice(f.indexOf('### B5. Build'), f.indexOf('### B6.'));
  assert.match(b5, /`superpowers:subagent-driven-development`/);
  assert.match(b5, /every implementer's brief/);
});

test('bug tests by reference while debugging and gates once at the end', () => {
  const b = command('bug').replace(/\n\s*/g, ' ');
  assert.match(b, /the name it's known by/);
  assert.match(b, /once, when the fix is committed/);
});

test('feature, bug and refactor keep today\'s review: full panel, per-task reviewers', () => {
  for (const name of ['feature', 'bug', 'refactor']) {
    const c = command(name);
    assert.doesNotMatch(c, /temper-review-plan|--full|light/, name);
  }
  assert.match(command('feature'), /the choice is \*\*Subagent-Driven\*\*/);
  assert.doesNotMatch(command('feature'), /`superpowers:executing-plans`/);
  assert.match(command('feature'), /quality seat \*\*no\*\*/);
  for (const name of ['bug', 'refactor']) assert.match(command(name), /^- quality seat yes$/m, name);
  assert.match(command('refactor'), /Load `temper:reshape`/);
});

test('the plugin version is bumped for recognised standards in every workflow', () => {
  const plugin = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(plugin.version, '0.13.0');
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  for (const t of ['architecture-reviewer', 'temper:standards', 'temper:stack-skills', 'chore/standard-tools']) assert.ok(readme.includes(t), t);
});

test('reshape tests by reference within a step and gates once per step', () => {
  const r = skill('reshape').replace(/\n\s*/g, ' ');
  const s = r.slice(r.indexOf('## 3. Move it in steps'));
  assert.match(s, /the name it's known by/);
  assert.match(s, /none do, run no tests/);
  assert.match(s, /run the Gates once on that commit/);
  assert.match(s, /amend/);
});

test('check hands every seat its gate record so seats don\'t re-run the gates', () => {
  const check = skill('check').replace(/\n\s*/g, ' ');
  const panel = check.slice(check.indexOf('## 2. The review panel'), check.indexOf('## 3.'));
  assert.match(panel, /gate record/);
  assert.match(panel, /every gate run the main session made on an earlier commit/);
  assert.match(panel, /still in front of you/);
  assert.match(panel, /doesn't run the gates again on a commit that has a record/);
});

test('feature\'s controller runs the gates once before the final whole-branch review', () => {
  const f = command('feature').replace(/\n\s*/g, ' ');
  const b5 = f.slice(f.indexOf('### B5. Build'), f.indexOf('### B6.'));
  assert.match(b5, /run every gate command once yourself/);
  assert.match(b5, /before (its|the) final whole-branch review/);
});

test('by-reference testing runs only files that name the change; the gate run covers the rest', () => {
  for (const [name, text] of [['feature', command('feature')], ['bug', command('bug')], ['reshape', skill('reshape')]]) {
    const t = text.replace(/\n\s*/g, ' ');
    assert.match(t, /run only the test files that mention it/, name);
    assert.match(t, /reaches it only indirectly is left to the gate run/, name);
  }
});

test('check skips its first gate run whenever the main session\'s own run on HEAD is in front of it', () => {
  const check = skill('check').replace(/\n\s*/g, ' ');
  assert.match(check, /The first gate run is skipped when the main session/);
  assert.doesNotMatch(check, /may be skipped/);
});

test('the stack-skills skill picks skills from the stack, never from temper.md', () => {
  const s = skill('stack-skills').replace(/\n\s*/g, ' ');
  assert.match(s, /name: stack-skills/);
  for (const h of ['## The stack', '## Choosing', '## Writing', '## Reviewing', '## What to record']) assert.ok(s.includes(h), h);
  assert.match(s, /package\.json/);
  assert.match(s, /at most four/);
  assert.match(s, /Not checked/);
  assert.match(s, /`Skills:`/);
  assert.doesNotMatch(s, /Skills field|declared|test-driven-development/);
});

test('the architecture reviewer blocks only on conventions and clear-cut structure', () => {
  const a = readFileSync(join(ROOT, 'agents', 'architecture-reviewer.md'), 'utf8').replace(/\n\s*/g, ' ');
  assert.match(a, /name: architecture-reviewer/);
  assert.match(a, /tools: Read, Grep, Glob, Bash, Skill/);
  assert.match(a, /`mattpocock-skills:codebase-design`/);
  assert.match(a, /never edits/i);
  for (const b of [/framework convention/i, /circular dependenc/i, /layer boundary/i]) assert.match(a, b);
  assert.match(a, /\*\*note\*\*/);
  assert.match(a, /never install/i);
  assert.match(a, /Name the source/);
  assert.match(a, /with no source to name/);
});

test('check seats Architecture and judges standards against recognised tools and stack skills', () => {
  const check = skill('check').replace(/\n\s*/g, ' ');
  const panel = check.slice(check.indexOf('## 2. The review panel'), check.indexOf('## 3.'));
  assert.match(panel, /\| \*\*Architecture\*\* \|[^|]*`temper:architecture-reviewer`/);
  assert.match(panel, /`temper:stack-skills`' Reviewing section/);
  assert.match(panel, /\| \*\*Standards\*\* \|[^|]*stack skills/);
  assert.match(panel, /recognised standards/);
  assert.match(panel, /that config is the standard for the category/);
  assert.match(panel, /recognised-standard breaches beyond it are notes/);
  assert.match(panel, /stack-skill rule/);
  assert.match(panel, /no code/);
  assert.match(panel, /Take that from the caller when it gives one/);
  assert.match(check, /- Architecture: <outcome> \| not run — no code in the diff/);
  assert.match(check, /no installed skill for/);
  const fixes = check.slice(check.indexOf('## 3. Fixes'), check.indexOf('## 4.'));
  assert.match(fixes, /`temper:stack-skills`' Writing section/);
});

test('every writer loads the stack skills before writing code', () => {
  const writers = [['feature', command('feature')], ['bug', command('bug')], ['reshape', skill('reshape')], ['card', skill('card')]];
  for (const [name, text] of writers) assert.match(text.replace(/\n\s*/g, ' '), /`temper:stack-skills`' Writing section/, name);
  const f = command('feature').replace(/\n\s*/g, ' ');
  const pinned = f.slice(f.indexOf('## Handing back to temper'), f.indexOf('### B4.'));
  assert.match(pinned, /`temper:stack-skills`/);
  const b5 = f.slice(f.indexOf('### B5. Build'), f.indexOf('### B6.'));
  assert.match(b5, /stack skills/);
});

test('setup loads the standards skill and keeps temper.md free of rules', () => {
  const setup = command('setup');
  assert.match(setup, /## 4\. Standard tools/);
  assert.match(setup, /Load `temper:standards`/);
  assert.match(setup, /Four passes/);
  assert.match(setup, /the missing-stack-skills line is shown/);
  assert.doesNotMatch(setup, /Skills:/);
});

test('the standards skill offers recognised tools for empty categories only, in their own pull request', () => {
  const s = skill('standards').replace(/\n\s*/g, ' ');
  for (const t of ['ESLint', 'typescript-eslint', 'Prettier', 'Ruff', 'gofmt', 'go vet', 'staticcheck', 'rustfmt', 'Clippy']) assert.ok(s.includes(t), t);
  assert.match(s, /linter, formatter(,| and) type checker/);
  assert.match(s, /never touched/);
  assert.match(s, /changed since the merge-base/);
  assert.match(s, /no matching file changed/);
  assert.match(s, /leaving out deleted paths/);
  assert.match(s, /test -z "\$\(gofmt -l/);
  assert.match(s, /no read-only mode is never run by this skill/);
  assert.doesNotMatch(s, /git checkout -- \./);
  assert.match(s, /never `--force`/);
  assert.match(s, /Any stop or failure after item 3 removes the worktree/);
  assert.match(s, /`chore\/standard-tools`/);
  assert.match(s, /`gh pr create`/);
  assert.match(s, /a new branch `chore\/standard-tools`, pushed and opened as a pull request/);
  assert.match(s, /declines, nothing is added/);
  assert.match(s, /`\.claude\/temper\.md` itself/);
  assert.match(s, /behaves as today/);
  assert.match(s, /would apply but aren't installed/);
  assert.match(s, /This step runs on every path/);
  assert.match(s, /Whenever this pass stops, step 8 still runs/);
  assert.doesNotMatch(s, /install prompt|\/plugin install/);
});
