import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const eslint = new ESLint({ cwd: repoRoot });

async function messagesFor(filePath: string, text: string) {
  const [result] = await eslint.lintText(text, { filePath });
  return result.messages;
}

function longFile(lines: number): string {
  return Array.from({ length: lines }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
}

test('a 401-line file under lib/team is refused', async () => {
  const messages = await messagesFor('lib/team/x.ts', longFile(401));
  assert.ok(
    messages.some((m) => m.ruleId === 'max-lines'),
    `expected a max-lines message, got ${JSON.stringify(messages.map((m) => m.ruleId))}`,
  );
});

test('the decision core cannot import node:fs', async () => {
  const messages = await messagesFor('lib/team/decide.ts', "import fs from 'node:fs';\nexport { fs };\n");
  assert.ok(
    messages.some((m) => m.ruleId === 'no-restricted-imports'),
    `expected a no-restricted-imports message, got ${JSON.stringify(messages.map((m) => m.ruleId))}`,
  );
});

test('lib/land.ts is not limited', async () => {
  const messages = await messagesFor('lib/land.ts', longFile(401));
  assert.equal(
    messages.some((m) => m.ruleId === 'max-lines'),
    false,
    'lib/land.ts should not be subject to max-lines',
  );
});
