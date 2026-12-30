import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { bash, BRANCH, commit, GATE, HANG, report, writeFile } from './helpers/build-rig.mjs';
import { cleanCheckOf, session } from './helpers/fix-sessions.mjs';
import { kill, pullRequests, rolesThatRan } from './helpers/team-watcher.mjs';
import {
  cardOfType, inReview, polls, progressOf, promptsOf, restart, timesRan, untilRole, untilStopped,
} from './helpers/typed-cards.mjs';
import { git } from './helpers/watch-setup.mjs';

const WRITER = 'tech-writer card';
const CHECK = 'check card';
const BOTH = [WRITER, CHECK];
const DOCS_EXAMPLE = 3;
const NOTHING_CHANGED = 'docs: none — nothing user-facing changed';
const ANSWER = 'Say that Node 26 is needed.';
const writesReadme = (text) => session(writeFile('README.md', text), commit('README.md'), report(DOCS_EXAMPLE));
const WRITES = writesReadme('# a repo\n\nInstall it with pnpm.');
const WRITES_AGAIN = writesReadme('# a repo\n\nInstall it with pnpm 12.');
const GATES_OF_EXAMPLE = '- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass';
const BLOCKS = [
  ['verdict: clean', 'verdict: blocking'], ['- minor: K1', '- blocking: K1 README.md:3'],
];
const CHECK_BLOCKS = session(bash(GATE), report(0, [GATES_OF_EXAMPLE, `- ${GATE} — it runs`], ...BLOCKS));
const CHECK_BLOCKS_AGAIN = session(bash(GATE), report(0, [GATES_OF_EXAMPLE, `- ${GATE} — it runs`], ...BLOCKS,
  ['findings:', 'previous:\n- K1 still — the step is wrong\nfindings:']));
const NEEDS_CODE = session(report(1, [NOTHING_CHANGED,
  `${NOTHING_CHANGED}\nfindings:\n- blocking: W1 lib/cli.ts:1 the --help text names no flag`]));

const docsOnlyChore = (work) => cardOfType('chore', work, ['docs-only']);

function filesChanged(t) {
  const remote = t.repos['o/app'].remote;
  return git(['--git-dir', remote, 'diff', '--name-only', 'main', BRANCH]).split('\n').filter(Boolean);
}

describe('a docs-only Chore is built by the Tech writer and judged by the Check', { concurrency: 1 }, () => {
  test('and goes from Ready to In Review with nobody else', async () => {
    const t = await docsOnlyChore({ [WRITER]: WRITES });
    await inReview(t);
    assert.deepEqual(rolesThatRan(t), BOTH);
    assert.match(progressOf(t), /^done:\n- temper: builds it as a docs-only chore\n- tech-writer, /m);
    assert.deepEqual(pullRequests(t).map(({ title }) => title), ['refactor(KAN-1): export csv']);
    assert.deepEqual(filesChanged(t), ['README.md']);
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('and goes back to the Tech writer once when the Check blocks once', async () => {
    const t = await docsOnlyChore({ [WRITER]: [WRITES, WRITES_AGAIN], [CHECK]: [CHECK_BLOCKS, cleanCheckOf(GATE)] });
    await inReview(t);
    assert.deepEqual(rolesThatRan(t), [...BOTH, ...BOTH]);
    assert.match(promptsOf(t, WRITER)[1], /Its first line is `Check blocking:`\./);
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('and goes on once with the answer after the Check blocked twice and temper restarted', async () => {
    const t = await docsOnlyChore({
      [WRITER]: [WRITES, WRITES_AGAIN, [HANG]], [CHECK]: [CHECK_BLOCKS, CHECK_BLOCKS_AGAIN],
    });
    await untilStopped(t);
    assert.deepEqual(rolesThatRan(t), [...BOTH, ...BOTH]);
    assert.match(t.needsYou('s')[0], /The Check has blocked 2 times in a row on the whole card:/);
    restart(t);
    await t.say('s', `Answer: ${ANSWER}`);
    await untilRole(t, WRITER, 3);
    await polls(t, 5);
    assert.deepEqual([timesRan(t, WRITER), timesRan(t, CHECK)], [3, 2]);
    assert.ok(t.comment('s', 'NOTES').includes(`answer: ${ANSWER}`));
  });

  test('and asks the user when the Tech writer needs a change in code', async () => {
    const t = await docsOnlyChore({ [WRITER]: NEEDS_CODE });
    await untilStopped(t);
    assert.deepEqual(rolesThatRan(t), [WRITER]);
    const [needsYou, ...others] = t.needsYou('s');
    assert.deepEqual(others, []);
    assert.match(needsYou, /The Tech writer needs a change in code, and this card is docs-only:/);
    assert.match(needsYou, /\*\*A \(recommended\): Let the whole team build it\*\*\n1\. Remove the label `docs-only`\n2\. /);
    assert.match(needsYou, /\*\*B: Keep it docs-only, and say what the text should say\*\*\n1\. /);
    assert.match(needsYou, /\*\*C: Leave it for later\*\*\n1\. Move this card to Backlog\n/);
  });

  test('and goes on with the Check when temper was killed while it worked', async () => {
    const checks = [[HANG], session(bash(GATE), report(0, [GATES_OF_EXAMPLE, `- ${GATE} — it runs`]))];
    const t = await docsOnlyChore({ [WRITER]: WRITES, [CHECK]: checks });
    await untilRole(t, CHECK);
    await kill(t);
    await untilStopped(t);
    await t.move('s', 'Ready');
    await inReview(t);
    assert.deepEqual(rolesThatRan(t), [WRITER, CHECK, CHECK]);
  });
});
