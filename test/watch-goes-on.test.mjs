import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { mirrorDir } from '../lib/paths.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { CANNOT_TELL } from '../lib/team/core/ticket/built-so-far.ts';
import { bash, BRANCH, FAILS, GATE, GOOD_WORK, HANG, report, teamScript } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { heldCard } from './helpers/finished-card.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { now, rolesThatRan } from './helpers/team-watcher.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { fake, git, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const ANSWER = 'Name and price.';
const ASKS = session(asksUser('architect'));
const DIED = [FAILS];
const ENGINEER_DIES = { 'engineer 1': [DIED, session(...GOOD_WORK['engineer 1'])] };
const PLANNED = ['architect card', 'tech-lead card'];
const REST = ['engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card'];
const LOOKS = session(report(5));
const SLUG = 'kan-1-export-csv';

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
const TRIES = { tries: 400 };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, TRIES);
const restart = (t) => { t.opts = { ...t.opts }; };
const isHeld = (t) => memoOf(t.opts).stoppedCards.has(t.tasks.s.id);
const rolesOf = (t, ticket = 'KAN-1') => rolesThatRan(t).filter((_, i) => sessionTickets(t)[i] === ticket);
const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', SLUG);
const storyFile = (t) => join(t.state, 'cards', 'KAN-1.story.json');
const inReview = (t) => pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in review');
const untilRoles = (t, count) => pollUntil(t, () => rolesOf(t).length === count, `${count} sessions`);

function takeOffCard(t, title) {
  const { comments } = fake.state;
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    if (comments[i].taskId === t.tasks.s.id && comments[i].content.includes(`**${title}**`)) comments.splice(i, 1);
  }
}

async function stopped(work, { cards = [], files, before = async () => {} } = {}) {
  const t = await setup({ cards: [story(), ...cards], gates: GATE, files, script: {
    ...teamScript('KAN-1', { work }), ...teamScript('KAN-2', { work: { 'architect card': [HANG] } }),
  } });
  await before(t);
  await pollUntil(t, () => t.columnNow('s') === 'Blocked' && memoOf(t.opts).build === null, 'the card to stop');
  return t;
}

describe('after temper ended', { concurrency: 1 }, () => {
  test('a card that waits for Ready goes on', async () => {
    const installs = join(tempDir('temper-installs-'), 'log');
    const files = { '.claude/temper.md': `- Install: echo "$PWD" >> ${installs}\n- Gates: ${GATE}\n` };
    const t = await stopped(ENGINEER_DIES, { files, cards: [story({ key: 'b', column: 'Backlog', position: -1 })] });
    restart(t);
    await polls(t, 2);
    assert.equal(t.columnNow('s'), 'Blocked');
    await t.move('b', 'Ready');
    await t.move('s', 'Ready');
    await inReview(t);
    assert.deepEqual(rolesOf(t), [...PLANNED, 'engineer 1', ...REST]);
    assert.equal(sessionTickets(t).includes('KAN-2'), false, 'the new card waits');
    assert.equal(readFileSync(installs, 'utf8').split('\n').filter((folder) => folder.endsWith(SLUG)).length, 2);
    assert.equal(t.needsYou('s').length, 1);
    assert.match(t.comment('s', 'NOTES'), /Cut off:/);
    const checked = t.comment('s', 'STATUS').split('The Architect (the whole card, round 1): its report and its commits are in the branch');
    assert.equal(checked.length, 2, 'the walk is shown once');
  });

  describe('an Answer: written while temper was off', () => {
    test('reaches the role that asked, and an older one does nothing', async () => {
      const t = await stopped({ 'architect card': [ASKS, [HANG]] }, { before: (card) => card.say('s', 'Answer: an old one') });
      restart(t);
      await polls(t, 3);
      assert.deepEqual([t.columnNow('s'), t.calls().length, t.needsYou('s').length], ['Blocked', 1, 1]);
      restart(t);
      await t.say('s', `Answer: ${ANSWER}`);
      await untilRoles(t, 2);
      assert.match(t.comment('s', 'NOTES'), /answer: Name and price\./);
      assert.doesNotMatch(t.comment('s', 'NOTES'), /an old one/);
    });

    test('does nothing under a NEEDS YOU that asks for none', async () => {
      const t = await stopped({ 'architect card': [DIED, [HANG]] });
      restart(t);
      await t.say('s', `Answer: ${ANSWER}`);
      await polls(t, 3);
      assert.deepEqual([t.columnNow('s'), isHeld(t), t.calls().length], ['Blocked', false, 1]);
    });

    test('counts without PROGRESS when it came after the NEEDS YOU', async () => {
      const t = await stopped({ 'architect card': [ASKS, LOOKS, [HANG]] }, { before: (card) => card.say('s', 'Answer: an old one') });
      restart(t);
      takeOffCard(t, 'PROGRESS');
      rmSync(storyFile(t));
      await polls(t, 2);
      assert.equal(t.columnNow('s'), 'Blocked');
      await t.say('s', `Answer: ${ANSWER}`);
      await untilRoles(t, 2);
      const said = t.comment('s', 'NOTES');
      assert.match(said, /temper could not tell where this card is/);
      assert.doesNotMatch(said, /an old one/);
    });
  });

  test('on hold in Backlog, it goes on from Ready', async () => {
    const t = await stopped({ 'architect card': [DIED, [HANG]] });
    await t.move('s', 'Backlog');
    await poll(t);
    restart(t);
    await polls(t, 2);
    assert.equal(t.columnNow('s'), 'Backlog');
    await t.move('s', 'Ready');
    await untilRoles(t, 2);
  });

  test('dragged to In Progress, it goes on', async () => {
    const t = await stopped({ 'architect card': [DIED, [HANG]] });
    restart(t);
    await t.move('s', 'In Progress');
    await untilRoles(t, 2);
    assert.equal(t.needsYou('s').length, 1);
  });

  test('renamed while temper was off', async () => {
    const t = await stopped({ ...ENGINEER_DIES, 'reviewer 1': [HANG] });
    restart(t);
    fake.state.tasks.find(({ id }) => id === t.tasks.s.id).title = 'Another name';
    await t.move('s', 'Ready');
    await untilRoles(t, 5);
    assert.deepEqual(readdirSync(join(t.clone(), '.claude', 'worktrees')), [SLUG]);
    assert.notEqual(t.onRemote(BRANCH), null);
  });

  test('the user pushed while temper was off', async () => {
    const check = session(...GOOD_WORK['check card']);
    const t = await stopped({ 'check card': [DIED, check, [HANG]] });
    restart(t);
    const { seed } = t.repos['o/app'];
    git(['-C', seed, 'fetch', '-q', 'origin']);
    git(['-C', seed, 'checkout', '-q', '-b', 'theirs', `origin/${BRANCH}`]);
    const sha = commitFiles(seed, { 'lib/theirs.ts': 'export {};\n' }, 'fix: the user helps');
    git(['-C', seed, 'push', '-q', 'origin', `HEAD:${BRANCH}`]);
    await t.move('s', 'Ready');
    await untilRoles(t, 10);
    assert.deepEqual(rolesOf(t).slice(7), ['check card', 'qa card', 'check card']);
    git(['--git-dir', t.repos['o/app'].remote, 'merge-base', '--is-ancestor', sha, BRANCH]);
  });

  function deleteBranchEverywhere(t) {
    git(['-C', t.clone(), 'worktree', 'remove', '--force', worktreeOf(t)]);
    git(['-C', t.clone(), 'branch', '-D', BRANCH]);
    if (t.onRemote(BRANCH) !== null) git(['--git-dir', t.repos['o/app'].remote, 'update-ref', '-d', `refs/heads/${BRANCH}`]);
    rmSync(join(t.state, 'prs.json'), { force: true });
    t.setGh({ prs: [] });
  }

  test('the branch is gone everywhere', async () => {
    const t = await stopped(ENGINEER_DIES);
    restart(t);
    deleteBranchEverywhere(t);
    await t.move('s', 'Ready');
    await pollUntil(t, () => t.needsYou('s').length === 2, 'the second NEEDS YOU');
    assert.match(t.needsYou('s')[1], new RegExp(`The branch ${BRANCH} is gone`));
    assert.deepEqual([t.columnNow('s'), t.calls().length], ['Blocked', 3]);
  });

  test('the branch is gone everywhere with no step done: the card is built from the start', async () => {
    const t = await stopped({ 'architect card': [DIED, [HANG]] });
    restart(t);
    deleteBranchEverywhere(t);
    await t.move('s', 'Ready');
    await untilRoles(t, 2);
    assert.doesNotMatch(t.comment('s', 'NOTES'), /Cut off:/);
  });

  test('a branch that the team never worked on', async () => {
    const t = await setup({ cards: [story({ column: 'Backlog' })] });
    await poll(t);
    git(['-C', t.clone(), 'checkout', '-q', '-b', 'feat/KAN-1-mine']);
    commitFiles(t.clone(), { 'mine.txt': 'mine\n' });
    git(['-C', t.clone(), 'checkout', '-q', 'main']);
    await t.move('s', 'Ready');
    await polls(t, 2);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, t.calls().length], ['Blocked', 1, 0]);
    assert.match(t.needsYou('s')[0], /already has the branch feat\/KAN-1-mine/);
  });

  test('a finished card with a red pull request, moved to Ready after a restart', async () => {
    const { t } = await heldCard({ card: { column: 'Blocked' }, phase: 'blocked' });
    restart(t);
    await t.move('s', 'Ready');
    await polls(t, 2);
    assert.equal(isHeld(t), false);
    assert.equal(JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0].phase, 'review');
    assert.deepEqual([t.columnNow('s'), t.needsYou('s'), t.calls()], ['In Review', [], []]);
  });

  test('its pull request was closed, and the branch is still on GitHub', async () => {
    const t = await stopped(ENGINEER_DIES);
    t.setGh({ prs: t.ghState().prs.map((pr) => ({ ...pr, state: 'CLOSED' })) });
    await pollUntil(t, () => t.columnNow('s') === 'Backlog', 'upkeep to see it');
    assert.notEqual(t.onRemote(BRANCH), null);
    restart(t);
    await t.move('s', 'Ready');
    await polls(t, 2);
    assert.match(t.needsYou('s').at(-1), /already has the branch/);
    assert.deepEqual([t.columnNow('s'), t.calls().length], ['Blocked', 3]);
  });

  test('PROGRESS alone deleted by the user', async () => {
    const t = await stopped({ ...ENGINEER_DIES, 'reviewer 1': [HANG] });
    restart(t);
    takeOffCard(t, 'PROGRESS');
    await t.move('s', 'Ready');
    await untilRoles(t, 5);
    assert.deepEqual(rolesOf(t).slice(2), ['engineer 1', 'engineer 1', 'reviewer 1']);
    assert.match(t.comment('s', 'PROGRESS'), /now: reviewer, task 1/);
  });

  test('PROGRESS and the story file deleted', async () => {
    const t = await stopped({
      ...ENGINEER_DIES, 'architect card': [session(...GOOD_WORK['architect card']), DIED, LOOKS], 'reviewer 1': [HANG],
    });
    restart(t);
    takeOffCard(t, 'PROGRESS');
    rmSync(storyFile(t));
    await t.move('s', 'Ready');
    await pollUntil(t, () => t.needsYou('s').length === 2, 'the look to stop');
    restart(t);
    await t.move('s', 'Ready');
    await untilRoles(t, 8);
    assert.deepEqual(rolesOf(t).slice(3), ['architect card', 'architect card', 'tech-lead card', 'engineer 1', 'reviewer 1']);
    assert.match(t.comment('s', 'PROGRESS'), /temper: could not tell where the card was: "PROGRESS was not there/);
  });

  test('the state folder and the clone deleted', async () => {
    const refused = session(bash('true'));
    const t = await stopped({ 'engineer 1': [DIED, refused, session(...GOOD_WORK['engineer 1'])], 'reviewer 1': [HANG] });
    const before = t.comments('s').filter((text) => text.includes('**STATUS**')).length;
    restart(t);
    for (const name of readdirSync(t.state)) if (name !== 'safety-net') rmSync(join(t.state, name), { recursive: true });
    for (const folder of [t.clone(), mirrorDir(t.home, 'o/app'), join(t.home, '.claude')]) rmSync(folder, { recursive: true });
    writeFileSync(t.clockFile, String(3_600_000));
    await t.move('s', 'Ready');
    await untilRoles(t, 6);
    assert.deepEqual(rolesOf(t).slice(2), ['engineer 1', 'engineer 1', 'engineer 1', 'reviewer 1']);
    assert.equal(t.comments('s').filter((text) => text.includes('**STATUS**')).length, before + 1);
    assert.equal(t.needsYou('s').length, 1);
  });

  test('one card that can\'t be restored', async () => {
    const t = await stopped(ENGINEER_DIES, { cards: [story({ key: 'b', column: 'Backlog' })] });
    restart(t);
    const index = join(t.clone(), '.git', 'worktrees', SLUG, 'index');
    assert.ok(existsSync(index));
    writeFileSync(index, 'not an index');
    await t.move('s', 'Ready');
    await t.move('b', 'Ready');
    await pollUntil(t, () => sessionTickets(t).includes('KAN-2'), 'the other card to be built');
    assert.equal(t.columnNow('s'), 'Blocked');
    assert.equal(t.needsYou('s').length, 2);
    assert.match(t.needsYou('s')[1], /temper could not go on with the card:\n```text\n.*index/);
    assert.ok(t.needsYou('s')[1].includes(`\n**Built so far:** ${CANNOT_TELL}\n`), t.needsYou('s')[1]);
  });

  test('one Blocked card with an answer that GitHub fails on', async () => {
    const t = await stopped({ 'architect card': [ASKS, [HANG]] }, { cards: [story({ key: 'b', column: 'Backlog' })] });
    restart(t);
    rmSync(join(t.state, 'prs.json'), { force: true });
    t.setGh({ fail: { 'pr list': 'HTTP 502' } });
    await t.say('s', `Answer: ${ANSWER}`);
    await t.move('b', 'Ready');
    await pollUntil(t, () => sessionTickets(t).includes('KAN-2'), 'the other card to be built');
    assert.deepEqual([t.columnNow('s'), isHeld(t), t.needsYou('s').length], ['Blocked', false, 1]);
    t.setGh({ fail: {} });
    await pollUntil(t, () => isHeld(t), 'the card to be restored');
  });

  test('one card that GitHub fails on, while another is being built', async () => {
    const t = await stopped({ ...ENGINEER_DIES, 'reviewer 1': [HANG] }, { cards: [story({ key: 'b' })] });
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify({
      ...teamScript('KAN-1', { work: { ...ENGINEER_DIES, 'reviewer 1': [HANG] } }),
      ...teamScript('KAN-2', { work: { 'architect card': [session(bash('true')), [HANG]] } }),
    }));
    restart(t);
    // As after its record was lost.
    rmSync(join(t.state, 'prs.json'));
    t.setGh({ fail: { 'pr list': 'HTTP 502' } });
    await pollUntil(t, () => sessionTickets(t).includes('KAN-2'), 'the other card to be built');
    await t.move('s', 'Ready');
    await pollUntil(t, () => rolesOf(t, 'KAN-2').length === 2, 'the build to go on');
    assert.deepEqual([t.columnNow('s'), isHeld(t), t.needsYou('s').length], ['Ready', false, 1]);
    assert.match(t.events(), /KAN-1 watch: note — .*GitHub/);
    t.setGh({ fail: {} });
    await pollUntil(t, () => t.columnNow('s') === 'In Progress', 'the card to be taken up');
    assert.equal(isHeld(t), true);
    assert.match(now(t), /goes on with this card after KAN-2/);
  });
});
