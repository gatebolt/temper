import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { lineNotThere } from '../lib/team/cited-lines.ts';
import { tempDir } from './helpers/temp-dir.ts';

function folders() {
  const base = realpathSync(tempDir('temper-cited-lines-'));
  const [role, look] = [join(base, 'role'), join(base, 'look')];
  for (const folder of [role, look]) mkdirSync(folder);
  writeFileSync(join(base, 'outside.log'), 'one\ntwo\n');
  writeFileSync(join(role, 'draft.ts'), 'one\ntwo\n');
  writeFileSync(join(role, 'no-end.ts'), 'one\ntwo');
  writeFileSync(join(role, 'empty.ts'), '');
  writeFileSync(join(look, 'committed.ts'), 'one\n');
  symlinkSync(join(base, 'outside.log'), join(role, 'link.log'));
  mkdirSync(join(role, 'store'));
  writeFileSync(join(role, 'store', 'client.js'), 'one\n');
  symlinkSync('store', join(role, 'package'));
  return { base, check: (...evidence: string[]) => lineNotThere(evidence, [role, look]) };
}

test('a named line that is there passes, in either folder and at an absolute path', () => {
  const { base, check } = folders();
  const there = ['draft.ts:1', 'draft.ts:2', './draft.ts:2', 'no-end.ts:2', 'committed.ts:1', `${base}/outside.log:2`];
  for (const location of there) assert.equal(check(`${location} — it is so`), null, location);
});

test('a line behind a link that stays in the folder is there', () => {
  const { check } = folders();
  assert.equal(check('package/client.js:1 — it waits'), null);
  assert.equal(check('package/client.js:2 — it waits'), 'package/client.js:2');
});

test('a named line that is not there is given', () => {
  const { base, check } = folders();
  const missing = ['gone.ts:1', 'draft.ts:3', 'no-end.ts:3', 'draft.ts:0', 'empty.ts:1', 'link.log:1'];
  for (const location of [...missing, `${base}/gone.log:1`, `${base}/outside.log:3`, `${base}:1`]) {
    assert.equal(check('draft.ts:1 — it is so', `${location} — it is so`), location);
  }
});

test('a command is left alone, and nothing named is nothing missing', () => {
  const { check } = folders();
  assert.equal(check('ps -ax — gone.ts:1 runs', 'node --test gone.ts:1 — it hangs'), null);
  assert.equal(check(), null);
});
