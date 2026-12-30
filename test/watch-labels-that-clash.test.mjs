import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { FAILS, HANG } from './helpers/build-rig.mjs';
import { rolesThatRan } from './helpers/team-watcher.mjs';
import {
  cardOfType, polls, pollUntil, restart, takeDocsOnlyOff, untilRole, untilStopped,
} from './helpers/typed-cards.mjs';
import { git } from './helpers/watch-setup.mjs';

const INVESTIGATOR = 'investigator card';
const WRITER = 'tech-writer card';
const ENGINEER = 'engineer 1';
const CLASH = /This card has two labels that don't go together\./;
const CANNOT_HELP = "An answer can't bring this card on.";

const branchesOnGithub = (t) =>
  git(['--git-dir', t.repos['o/app'].remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads']).split('\n');

async function bugWithDocsOnly() {
  const t = await cardOfType('bug', { [INVESTIGATOR]: [HANG], [WRITER]: [HANG] }, ['docs-only']);
  await untilStopped(t);
  assert.deepEqual([t.needsYou('s').length, rolesThatRan(t), branchesOnGithub(t)], [1, [], ['main']]);
  assert.match(t.needsYou('s')[0], CLASH);
  return t;
}

describe('a Bug with docs-only is asked about before anything is built', { concurrency: 1 }, () => {
  test('and starts with the Investigator once docs-only is off and the card is in Ready', async () => {
    const t = await bugWithDocsOnly();
    await takeDocsOnlyOff(t);
    await t.move('s', 'Ready');
    await untilRole(t, INVESTIGATOR);
    assert.deepEqual([rolesThatRan(t), t.needsYou('s').length], [[INVESTIGATOR], 1]);
  });

  test('and starts with the Tech writer once it is a Chore, also when temper restarted', async () => {
    const t = await bugWithDocsOnly();
    restart(t);
    await t.kan.board.unlabel(t.tasks.s.id, 'type:bug');
    await t.kan.board.label(t.tasks.s.id, 'type:chore');
    await t.move('s', 'Ready');
    await untilRole(t, WRITER);
    assert.deepEqual([rolesThatRan(t), t.needsYou('s').length], [[WRITER], 1]);
  });

  test('and an answer alone does not start it, which it is told once', async () => {
    const t = await bugWithDocsOnly();
    await t.say('s', 'Answer: A');
    await polls(t, 3);
    assert.equal(t.comments('s').filter((text) => text.includes(CANNOT_HELP)).length, 1);
    assert.deepEqual([t.columnNow('s'), rolesThatRan(t)], ['Blocked', []]);
  });
});

test('a Story that gets docs-only while it is Blocked halfway goes on where it stopped', async () => {
  const t = await cardOfType('story', { [ENGINEER]: [[FAILS], [HANG]] });
  await untilStopped(t);
  await t.kan.board.label(t.tasks.s.id, 'docs-only');
  await t.move('s', 'Ready');
  await pollUntil(t, () => rolesThatRan(t).length === 4, 'the Engineer to start again');
  assert.deepEqual(rolesThatRan(t).slice(2), [ENGINEER, ENGINEER]);
  assert.doesNotMatch(t.comments('s').join('\n'), CLASH);
});
