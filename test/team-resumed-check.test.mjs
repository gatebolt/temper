import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { restoreCard } from '../lib/team/restored-card.ts';
import { claimed } from './helpers/build-checks.mjs';
import { bash, closeBuildRigs, commit, FAILS, GATE, HANG, openBuildRigs, report, rolesThatRan } from './helpers/build-rig.mjs';
import { assertReadyToLand, edit, session } from './helpers/fix-sessions.mjs';
import { REFUSES_ENV_FILES } from './helpers/safety-net.mjs';

before(openBuildRigs);
after(closeBuildRigs);

const RED = 'node red.mjs';
const ENV_GATE = 'cat .env';
const temperMd = (...gates) => `- Install: none\n- Gates: ${gates.join('; ')}\n`;
const readme = (first, last) => `${[first, ...Array(30).fill('between'), last].join('\n')}\n`;

const cleanCheck = session(bash(GATE), report(0,
  ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', `- ${GATE} — it ran`]));

const goesOn = async (t) => {
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  assert.notEqual(await t.claim(), null);
};

// Kaneo refuses the comment that says that main was merged, once.
function failToRecordTheMerge(t) {
  const { host } = t.ctx;
  const fetchInto = host.fetchInto.bind(host);
  host.fetchInto = (clone, commits) => {
    fetchInto(clone, commits);
    if (commits === undefined) return;
    t.fake.state.failOnce.push('PUT comment');
    host.fetchInto = fetchInto;
  };
}

for (const [when, prepare] of [['', () => {}], [', though Kaneo was down right after the merge', failToRecordTheMerge]]) {
  test(`a Check that goes on is not blamed for what main changed in a file of the card${when}`, async () => {
    const writesDocs = session(bash("sed -i.bak 's/^top$/top by the card/' README.md && rm README.md.bak"), commit('README.md'), report(3));
    const stuck = session(bash(RED),
      report(0, edit('check', /(?<=\nsummary: .*\n)[^]*(?=\ndone\n$)/, `command: ${RED}\nstuck: this gate may not run here`)));
    const t = await claimed({
      files: { '.claude/temper.md': temperMd(GATE), 'README.md': readme('top', 'end'), 'red.mjs': 'process.exitCode = 1;\n' },
      work: { 'tech-writer card': writesDocs, 'check card': [stuck, cleanCheck] },
    });
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    t.pushFiles({ 'README.md': readme('top', 'end by main') });
    prepare(t);
    await goesOn(t);
    await t.pollUntil((said) => said === 'finished', 'the build to finish', { retryOutages: true });
    assert.equal(t.needsYou().length, 1);
    assert.deepEqual(t.fake.state.failOnce, []);
    assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
    assert.match(t.comment('PROGRESS'), /temper: merged the base branch into a round, [\da-f]{12}\.\.[\da-f]{12}\n/);
  });
}

test('a Check that waited for Claude goes on by itself', async () => {
  const overloaded = [{
    apiError: 'overloaded',
    resultEvent: { total_cost_usd: 0.1, usage: { input_tokens: 5, output_tokens: 7 }, is_error: true },
  }];
  const t = await claimed({ work: { 'check card': [overloaded, cleanCheck] } });
  await t.pollUntil(() => {
    t.clock.ahead += 60_000;
    return rolesThatRan(t).filter((name) => name === 'check card').length === 2;
  }, 'the second session of the Check');
  await assertReadyToLand(t);
  assert.equal(t.needsYou().length, 0);
});

test('a gate that is refused after a restart is read again from main', async () => {
  const t = await claimed({
    files: { '.claude/temper.md': temperMd(GATE) }, safetyNet: REFUSES_ENV_FILES, work: { 'engineer 1': [[FAILS], [HANG]] },
  });
  await t.finish();
  t.pushFiles({ '.claude/temper.md': temperMd(GATE, ENV_GATE) });
  t.ctx.host.fetch();
  t.m.stoppedCards.clear();
  t.ctx.cards = await t.ctx.board.listCards();
  const { stopped } = await restoreCard(t.o, t.ctx, t.ctx.cards.find(({ id }) => id === t.task.id));
  t.m.stoppedCards.set(t.task.id, stopped);
  const askedBefore = t.needsYou().length;
  await goesOn(t);
  await t.finish();
  assert.equal(t.needsYou().length, askedBefore + 1);
  assert.match(t.needsYou().at(-1), /cat \.env\nrefused by CC Safety Net/);
  t.pushFiles({ '.claude/temper.md': temperMd(GATE) });
  await goesOn(t);
  await t.pollUntil(() => rolesThatRan(t).filter((name) => name === 'engineer 1').length === 2, 'the Engineer to go on');
  assert.equal(t.needsYou().length, askedBefore + 1);
});
