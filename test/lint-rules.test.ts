import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const eslint = new ESLint({ cwd: ROOT });

// Lints `code` as if it were the file at `filePath`, so that path's config applies.
async function rulesBroken(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath: path.join(ROOT, filePath) });
  return result.messages.map((m) => m.ruleId);
}

const CORE = 'lib/team/core/probe.ts';
const RESTRICTED = '@typescript-eslint/no-restricted-imports';

test('the pure core may not import Node built-ins, with or without node:', async () => {
  for (const from of ['node:fs', 'fs', 'node:child_process', 'path']) {
    const code = `import * as io from '${from}';\nexport const used = io;\n`;
    assert.deepEqual(await rulesBroken(code, CORE), [RESTRICTED], from);
  }
});

test('the pure core may not import Kaneo, sessions or git', async () => {
  for (const from of [
    '../../board.ts',
    '../../kaneo.ts',
    '../../kaneo-auth.ts',
    '../../session.ts',
    '../../safe-git.ts',
    '../../githost/github.ts',
  ]) {
    const code = `import * as io from '${from}';\nexport const used = io;\n`;
    assert.deepEqual(await rulesBroken(code, CORE), [RESTRICTED], from);
  }
});

test('the pure core may import their types, and its own modules', async () => {
  assert.deepEqual(
    await rulesBroken("import type { Card } from '../../board.ts';\nexport type Used = Card;\n", CORE),
    [],
  );
  assert.deepEqual(await rulesBroken("import { decide } from './decide.ts';\nexport const used = decide;\n", CORE), []);
  assert.deepEqual(await rulesBroken("import { x } from './session.ts';\nexport const used = x;\n", CORE), []);
  assert.deepEqual(
    await rulesBroken("import { COLUMN } from '../../workflow.ts';\nexport const used = COLUMN;\n", CORE),
    [],
  );
});

test('outside the pure core, the team may do I/O', async () => {
  const code = "import { readFileSync } from 'node:fs';\nexport const used = readFileSync;\n";
  assert.deepEqual(await rulesBroken(code, 'lib/team/act.ts'), []);
});

test("the size and complexity caps hold in the watcher's, the team's, GitHub's, the watchdog's and upkeep's code, and nowhere else", async () => {
  const body = Array.from({ length: 61 }, (_, i) => `  total += ${i};`).join('\n');
  const long = `export function long() {\n  let total = 0;\n${body}\n  return total;\n}\n`;
  for (const file of [
    'lib/watch.ts',
    'lib/watch/probe.ts',
    'lib/team/probe.ts',
    'lib/team/core/probe.ts',
    'lib/githost/probe.ts',
    'lib/watchdog/probe.ts',
    'lib/upkeep.ts',
    'lib/base-merge.ts',
    'lib/clone-worktrees.ts',
    'lib/land.ts',
    'lib/land-gates.ts',
    'lib/land-run.ts',
    'lib/not-landed.ts',
    'lib/pr-line.ts',
    'lib/push-ticket.ts',
    'lib/pull-request-end.ts',
    'lib/red-checks.ts',
    'lib/ticket-merge.ts',
  ]) {
    assert.deepEqual(await rulesBroken(long, file), ['max-lines-per-function'], file);
  }
  assert.deepEqual(await rulesBroken(long, 'lib/vm/probe.ts'), []);
  const branches = Array.from({ length: 12 }, (_, i) => `  if (n === ${i}) return ${i};`).join('\n');
  const tangled = `export function tangled(n: number) {\n${branches}\n  return -1;\n}\n`;
  assert.deepEqual(await rulesBroken(tangled, 'lib/watch/probe.ts'), ['complexity']);
  const lines = Array.from({ length: 401 }, (_, i) => `export const n${i} = ${i};`).join('\n');
  assert.deepEqual(await rulesBroken(`${lines}\n`, 'lib/watchdog/probe.ts'), ['max-lines']);
});
