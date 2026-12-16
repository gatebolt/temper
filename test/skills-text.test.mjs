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

test('the plugin version is bumped for faster feature, bug and refactor runs', () => {
  const plugin = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(plugin.version, '0.11.0');
});
