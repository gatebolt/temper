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
