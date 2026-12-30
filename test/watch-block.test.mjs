import assert from 'node:assert/strict';
import { afterEach, before, describe, test } from 'node:test';
import { prStore } from '../lib/prs.ts';
import { stopped } from '../lib/team/core/decisions/stops.ts';
import { block } from '../lib/watch/block.ts';
import { cardSpeaker } from '../lib/watch/card-speaker.ts';
import { BRANCH, buildRig, closeBuildRigs, openBuildRigs } from './helpers/build-rig.mjs';

const SECRET = 'key-[hunter2]*long-enough';
const HAPPENED_FITS = 7_000;

before(openBuildRigs);
afterEach(closeBuildRigs);

const cardOn = (t) => t.ctx.board.getCard(t.task.id);

async function blockedWith({ title, happened = 'It failed.' }) {
  const t = await buildRig({ card: title === undefined ? {} : { title } });
  t.m.secrets.push(SECRET);
  await block(t.o, t.ctx, await cardOn(t), stopped(happened, BRANCH));
  assert.equal(await t.column(), 'Blocked');
  return { t, text: t.needsYou()[0] };
}

test('a NEEDS YOU starts with the card and a link to it on the board', async () => {
  const { t, text } = await blockedWith({ title: 'Export to CSV' });
  const address = `${t.fake.url}/dashboard/workspace/ws1/project/${t.ctx.projectId}/task/${t.task.id}`;
  assert.match(text, /^🔀 temper: Moved to Blocked\n\n✋ \*\*NEEDS YOU\*\*\n\n\*\*Card:\*\* /);
  assert.ok(text.includes(`**Card:** [KAN-1: Export to CSV](${address})\n**What happened:** It failed.\n`), text);
  assert.ok(text.includes('\n**Built so far:** Nothing yet.\n'), text);
});

test('a secret in the title does not reach the card, though its markup is escaped', async () => {
  const { text } = await blockedWith({ title: `Export with ${SECRET}` });
  assert.match(text, /\*\*Card:\*\* \[KAN-1: Export with \\\*\\\*\\\*\]\(/);
  assert.doesNotMatch(text, /hunter2/);
});

test('a secret across the place where a long text is cut does not reach the card, not even half of it', async () => {
  const start = 'x'.repeat(HAPPENED_FITS - SECRET.length / 2);
  const { text } = await blockedWith({ happened: `${start}${SECRET}${'y'.repeat(HAPPENED_FITS)}` });
  assert.match(text, /x\*\*\*y+\n… cut to fit\n/);
  assert.doesNotMatch(text, /key-/);
});

describe('what is built, on a card that landing or upkeep stops', () => {
  const DESIGNED = {
    plan: null,
    events: [{
      kind: 'round', startCommit: 'a', endCommit: 'b',
      handoff: { kind: 'done', role: 'architect', task: 'card', round: 1, sessionId: 's1', summary: '', fields: {}, proof: [], findings: [], previous: [] },
    }],
  };

  async function builtSoFarOn({ progress, phase }) {
    const t = await buildRig();
    const card = await cardOn(t);
    if (progress !== undefined) t.m.finishedCards.set(card.id, { progress });
    if (phase !== undefined) prStore(t.o.paths.prs).track({ cardId: card.id, branch: BRANCH, number: 1, phase });
    await cardSpeaker(t.o, t.m, t.ctx).block(card, stopped('It failed.', BRANCH));
    return /^\*\*Built so far:\*\* (.*)$/m.exec(t.needsYou()[0])?.[1];
  }

  test('is everything once its pull request is open', async () => {
    assert.equal(await builtSoFarOn({ progress: DESIGNED, phase: 'ci' }), 'everything: the pull request is open.');
  });

  test("is what the team's steps say while its pull request is a draft", async () => {
    assert.equal(await builtSoFarOn({ progress: DESIGNED, phase: 'building' }), 'the design.');
  });

  test('cannot be told when temper holds neither', async () => {
    assert.equal(await builtSoFarOn({}),
      "temper can't tell from here. Look at the card's branch, and at its PROGRESS comment if it has one.");
  });
});
