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
  assert.match(card, /- Reviewed: /);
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
  assert.equal(plugin.version, '0.10.0');
});
