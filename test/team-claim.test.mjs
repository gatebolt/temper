import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { CANNOT_TELL } from '../lib/team/core/ticket/built-so-far.ts';
import { claimed, containersWereLookedFor } from './helpers/build-checks.mjs';
import {
  BRANCH, buildRig, closeBuildRigs, DESCRIPTION, FAILS, HANG, openBuildRigs, SECRET,
} from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { choiceText } from './helpers/needs-you-choices.mjs';

before(openBuildRigs);
after(closeBuildRigs);

async function assertNotBuilt(t, reason) {
  assert.equal(await t.claim(), null);
  assert.equal(await t.column(), 'Blocked');
  const [needsYou, ...others] = t.needsYou();
  assert.deepEqual(others, []);
  assert.match(needsYou, reason);
  assert.match(needsYou, /\*\*What you can do:\*\*\n\n\*\*A \(recommended\): [^\n]+\*\*\n1\. /);
  assert.match(needsYou, /\n\*\*Built so far:\*\* Nothing yet\.\n/);
  assert.deepEqual(t.branches(), ['main']);
  assert.equal(existsSync(t.worktree), false);
  assert.deepEqual(t.ran(), []);
}

const QA_FILE = '.claude/skills/qa/SKILL.md';
const NO_QA_FILE = { [QA_FILE]: undefined };
const temperMd = (text) => ({ '.claude/temper.md': text });
const DOCS_ONLY_BUG = { labels: ['type:bug', 'docs-only'] };
const CLASH = /This card has two labels that don't go together\. type:bug means the code must be fixed\./;

describe('a card that temper cannot build goes to Blocked, with nothing made', { concurrency: 4 }, () => {
  for (const [what, options, reason] of [
    ['a Spike', { card: { labels: ['type:spike'] } }, /This card is a Spike: .* That comes with TEMPER-154, research cards/],
    ['a Bug with docs-only', { card: DOCS_ONLY_BUG }, CLASH],
    ['a Bug with docs-only in a repo that is not ready', { card: DOCS_ONLY_BUG,
      files: { ...temperMd('- Gates: none\n'), ...NO_QA_FILE } }, CLASH],
    ['a Story under an Epic', { others: [{ title: 'epic', column: 'Ready', labels: ['type:epic'] }], under: 1 },
      /The Epic of this card is in no Initiative.*[^]*1\. Put its Epic under an Initiative\n/],
    ['a Story with cards under it', { others: [{ title: 'child', column: 'Backlog', labels: ['type:story'], parent: 0 }] },
      /This card is above or below another card that is no Epic or Initiative/],
    ['a Story with no criteria numbers', { card: { description: DESCRIPTION.replaceAll(/C\d: /g, '') } },
      /the acceptance criteria are numbered in order from C1/],
    ['a repo with no install line', { files: temperMd('- Gates: none\n') }, /no "- Install:" line/],
    ['a repo with an empty gates line', { files: temperMd('- Install: none\n- Gates:\n') }, /write "- Gates: none" for no gates/],
    ['a repo with no QA file', { files: NO_QA_FILE }, /no \.claude\/skills\/qa\/SKILL\.md/],
  ]) {
    test(what, async () => {
      const t = await buildRig(options);
      await assertNotBuilt(t, reason);
    });
  }
});

test('a docs-only Chore is claimed in a repo with no QA file', async () => {
  const t = await buildRig({ card: { labels: ['type:chore', 'docs-only'] }, files: NO_QA_FILE });
  assert.notEqual(await t.claim(), null);
  assert.deepEqual(t.needsYou(), []);
});

test('a card that already has a branch on GitHub is Blocked, and the branch is left as it was', async () => {
  const t = await buildRig();
  const sha = t.pushFiles({ 'old.txt': 'old work\n' }, 'feat/KAN-1-older-name');
  assert.equal(await t.claim(), null);
  assert.equal(await t.column(), 'Blocked');
  assert.match(t.needsYou()[0], /already has the branch feat\/KAN-1-older-name/);
  assert.ok(t.needsYou()[0].includes(choiceText('B', 'Start again with a new card',
    ['Make a new card with the same type and description, and with the label `docs-only` if this card has it',
      'Move the new card to Ready'],
    "temper builds the new card from the start. This card's branch keeps its commits.")), t.needsYou()[0]);
  assert.ok(t.needsYou()[0].includes(`\n**Built so far:** ${CANNOT_TELL}\n`), t.needsYou()[0]);
  assert.equal(t.ctx.host.take(t.host.remote, 'feat/KAN-1-older-name'), sha);
  assert.deepEqual(t.ran(), []);
});

test('what the user is told holds no secret', async () => {
  const t = await buildRig({ card: { description: DESCRIPTION.replace('C2: commas', SECRET) } });
  await t.claim();
  assert.match(t.needsYou()[0], /got "- \[ \] \*\*\*/);
  assert.equal(JSON.stringify(t.fake.requests.map(({ body }) => body)).includes('hunter'), false);
});

test('GitHub out of reach leaves the card in Ready, and the next poll takes it', async () => {
  const t = await buildRig();
  const back = t.takeGithubDown();
  await assert.rejects(t.claim(), { name: 'HostError' });
  assert.equal(await t.column(), 'Ready');
  assert.deepEqual(t.comments(), []);
  back();
  assert.notEqual(await t.claim(), null);
});

test('a mirror that only a person can repair sends the card to Blocked', async () => {
  const t = await buildRig();
  git(t.ctx.host.mirror, 'config', 'http.proxy', 'http://elsewhere');
  await assertNotBuilt(t, /temper could not look at the repo:\n```text\nmirror .*remove the mirror/);
});

test('a card that can be built is given back untouched until its first tick', async () => {
  const t = await buildRig();
  const build = await t.claim();
  assert.equal(build.card.ticket, 'KAN-1');
  assert.deepEqual(t.comments(), []);
  assert.equal(build.isRunning(), false);
});

describe('a card that stopped before temper ended', { concurrency: 3 }, () => {
  const stoppedBefore = async (work = {}) => {
    const t = await claimed({ work: { 'architect card': [FAILS], ...work } });
    await t.finish();
    t.m.stoppedCards.clear();
    return t;
  };

  test('and was dragged to In Progress goes on', async () => {
    const t = await stoppedBefore({ 'architect card': [[FAILS], [HANG]] });
    await t.usersBoard.moveCard(t.task.id, 'In Progress');
    assert.notEqual(await t.claim(), null);
    await t.pollUntil(() => t.ran().length === 2, 'the Architect to start again');
    assert.equal(t.needsYou().length, 1);
  });

  test('is held when it is claimed from Ready, and not told that its branch is there already', async () => {
    const t = await stoppedBefore();
    await t.usersBoard.moveCard(t.task.id, 'Ready');
    assert.equal(await t.claim(), null);
    assert.equal(t.m.stoppedCards.has(t.task.id), true);
    assert.deepEqual([await t.column(), t.needsYou().length], ['Ready', 1]);
  });
});

describe('a card found In Progress when the watcher starts', { concurrency: 4 }, () => {
  test('goes to Blocked, and its STATUS and label no longer say a role is at work', async () => {
    const t = await buildRig({ work: { 'architect card': [HANG] } });
    await t.claim();
    await t.untilRunning('architect card');
    assert.match(t.comment('STATUS'), /\*\*Now:\*\* the Architect is at work/);
    const killed = t.build;
    const dockerCallsBefore = t.dockerCalls().length;
    assert.equal(await t.claim(), null);
    const dockerCalls = t.dockerCalls().slice(dockerCallsBefore);
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /temper stopped while the Architect was at work\./);
    assert.match(t.comment('STATUS'), /\*\*Now:\*\* temper has stopped, and the card waits for you\. \*\*Next:\*\* nothing\./);
    assert.equal(t.comments().filter((text) => text.includes('**STATUS**')).length, 1);
    assert.match(t.comment('NOTES'), /to the Architect/);
    assert.deepEqual(await t.labels(), ['type:story']);
    await killed.stop(t.ctx, 'over');
    assert.ok(containersWereLookedFor(dockerCalls), dockerCalls.join('\n'));
  });

  const statuses = (t) => t.comments().filter((text) => text.includes('**STATUS**'));
  const hasStopped = /\*\*Now:\*\* temper has stopped, and the card waits for you\. \*\*Next:\*\* nothing\./;

  async function killedWhileItWaitsForGithub(t) {
    const back = t.takeGithubDown();
    await assert.rejects(t.poll(), { name: 'HostError' });
    assert.match(statuses(t).at(-1), /\*\*Now:\*\* temper waits for GitHub/);
    back();
    assert.equal(await t.claim(), null);
    assert.equal(await t.column(), 'Blocked');
  }

  test('after a kill while its first tick waited for GitHub has a STATUS that says temper has stopped', async () => {
    const t = await claimed();
    await killedWhileItWaitsForGithub(t);
    assert.equal(statuses(t).length, 1);
    assert.match(statuses(t)[0], hasStopped);
  });

  test('after such a kill has the STATUS of the new build put right, not that of an older one', async () => {
    const t = await claimed({ work: { 'architect card': [FAILS] } });
    await t.finish();
    const [older] = statuses(t);
    await t.usersBoard.moveCard(t.task.id, 'Ready');
    git(t.clone, 'worktree', 'remove', '--force', t.worktree);
    git(t.clone, 'branch', '-D', BRANCH);
    // As after a restart: a card that temper holds goes on, and is not built anew.
    t.m.stoppedCards.clear();
    t.clock.ahead = 3_600_000;
    assert.notEqual(await t.claim(), null);
    await killedWhileItWaitsForGithub(t);
    assert.equal(statuses(t).length, 2);
    assert.equal(statuses(t)[0], older);
    assert.match(statuses(t)[1], hasStopped);
  });

  test('goes to Blocked although Kaneo refuses for good to take its role label off', async () => {
    const t = await buildRig({ card: { column: 'In Progress', labels: ['type:story', 'role:architect'] } });
    t.ctx.board.unlabel = async () => {
      throw new KaneoError({ status: 400, code: 'BAD_REQUEST', message: 'no such label' });
    };
    assert.equal(await t.claim(), null);
    assert.equal(await t.column(), 'Blocked');
    assert.equal(t.needsYou().length, 1);
    assert.ok(t.posts.some((line) => /KAN-1 watch: note — .*label role:architect.*no such label/.test(line)), t.posts.join('\n'));
  });

  test('is tried again when its role label cannot be taken off as Kaneo is down', async () => {
    const t = await buildRig({ card: { column: 'In Progress', labels: ['type:story', 'role:architect'] } });
    const { unlabel } = t.ctx.board;
    t.ctx.board.unlabel = async () => {
      throw new KaneoError({ status: 503, code: undefined, message: 'Kaneo is down' });
    };
    await assert.rejects(t.claim(), /Kaneo is down/);
    assert.equal(await t.column(), 'In Progress');
    t.ctx.board.unlabel = unlabel;
    assert.equal(await t.claim(), null);
    assert.deepEqual(await t.labels(), ['type:story']);
  });

  test('that is ready to land is left to landing', async () => {
    const t = await buildRig({ card: { column: 'In Progress', labels: ['type:story', 'ready-to-land'] } });
    assert.equal(await t.claim(), null);
    assert.equal(await t.column(), 'In Progress');
    assert.deepEqual(t.comments(), []);
  });

  test('with a story file that a crash cut short still goes to Blocked', async () => {
    const t = await buildRig({ card: { column: 'In Progress' } });
    mkdirSync(t.o.paths.cards, { recursive: true });
    writeFileSync(t.storyFile, '{"startedAt": 17');
    assert.equal(await t.claim(), null);
    assert.equal(await t.column(), 'Blocked');
    assert.equal(t.comment('STATUS'), '');
  });

  test('is tried again when Kaneo cannot be reached', async () => {
    const t = await buildRig({ card: { column: 'In Progress' } });
    t.fake.state.commentRefusal = 500;
    await assert.rejects(t.claim(), { name: 'KaneoError' });
    t.fake.state.commentRefusal = null;
    assert.equal(await t.claim(), null);
    assert.equal(t.needsYou().length, 1);
  });
});
