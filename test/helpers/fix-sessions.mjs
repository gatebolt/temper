import assert from 'node:assert/strict';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';
import { sessionIds } from './build-checks.mjs';
import { bash, CODE, commit, DONE, report, rolesThatRan, SKILLS, TEST, writeFile } from './build-rig.mjs';
import { git } from './card-repo.mjs';

export const session = (...actions) => [...SKILLS, ...actions, DONE];

export const edit = (role, pattern, text, example = 0) => [pattern.exec(ROLE_SPECS[role].examples[example].text)[0], text];
export const asksUser = (role, question = 'Which columns?') =>
  report(0, edit(role, /^to: .*/m, 'to: user'), edit(role, /(?<=\nsummary: .*\n)[^]*(?=\ndone\n$)/, `question: ${question}`));

export const codeOf = (version) => `export const toCsv = (row: string[]) => row.join(',');\nexport const version = ${version};`;
export const testOf = (version) => `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toCsv, version } from '../${CODE}';
test('a row is joined with commas', () => assert.equal(toCsv(['a', 'b']), 'a,b'));
test('the fix is in', () => assert.equal(version, ${version}));`;
export const RUN_TEST = `node --test ${TEST}`;
export const fix = (version, ...edits) => session(
  writeFile(TEST, testOf(version)), bash(RUN_TEST), writeFile(CODE, codeOf(version)), bash(RUN_TEST), commit(CODE, TEST),
  report(2, ['no-failing-test:\n- R2 — a rename changes no behaviour\n', ''], ...edits),
);

// Answers the finding K1 of the Check before it.
export const cleanCheckOf = (...gates) => session(...gates.map(bash), report(1,
  ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 44 pass', gates.map((gate) => `- ${gate} — it ran`).join('\n')]));

const DECISION = 3;
export const decides = (answer) =>
  session(report(DECISION, ['Double each quote in quoteField in lib/export/csv.ts, before the field is wrapped.', answer]));

export const sessionsBy = (t, role, task) => sessionIds(t).filter((_, i) => rolesThatRan(t)[i] === `${role} ${task}`);
// From the commit that added it, as .scratch/ is taken out of the branch later on.
export function noteFileOf(t, sessionId) {
  const added = git(t.worktree, 'log', '--diff-filter=A', '--format=%H', '--name-only', '--', `.scratch/*/notes/*.${sessionId}.md`);
  const [sha, file] = added.split('\n').filter(Boolean);
  return git(t.worktree, 'show', `${sha}:${file}`);
}
export async function assertReadyToLand(t) {
  await t.finish();
  assert.deepEqual(t.needsYou(), []);
  assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
}
