import assert from 'node:assert/strict';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';
import { sessionIds } from './build-checks.mjs';
import { bash, CODE, commit, DONE, GOOD_WORK, report, rolesThatRan, SKILLS, TEST, writeFile } from './build-rig.mjs';
import { git } from './card-repo.mjs';

export const session = (...actions) => [...SKILLS, ...actions, DONE];

// A pair for report(): what `pattern` finds in that example of the role, and the text to put there instead.
export const edit = (role, pattern, text, example = 0) => [pattern.exec(ROLE_SPECS[role].examples[example].text)[0], text];
export const QUESTION = 'Which columns? A: all (recommended), B: the first';
export const ANSWER = 'All of them, in the order of the table.';
const ANSWER_REPORT = { architect: 1, 'tech-lead': 2 };
export const asks = (role, to, question = QUESTION) =>
  report(0, edit(role, /^to: .*/m, `to: ${to}`), edit(role, /(?<=\nsummary: .*\n)[^]*(?=\ndone\n$)/, `question: ${question}`));
export const asksUser = (role, question = 'Which columns?') => asks(role, 'user', question);
export const asksFirst = (to, question) => [session(asks('engineer', to, question)), session(...GOOD_WORK['engineer 1'])];
export const answers = (role, answer = ANSWER, ...keys) => {
  const example = ANSWER_REPORT[role];
  return report(example, edit(role, /^answer: .*/m, [`answer: ${answer}`, ...keys].join('\n'), example));
};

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

// The Investigator's work.
export const REPRODUCE = 'node missing.js';
const EVIDENCE = 'git log --oneline -1';
export const FINDS_CAUSE = session(bash(REPRODUCE), bash(EVIDENCE), report(0,
  ['node --test test/export-csv.test.ts', REPRODUCE],
  ['- lib/export/csv.ts:12 — the fields are joined as they are\n', ''],
  ['git log --oneline -1 -- lib/export/csv.ts', EVIDENCE]));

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
