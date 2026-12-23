import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import {
  buildRig, closeBuildRigs, DESCRIPTION, HANG, openBuildRigs, SECRET,
} from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';

before(openBuildRigs);
after(closeBuildRigs);

async function assertNotBuilt(t, reason) {
  assert.equal(await t.claim(), null);
  assert.equal(await t.column(), 'Blocked');
  const [needsYou, ...others] = t.needsYou();
  assert.deepEqual(others, []);
  assert.match(needsYou, reason);
  assert.match(needsYou, /\*\*What you can do:\*\*\n- A \(recommended\): /);
  assert.deepEqual(t.branches(), ['main']);
  assert.equal(existsSync(t.worktree), false);
  assert.deepEqual(t.ran(), []);
}

const temperMd = (text) => ({ '.claude/temper.md': text });

describe('a card that temper cannot build goes to Blocked, with nothing made', { concurrency: 4 }, () => {
  for (const [what, options, reason] of [
    ['a Bug', { card: { labels: ['type:bug'] } }, /This card is a Bug, .* until TEMPER-129 is done/],
    ['a Story under an Epic', { others: [{ title: 'epic', column: 'Ready', labels: ['type:epic'] }], under: 1 },
      /part of an Epic or an Initiative/],
    ['a Story with cards under it', { others: [{ title: 'child', column: 'Backlog', labels: ['type:story'], parent: 0 }] },
      /part of an Epic or an Initiative/],
    ['a Story with no criteria numbers', { card: { description: DESCRIPTION.replaceAll(/C\d: /g, '') } },
      /the acceptance criteria are numbered in order from C1/],
    ['a repo with no install line', { files: temperMd('- Gates: none\n') }, /no "- Install:" line/],
    ['a repo with an empty gates line', { files: temperMd('- Install: none\n- Gates:\n') }, /write "- Gates: none" for no gates/],
    ['a repo with no QA file', { files: { '.claude/skills/qa/SKILL.md': undefined } }, /no \.claude\/skills\/qa\/SKILL\.md/],
  ]) {
    test(what, async () => {
      const t = await buildRig(options);
      await assertNotBuilt(t, reason);
    });
  }
});

test('a card that already has a branch on GitHub is Blocked, and the branch is left as it was', async () => {
  const t = await buildRig();
  const sha = t.pushFiles({ 'old.txt': 'old work\n' }, 'feat/KAN-1-older-name');
  assert.equal(await t.claim(), null);
  assert.equal(await t.column(), 'Blocked');
  assert.match(t.needsYou()[0], /already has the branch feat\/KAN-1-older-name/);
  assert.match(t.needsYou()[0], /start again: close its pull request, delete the branch feat\/KAN-1-older-name/);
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

describe('a card found In Progress when the watcher starts', { concurrency: 4 }, () => {
  test('goes to Blocked, and its STATUS and label no longer say a role is at work', async () => {
    const t = await buildRig({ work: { 'architect card': [HANG] } });
    await t.claim();
    await t.untilRunning('architect card');
    assert.match(t.comment('STATUS'), /\*\*Now:\*\* the Architect is at work/);
    const killed = t.build;
    assert.equal(await t.claim(), null);
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /already In Progress when temper came to it/);
    assert.match(t.comment('STATUS'), /\*\*Now:\*\* temper has stopped, and the card waits for you\. \*\*Next:\*\* nothing\./);
    assert.equal(t.comments().filter((text) => text.includes('**STATUS**')).length, 1);
    assert.match(t.comment('NOTES'), /to the Architect/);
    assert.deepEqual(await t.labels(), ['type:story']);
    assert.deepEqual(t.branches(), ['main']);
    await killed.stop(t.ctx, { happened: 'over', options: ['nothing'] });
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
