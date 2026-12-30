import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { bash, commit, GATE, HANG, REPO_FILES, report, writeFile } from './helpers/build-rig.mjs';
import { commitFiles, git } from './helpers/card-repo.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { comments } from './helpers/pr-conversation.mjs';
import { kill, rolesThatRan } from './helpers/team-watcher.mjs';
import {
  cardOfType, inReview, pollUntil, polls, progressOf, putDocsOnlyBack, restart, takeDocsOnlyOff, untilRole, untilStopped,
} from './helpers/typed-cards.mjs';
import { count } from './helpers/watch-setup.mjs';

const WRITER = 'tech-writer card';
const ARCHITECT = 'architect card';
const CHECK = 'check card';
const DOCS_EXAMPLE = 3;
const QA_FILE = '.claude/skills/qa/SKILL.md';
const QUESTION = 'Which Node version does the flag need?';
const ANSWER = 'Node 26, and the flag itself is still to be built.';
const AS_CHORE = '- temper: builds it as a chore';
const WRITES = session(writeFile('README.md', '# a repo\n\nInstall it with pnpm.'), commit('README.md'), report(DOCS_EXAMPLE));
const CHECKS_CLEAN = session(bash(GATE), report(0,
  ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', `- ${GATE} — it runs`]));

const docsOnlyChore = (writerSessions) =>
  cardOfType('chore', { [WRITER]: writerSessions, [CHECK]: CHECKS_CLEAN, [ARCHITECT]: [[HANG], [HANG]] }, ['docs-only']);
const answer = (t) => t.say('s', `Answer: ${ANSWER}`);

async function askedByWriter() {
  const t = await docsOnlyChore([session(asksUser('tech-writer', QUESTION)), [HANG]]);
  await untilStopped(t);
  assert.ok(t.needsYou('s')[0].includes(QUESTION), t.needsYou('s')[0]);
  return t;
}

async function assertArchitectStarts(t, ...before) {
  await untilRole(t, ARCHITECT);
  await polls(t, 3);
  assert.deepEqual(rolesThatRan(t), [...before, ARCHITECT]);
  assert.equal(count(t.comments('s').join('\n'), AS_CHORE), 1, progressOf(t));
  const notes = t.comment('s', 'NOTES');
  assert.match(notes, /No longer docs-only:/);
  return notes;
}

function assertHasQuestionAndAnswer(notes) {
  assert.ok(notes.includes(`The Tech writer asked: ${QUESTION}`), notes);
  assert.ok(notes.includes(`answer: ${ANSWER}`), notes);
}

const isProgressAsChore = (init) => init?.body?.includes?.('**PROGRESS**') && init.body.includes(AS_CHORE);

describe('the whole team starts once the user takes docs-only off', { concurrency: 1 }, () => {
  test('and answers the question of the Tech writer: the Architect gets both', async () => {
    const t = await askedByWriter();
    await takeDocsOnlyOff(t);
    await answer(t);
    assertHasQuestionAndAnswer(await assertArchitectStarts(t, WRITER));
    assert.match(progressOf(t), /^- temper: builds it as a docs-only chore\n[^]*^- temper: builds it as a chore$/m);
  });

  test('and answers its second question: the Architect gets the first one with its answer too', async () => {
    const FIRST = 'Which package manager do we name?';
    const t = await docsOnlyChore([session(asksUser('tech-writer', FIRST)), session(asksUser('tech-writer', QUESTION))]);
    await untilStopped(t);
    await t.say('s', 'Answer: pnpm 12');
    await pollUntil(t, () => t.needsYou('s').length === 2, 'the second question');
    await untilStopped(t);
    await takeDocsOnlyOff(t);
    await answer(t);
    const notes = await assertArchitectStarts(t, WRITER, WRITER);
    const forArchitect = notes.slice(notes.indexOf('to: architect'));
    assert.ok(forArchitect.includes(`The Tech writer asked: ${FIRST} Answer: pnpm 12`), notes);
    assertHasQuestionAndAnswer(forArchitect);
  });

  test('also when they do both after the poll has read the board', async () => {
    const t = await askedByWriter();
    let isDone = false;
    t.fetch = async (url, init) => {
      const readsComments = (init?.method ?? 'GET') === 'GET' && String(url).includes(`/comment/${t.tasks.s.id}`);
      if (readsComments && !isDone) {
        isDone = true;
        await takeDocsOnlyOff(t);
        await answer(t);
      }
      return globalThis.fetch(url, init);
    };
    assertHasQuestionAndAnswer(await assertArchitectStarts(t, WRITER));
  });

  test('also when temper restarts between the label and the answer', async () => {
    const t = await askedByWriter();
    await takeDocsOnlyOff(t);
    await polls(t, 2);
    restart(t);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('s'), rolesThatRan(t)], ['Blocked', [WRITER]]);
    await answer(t);
    assertHasQuestionAndAnswer(await assertArchitectStarts(t, WRITER));
  });

  test('and moves the card to Ready without an answer: the Architect gets the question', async () => {
    const t = await askedByWriter();
    await takeDocsOnlyOff(t);
    await t.move('s', 'Ready');
    const notes = await assertArchitectStarts(t, WRITER);
    assert.ok(notes.includes(`The Tech writer asked: ${QUESTION}`), notes);
    assert.doesNotMatch(notes, /^answer: /m);
  });

  test('also when temper is killed right after PROGRESS says so', async () => {
    const t = await askedByWriter();
    await takeDocsOnlyOff(t);
    await answer(t);
    let isDead = false;
    t.fetch = async (url, init) => {
      if (isDead) throw new TypeError('fetch failed');
      const reply = await globalThis.fetch(url, init);
      isDead = isProgressAsChore(init);
      return reply;
    };
    await assert.rejects(untilRole(t, ARCHITECT), { code: 'NETWORK' });
    t.fetch = globalThis.fetch;
    await kill(t);
    await untilStopped(t);
    assert.deepEqual(rolesThatRan(t), [WRITER]);
    await t.move('s', 'Ready');
    assertHasQuestionAndAnswer(await assertArchitectStarts(t, WRITER));
  });

  test('also when Kaneo loses the reply to the PROGRESS that says so', async () => {
    const t = await askedByWriter();
    await takeDocsOnlyOff(t);
    await answer(t);
    let lost = 0;
    t.fetch = async (url, init) => {
      const reply = await globalThis.fetch(url, init);
      if (lost > 0 || !isProgressAsChore(init)) return reply;
      lost += 1;
      throw new TypeError('fetch failed');
    };
    await assert.rejects(untilRole(t, ARCHITECT), { code: 'NETWORK' });
    assertHasQuestionAndAnswer(await assertArchitectStarts(t, WRITER));
    assert.equal(lost, 1);
  });

  test('of a finished card, and somebody comments on its pull request', async () => {
    const t = await docsOnlyChore([WRITES, [HANG]]);
    t.setGh({ permissions: { owner: 'admin', ana: 'write' } });
    await inReview(t);
    await takeDocsOnlyOff(t);
    await polls(t, 2);
    assert.deepEqual(rolesThatRan(t), [WRITER, CHECK]);
    comments(t, 1, 'Please add the flag too');
    const notes = await assertArchitectStarts(t, WRITER, CHECK);
    assert.ok(notes.includes('ana on the pull request: Please add the flag too'), notes);
  });
});

test('docs-only that is taken off and put back before the answer changes nothing', async () => {
  const t = await askedByWriter();
  await takeDocsOnlyOff(t);
  await polls(t, 2);
  await putDocsOnlyBack(t);
  await answer(t);
  await untilRole(t, WRITER, 2);
  await polls(t, 3);
  assert.deepEqual(rolesThatRan(t), [WRITER, WRITER]);
  assert.doesNotMatch(t.comments('s').join('\n'), new RegExp(AS_CHORE));
});

test('a repo without a QA file stops the card before the Architect, who starts once the file is there', async () => {
  const t = await askedByWriter();
  const { seed } = t.repos['o/app'];
  rmSync(join(seed, QA_FILE));
  git(seed, 'commit', '-qam', 'chore: drop the QA file');
  git(seed, 'push', '-q', 'origin', 'main');
  await takeDocsOnlyOff(t);
  await answer(t);
  await pollUntil(t, () => t.needsYou('s').length === 2, 'the card to stop again');
  await untilStopped(t);
  assert.ok(t.needsYou('s')[1].includes(`o/app has no ${QA_FILE} on main`), t.needsYou('s')[1]);
  assert.deepEqual(rolesThatRan(t), [WRITER]);
  commitFiles(seed, { [QA_FILE]: REPO_FILES[QA_FILE] }, 'chore: add the QA file');
  git(seed, 'push', '-q', 'origin', 'main');
  await t.move('s', 'Ready');
  assertHasQuestionAndAnswer(await assertArchitectStarts(t, WRITER));
});
