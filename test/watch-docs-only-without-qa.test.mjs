import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { bash, commit, GATE, HANG, report, writeFile } from './helpers/build-rig.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { rolesThatRan } from './helpers/team-watcher.mjs';
import { cardOfType, inReview, pollUntil, takeDocsOnlyOff, untilStopped } from './helpers/typed-cards.mjs';

const WRITER = 'tech-writer card';
const CHECK = 'check card';
const QA_FILE = '.claude/skills/qa/SKILL.md';
const DOCS_EXAMPLE = 3;
const WRITES = session(
  writeFile('README.md', '# a repo\n\nInstall it with pnpm.'), commit('README.md'), report(DOCS_EXAMPLE));
const CHECKS_CLEAN = session(bash(GATE), report(0,
  ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', `- ${GATE} — it runs`]));

const docsOnlyChore = (writer) => cardOfType('chore',
  { [WRITER]: writer, [CHECK]: CHECKS_CLEAN, 'architect card': [HANG] }, ['docs-only'], { [QA_FILE]: undefined });

describe('in a repo that never had a QA file, a docs-only Chore', { concurrency: 1 }, () => {
  test('goes from Ready to In Review', async () => {
    const t = await docsOnlyChore(WRITES);
    await inReview(t);
    assert.deepEqual([rolesThatRan(t), t.needsYou('s')], [[WRITER, CHECK], []]);
  });

  test('is Blocked for the file before the Architect once docs-only is off', async () => {
    const t = await docsOnlyChore(session(asksUser('tech-writer')));
    await untilStopped(t);
    await takeDocsOnlyOff(t);
    await t.say('s', 'Answer: Both, and the flag is still to be built.');
    await pollUntil(t, () => t.needsYou('s').length === 2, 'the card to stop again');
    await untilStopped(t);
    assert.ok(t.needsYou('s')[1].includes(`o/app has no ${QA_FILE} on main`), t.needsYou('s')[1]);
    assert.deepEqual(rolesThatRan(t), [WRITER]);
  });
});
