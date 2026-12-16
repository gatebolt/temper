import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const skill = (name) => readFileSync(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');

test('check keeps the full panel as its default and offers a light one', () => {
  const check = skill('check');
  assert.match(check, /\*\*Panel\*\* — `full`[^\n]*default/);
  assert.match(check, /not run — light panel/);
  assert.match(check, /\*\*Security sits only when the branch earns it\.\*\*/);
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

test('the plugin version is bumped for the card skill change', () => {
  const plugin = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(plugin.version, '0.11.0');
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
