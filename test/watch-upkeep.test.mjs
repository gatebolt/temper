import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { stopped } from '../lib/team/core/decisions/stops.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { writePause } from '../lib/vm/pause.ts';
import { heldCard } from './helpers/finished-card.mjs';
import { rolesThatRan } from './helpers/team-watcher.mjs';
import { blockedPr, fake, git, ID, landingCard, MIN, setup, story } from './helpers/watch-setup.mjs';
import { planWith } from './helpers/follow-card.ts';

test('an upkeep that throws is noted and the cycle goes on', async () => {
  const t = await setup({
    cards: [story()],
    upkeep: async () => { throw new Error('gh: HTTP 502'); },
  });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: 'gone', projectId: t.tasks.s.projectId,
    repo: 'o/app', number: 9, url: 'https://github.com/o/app/pull/9', branch: 'feat/x', kind: 'ticket', phase: 'ci' }]));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^watch: note — upkeep of https:\/\/github\.com\/o\/app\/pull\/9 failed: gh: HTTP 502$/m);
});

test('the same upkeep failure five times over 15 minutes Blocks the card once, then goes quiet', async () => {
  let message = 'gh: HTTP 403: Resource not accessible by personal access token';
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }],
    upkeep: async () => { throw new Error(message); } });
  blockedPr(t, 's', 'ci');
  const rec = () => JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0];
  const at = (min) => runCycle({ ...t.opts, now: () => Date.UTC(2026, 0, 1) + min * 60_000 });
  const notes = () => t.events().split('\n').filter((l) => l.includes('upkeep of https://github.com/o/app/pull/1 failed:'));
  for (const min of [0, 1, 2, 3, 4]) await at(min);
  assert.equal(await t.column('s'), 'In Review', 'five tries in under 15 minutes is not enough');
  message = 'gh: HTTP 502';
  await at(5);
  assert.equal(rec().failure.count, 1, 'a different failure starts the count again');
  for (const min of [6, 7, 8, 9]) await at(min);
  assert.equal(await t.column('s'), 'In Review');
  await at(21);
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.needsYou('s')[0],
    /temper could not follow the pull request https:\/\/github\.com\/o\/app\/pull\/1: it failed 6 times in a row:\n```text\ngh: HTTP 502/);
  assert.equal(rec().phase, 'blocked');
  const noted = notes().length;
  await at(22);
  await at(23);
  assert.equal(notes().length, noted, 'no note every minute once Blocked');
  assert.equal(t.needsYou('s').length, 1);
});

test('a card Blocked for failing upkeep and moved out of Blocked is followed on CI again', async () => {
  const seen = [];
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }],
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'waiting'; } });
  blockedPr(t, 's');
  const file = join(t.state, 'prs.json');
  const blockedFor = { message: 'gh: HTTP 403', count: 5, since: 0, blocked: true };
  writeFileSync(file, JSON.stringify([{ ...JSON.parse(readFileSync(file, 'utf8'))[0], failure: blockedFor }]));
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked']);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8'))[0].failure, blockedFor, 'kept while the card is Blocked');
  await t.move('s', 'In Review');
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked', 'ci']);
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))[0].failure, undefined);
  assert.match(t.events(), /KAN-1 watch: following https:\/\/github\.com\/o\/app\/pull\/1 again — the card was moved to In Review/);
});

// One watcher for 20 minutes, with the build that it holds.
async function pollFor20Minutes(t, build = null) {
  let minute = 0;
  const opts = { ...t.opts, now: () => Date.UTC(2026, 0, 1) + minute * MIN };
  memoOf(opts).build = build;
  for (; minute <= 20; minute += 5) await runCycle(opts);
}
const buildOf = (t, over = {}) => ({
  card: { id: t.tasks.s.id, ticket: 'KAN-1' }, claimedOn: { projectId: t.tasks.s.projectId }, letGo: async () => {},
  backUp: async () => {}, tick: async () => 'working', moveSubTickets: async () => {},
  isRunning: () => true, isFinished: () => false, isOver: () => false,
  current: () => null, waitsFor: () => null, ...over,
});

test('failing upkeep of a draft never Blocks its card while a build holds it', async () => {
  const t = await setup({ cards: [story({ column: 'In Progress' })],
    upkeep: async () => { throw new Error('gh: HTTP 502'); } });
  blockedPr(t, 's', 'building');
  await pollFor20Minutes(t, buildOf(t));
  assert.equal(await t.column('s'), 'In Progress');
  assert.deepEqual(t.needsYou('s'), []);
  assert.match(t.events(), /upkeep of \S+ failed: gh: HTTP 502/);
});

test('failing upkeep Blocks the card of a build that has finished, though something it started still runs', async () => {
  const t = await setup({ cards: [story({ column: 'In Progress' })],
    upkeep: async () => { throw new Error('gh: HTTP 502'); } });
  blockedPr(t, 's', 'building');
  await pollFor20Minutes(t, buildOf(t, { tick: async () => 'finished', isFinished: () => true }));
  assert.equal(await t.column('s'), 'Blocked');
});

test('failing upkeep never Blocks a card that waits to land', async () => {
  for (const phase of ['building', 'ci']) {
    const t = await setup({ cards: [landingCard], upkeep: async () => { throw new Error('gh: HTTP 502'); },
      land: async () => ({ ok: false, skip: true, reason: 'HTTP 502' }) });
    blockedPr(t, 's', phase);
    await pollFor20Minutes(t);
    assert.equal(await t.column('s'), 'In Progress', phase);
    assert.ok(t.labelsNow('s').includes('ready-to-land'));
    assert.deepEqual(t.needsYou('s'), []);
    await fake.close();
  }
});

for (const column of ['Done', 'Backlog']) {
  test(`failing upkeep leaves a card that the user put in ${column} there`, async () => {
    const t = await setup({ cards: [story({ column })], upkeep: async () => { throw new Error('gh: HTTP 502'); } });
    blockedPr(t, 's', 'ci');
    await pollFor20Minutes(t);
    assert.equal(await t.column('s'), column);
    assert.deepEqual(t.needsYou('s'), []);
  });
}

test('failing upkeep of a draft leaves its card alone where the build or the user put it', async () => {
  for (const column of ['Blocked', 'Backlog']) {
    const t = await setup({ cards: [story({ column })], upkeep: async () => { throw new Error('gh: HTTP 502'); } });
    blockedPr(t, 's', 'building');
    await pollFor20Minutes(t);
    assert.equal(await t.column('s'), column);
    assert.deepEqual(t.needsYou('s'), []);
    await fake.close();
  }
});

test('a draft still being built stays one when its card leaves Blocked', async () => {
  const seen = [];
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }],
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'skipped'; } });
  blockedPr(t, 's', 'building');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ blocked: true,
    tokens: { input: 0, output: 0 } }));
  await t.move('s', 'In Review');
  await runCycle(t.opts);
  await runCycle(t.opts);
  assert.match(t.events(), /KAN-1 watch: budget reset/);
  assert.deepEqual(seen, ['building', 'building']);
});

for (const column of ['In Progress', 'In Review']) {
  test(`a card Blocked for its pull request and moved to ${column} is followed again, not built`, async () => {
    const seen = [];
    const t = await setup({ cards: [story({ column: 'Blocked' })],
      upkeep: async ({ rec }) => { seen.push(rec.phase); return 'waiting'; } });
    blockedPr(t, 's');
    assert.equal(await runCycle(t.opts), 'idle');
    await t.move('s', column);
    assert.equal(await runCycle(t.opts), 'idle');
    assert.deepEqual(seen, ['blocked', 'ci']);
    assert.equal(await t.column('s'), column);
    assert.equal(t.calls().length, 0);
  });
}

test('a card moved back to In Progress while another card lands is followed at the next poll, not built', async () => {
  const seen = [];
  const t = await setup({ cards: [story({ column: 'Blocked' }), { ...landingCard, key: 'b' }],
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'waiting'; },
    land: async () => { await t.move('s', 'In Progress'); return { ok: false, skip: true, reason: 'not now' }; } });
  blockedPr(t, 's');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'In Progress');
  assert.deepEqual(t.needsYou('s'), []);
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked', 'ci']);
});

test('a card whose draft upkeep could not settle is not claimed, and one that a killed watcher left is Blocked', async () => {
  let isFailing = true;
  const t = await setup({ cards: [story({ column: 'In Progress' })], upkeep: async () => {
    if (isFailing) throw new Error('Kaneo request failed: socket hang up');
    return 'skipped';
  } });
  blockedPr(t, 's', 'building');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'In Progress');
  isFailing = false;
  await runCycle(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.needsYou('s')[0], /In Progress, and temper builds only cards in Ready/);
});

test('upkeep goes no further while something the build started still runs', async () => {
  let isRunning = true;
  const seen = [];
  const t = await setup({ cards: [story({ column: 'In Progress' })],
    upkeep: async ({ stopBuild }) => { await stopBuild('its pull request was closed'); seen.push('stopped'); return 'backlog'; } });
  blockedPr(t, 's', 'building');
  memoOf(t.opts).build = buildOf(t, { tick: async () => 'finished', isFinished: () => true,
    isRunning: () => isRunning, isOver: () => !isRunning });
  await runCycle(t.opts);
  assert.deepEqual(seen, []);
  assert.match(t.events(), /upkeep of \S+ failed: what KAN-1 started is still running/);
  isRunning = false;
  await runCycle(t.opts);
  assert.deepEqual(seen, ['stopped']);
});

test('a card Blocked for its pull request and put back in Backlog is left there', async () => {
  const seen = [];
  const t = await setup({ cards: [story({ column: 'Blocked' })],
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'skipped'; } });
  blockedPr(t, 's');
  await t.move('s', 'Backlog');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(seen, ['blocked']);
});

test('a card gone from Kaneo while its PR is open is no failure, and the other board still builds', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }], other: [story({ key: 'o' })] });
  blockedPr(t, 's', 'ci');
  t.setGh({ prs: [{ number: 1, head: 'feat/kan-1-x', state: 'OPEN' }] });
  fake.state.tasks = fake.state.tasks.filter((x) => x.id !== t.tasks.s.id);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('o'), 'In Progress');
  assert.doesNotMatch(t.events(), /upkeep of \S+ failed/);
});

test('a Blocked pull request is still followed once its card is gone from Kaneo', async () => {
  const seen = [];
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }],
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'cardless'; } });
  blockedPr(t, 's');
  fake.state.tasks = [];
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked']);
  assert.doesNotMatch(t.events(), /upkeep of \S+ failed/);
});

describe('a finished card that temper holds', () => {
  const PR_BRANCH = 'feat/kan-1-x';
  const roundBy = (role, task) => ({ kind: 'round', startCommit: 'a', endCommit: 'b', handoff: { kind: 'done', role, task,
    round: 1, sessionId: 's1', summary: 'Did the job.', fields: {}, proof: [], findings: [], previous: [] } });
  const BUILT = [
    roundBy('architect', 'card'), roundBy('tech-lead', 'card'), roundBy('engineer', 1), roundBy('reviewer', 1),
    roundBy('tech-writer', 'card'), { kind: 'base-merged' }, roundBy('qa', 'card'), { kind: 'scratch-cleared' }, roundBy('check', 'card'),
  ];
  const PLAN = planWith([{ n: 1, name: 'Export', model: 'Sonnet', reason: 'ordinary', files: ['lib/a.ts'], tests: [], proof: null, criteria: [] }]);
  const FIXING = {
    'land-failed': 'the gates failed, and temper will fix it',
    'ci-failed': 'CI failed on the pull request, and temper will fix it',
    conflict: 'the pull request conflicts with the base branch, and temper will fix it',
  };

  function commitTo(t, branch, file, text) {
    const { seed } = t.repos['o/app'];
    git(['-C', seed, 'checkout', '-q', '-B', branch, 'origin/main']);
    writeFileSync(join(seed, file), text);
    git(['-C', seed, 'add', file]);
    git([...ID, '-C', seed, 'commit', '-q', '-m', `change ${file}`]);
    git(['-C', seed, 'push', '-q', 'origin', `${branch}:refs/heads/${branch}`]);
  }

  // The watcher is paused, so it claims nothing. `setKaneo(refuses)` makes Kaneo answer 503 to the requests it picks,
  // and can do something before Kaneo gets a request.
  async function finished({ card = { column: 'In Review' }, phase = 'review', checks = ['pass'], isHeld = true, events = BUILT, ...rest } = {}) {
    const t = await setup({ cards: [story(card)], ...rest });
    commitTo(t, PR_BRANCH, 'thing.txt', 'ours\n');
    const pr = { number: 1, head: PR_BRANCH, base: 'main', url: 'https://github.com/o/app/pull/1', state: 'OPEN', checks };
    const setPr = (changes) => t.setGh({ prs: [Object.assign(pr, changes)] });
    setPr({});
    blockedPr(t, 's', phase);
    mkdirSync(join(t.state, 'cards'), { recursive: true });
    writeFileSync(join(t.state, 'cards', 'KAN-1.story.json'), JSON.stringify(newStory(0)));
    writePause(t.home, 'update');
    let refuses = () => false;
    const fetch = async (url, init) => (await refuses(init?.method ?? 'GET', String(url), init?.body)
      ? new Response('{"message":"down"}', { status: 503 }) : globalThis.fetch(url, init));
    const opts = { ...t.opts, fetch };
    const { finishedCards } = memoOf(opts);
    const { id } = t.tasks.s;
    if (isHeld) finishedCards.set(id, { onTeam: {}, names: { branch: PR_BRANCH }, worktree: {}, progress: { plan: PLAN, events }, isToFix: false,
      tipAtHandOver: { commit: 'c'.repeat(40) }, wasOnGithub: true, isInstalled: true, installCommand: null });
    return {
      ...t, setPr, opts,
      setKaneo: (picks) => { refuses = picks; },
      poll: () => runCycle(opts),
      held: () => finishedCards.get(id),
      newEvents: () => finishedCards.get(id).progress.events.slice(BUILT.length),
      phase: () => JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0].phase,
      said: () => /\*\*Now:\*\* (.*)\. \*\*Next:\*\* (.*)/.exec(t.comment('s', 'STATUS'))?.slice(1),
    };
  }

  async function assertSentToFix(t, reason) {
    assert.equal(await t.column('s'), 'In Progress');
    assert.equal(t.phase(), 'building');
    assert.deepEqual(t.newEvents().map(({ kind, failure }) => [kind, failure?.reason]), [['landing-failed', reason]]);
    assert.equal(t.held().isToFix, true);
    assert.equal(t.said()[0], FIXING[reason]);
    assert.match(t.said()[1], /^the Engineer/);
    assert.deepEqual(t.needsYou('s'), []);
    assert.ok(!t.labelsNow('s').includes('ready-to-land'));
  }

  const broke = (failure) => ({ kind: 'landing-failed', failure });
  const isMove = (method, url) => method === 'PUT' && url.includes('/task/status/');

  test('goes back to In Progress on red CI, and is then left alone', async () => {
    const t = await finished({ checks: ['fail'] });
    await t.poll();
    await assertSentToFix(t, 'ci-failed');
    assert.ok(!t.comments('s').some((text) => text.includes('CI failed:')));
    const said = t.comments('s').length;
    commitTo(t, 'main', 'thing.txt', 'theirs\n');
    await t.poll();
    await assertSentToFix(t, 'ci-failed');
    assert.equal(t.comments('s').length, said);
  });

  // `fullMemory` and `investigations` came later than the first pull requests of the team.
  function withoutNewerParts(t) {
    const { fullMemory, investigations, ...older } = newStory(0);
    writeFileSync(join(t.state, 'cards', 'KAN-1.story.json'), JSON.stringify(older));
  }
  const notUpToDate = /its comments are not up to date/;

  test('from before its story had all of its parts says that its pull request is merged', async () => {
    const t = await finished();
    withoutNewerParts(t);
    t.setPr({ state: 'MERGED' });
    await t.poll();
    assert.equal(t.said()[0], 'the pull request is merged');
    assert.doesNotMatch(t.events(), notUpToDate);
  });

  test('from before its story had all of its parts goes back to the team on red CI', async () => {
    const t = await finished({ checks: ['fail'] });
    withoutNewerParts(t);
    await t.poll();
    await assertSentToFix(t, 'ci-failed');
    assert.doesNotMatch(t.events(), notUpToDate);
  });

  test('from before its story had all of its parts gets its fix', async () => {
    const { t, pollUntil } = await heldCard();
    withoutNewerParts(t);
    t.setGh({ prs: t.ghState().prs.map((pr) => ({ ...pr, checks: ['fail'] })) });
    await pollUntil(() => rolesThatRan(t).includes('engineer card') || t.needsYou('s').length > 0, 'the fix to start');
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('goes back to In Progress on a conflict with main', async () => {
    const t = await finished();
    commitTo(t, 'main', 'thing.txt', 'theirs\n');
    await t.poll();
    await assertSentToFix(t, 'conflict');
    assert.deepEqual(t.newEvents()[0].failure.files, ['thing.txt']);
  });

  test('has the right STATUS before it moves', async () => {
    const t = await finished({ checks: ['fail'] });
    t.setKaneo(isMove);
    await t.poll();
    assert.equal(await t.column('s'), 'In Review');
    assert.equal(t.said()[0], FIXING['ci-failed']);
  });

  test('is sent on after Kaneo failed halfway, with one event, though CI is green by then', async () => {
    const t = await finished({ checks: ['fail'] });
    t.setKaneo(isMove);
    await t.poll();
    await t.poll();
    assert.equal(t.phase(), 'review');
    t.setPr({ checks: ['pass'] });
    t.setKaneo(() => false);
    await t.poll();
    await assertSentToFix(t, 'ci-failed');
  });

  test('is sent on from landing after Kaneo failed halfway, and its gates do not run again', async () => {
    let lands = 0;
    const land = async ({ card, sendToTeam }) => {
      lands += 1;
      await sendToTeam(card, broke({ reason: 'land-failed', detail: 'gate failed: pnpm test' }));
      return { ok: false, reason: 'gate failed: pnpm test' };
    };
    const t = await finished({ card: landingCard, phase: 'building', land });
    t.setKaneo((method, url) => method === 'DELETE' && url.includes('/label/'));
    await t.poll();
    assert.ok(t.labelsNow('s').includes('ready-to-land'));
    t.setKaneo(() => false);
    await t.poll();
    await assertSentToFix(t, 'land-failed');
    assert.equal(lands, 1);
  });

  const GATE_FAILED = { reason: 'land-failed', detail: 'gate failed: pnpm test' };

  async function landWhileTheUserMovesItTo(column) {
    const land = async ({ card, sendToTeam, block }) => {
      await t.move('s', column);
      if (!(await sendToTeam(card, broke(GATE_FAILED))).isSent) await block(card, stopped(GATE_FAILED.detail, PR_BRANCH));
      return { ok: false, reason: GATE_FAILED.detail };
    };
    const t = await finished({ card: landingCard, phase: 'building', land });
    await t.poll();
    return t;
  }

  test('that the user moved to In Review while its gates ran is sent back all the same', async () => {
    await assertSentToFix(await landWhileTheUserMovesItTo('In Review'), 'land-failed');
  });

  for (const column of ['Done', 'Backlog']) {
    test(`that the user moved to ${column} just before it was to be Blocked stays there, and waits for no fix`, async () => {
      const t = await landWhileTheUserMovesItTo(column);
      assert.equal(await t.column('s'), column);
      assert.deepEqual(t.needsYou('s'), []);
      assert.equal(t.said()[0], `temper has stopped, as the card was moved to ${column}`);
      assert.deepEqual(t.newEvents(), []);
      assert.equal(t.held().isToFix, false);
    });
  }

  const statusEdits = () => fake.requests.filter(({ method, path, body }) =>
    method === 'PUT' && path.includes('/comment/') && body.content.includes('**STATUS**')).length;
  const promisesFix = (url, body) => url.includes('/comment/') && String(body).includes('will fix it');

  function userMovesWhenAFixIsPromised(t, column) {
    t.setKaneo(async (_method, url, body) => {
      if (!promisesFix(url, body)) return false;
      t.setKaneo(() => false);
      await t.move('s', column);
      return false;
    });
  }

  async function landsWithARedGate() {
    const land = async ({ card, sendToTeam }) => {
      await t.move('s', 'In Review');
      assert.deepEqual(await sendToTeam(card, broke(GATE_FAILED)), { isSent: true, whyNot: null });
      return { ok: false, reason: GATE_FAILED.detail };
    };
    const t = await finished({ card: landingCard, phase: 'building', land });
    return t;
  }

  for (const column of ['Backlog', 'Done']) {
    for (const [what, start] of [['red CI', () => finished({ checks: ['fail'] })], ['a red gate at landing', landsWithARedGate]]) {
      test(`that the user moves to ${column} while STATUS says that a fix comes for ${what} stays there, and Ready brings the fix`, async () => {
        const t = await start();
        userMovesWhenAFixIsPromised(t, column);
        await t.poll();
        assert.equal(await t.column('s'), column);
        assert.ok(!t.comments('s').some((text) => /Moved to In Progress|CI failed:/.test(text)), t.comments('s').join('\n'));
        assert.deepEqual(t.needsYou('s'), []);
        assert.ok(!t.labelsNow('s').includes('ready-to-land'));
        assert.deepEqual([t.phase(), t.held().isToFix], ['building', true]);
        for (let i = 0; i < 3; i += 1) await t.poll();
        assert.equal(t.said()[0], `temper has stopped, as the card was moved to ${column}`);
        assert.equal(statusEdits(), 1);
        await t.move('s', 'Ready');
        await t.poll();
        assert.equal(await t.column('s'), 'In Progress');
        assert.equal(t.held().isToFix, true);
      });
    }
  }

  test('is sent on when Kaneo cannot say where it is just before the move', async () => {
    const t = await finished({ checks: ['fail'] });
    // The last comment that is written with STATUS.
    const writesReports = (url, body) => url.includes('/comment/') && String(body).includes('**REPORTS**');
    let isToldAll = false;
    let refused = 0;
    t.setKaneo((method, url, body) => {
      isToldAll ||= writesReports(url, body);
      const isRefused = isToldAll && refused === 0 && method === 'GET' && url.endsWith(`/task/${t.tasks.s.id}`);
      if (isRefused) refused += 1;
      return isRefused;
    });
    await t.poll();
    assert.equal(refused, 1);
    assert.equal(await t.column('s'), 'In Review');
    assert.deepEqual([t.phase(), t.newEvents().length], ['review', 1]);
    await t.poll();
    await assertSentToFix(t, 'ci-failed');
  });

  for (const isHeld of [true, false]) {
    for (const column of ['Ready', 'In Progress', 'In Review']) {
      test(`on hold in Backlog says so once, and goes on from ${column}${isHeld ? '' : ', also after a restart'}`, async () => {
        const t = await finished({ card: { column: 'In Progress' }, phase: 'ci', isHeld });
        await t.poll();
        assert.equal(await t.column('s'), 'In Review');
        assert.equal(t.said()[0], 'the pull request is ready to merge');
        await t.move('s', 'Backlog');
        const before = statusEdits();
        for (let i = 0; i < 3; i += 1) await t.poll();
        assert.equal(await t.column('s'), 'Backlog');
        assert.equal(t.said()[0], 'temper has stopped, as the card was moved to Backlog');
        assert.equal(statusEdits() - before, 1);
        assert.equal(t.events().split('\n').filter((line) => line.includes('on hold')).length, 1);
        await t.move('s', column);
        for (let i = 0; i < 3; i += 1) await t.poll();
        assert.equal(await t.column('s'), 'In Review');
        assert.equal(t.said()[0], 'the pull request is ready to merge');
        assert.deepEqual([t.needsYou('s'), t.calls()], [[], []]);
      });
    }
  }

  test('with red CI on hold gets its fix only once it is back', async () => {
    const t = await finished({ card: { column: 'Backlog' }, checks: ['fail'] });
    for (let i = 0; i < 2; i += 1) await t.poll();
    assert.deepEqual([await t.column('s'), t.phase(), t.newEvents()], ['Backlog', 'blocked', []]);
    assert.ok(!t.comments('s').some((text) => text.includes('CI failed:')));
    await t.move('s', 'Ready');
    await t.poll();
    await assertSentToFix(t, 'ci-failed');
  });

  test('half sent to its fix and then put on hold is still sent on from Ready', async () => {
    const t = await finished({ checks: ['fail'] });
    t.setKaneo(isMove);
    await t.poll();
    t.setKaneo(() => false);
    await t.move('s', 'Backlog');
    await t.poll();
    assert.deepEqual([await t.column('s'), t.phase(), t.held().isToFix], ['Backlog', 'blocked', true]);
    await t.move('s', 'Ready');
    await t.poll();
    await assertSentToFix(t, 'ci-failed');
  });

  test('has no event yet when Kaneo cannot say where the card is', async () => {
    const land = async ({ card, sendToTeam }) => {
      t.setKaneo(() => true);
      await sendToTeam(card, broke(GATE_FAILED));
    };
    const t = await finished({ card: landingCard, phase: 'building', land });
    await t.poll().catch(() => {});
    assert.deepEqual(t.newEvents(), []);
    assert.equal(t.held().isToFix, false);
  });

  test('that lands after all, half sent and moved to Testing, waits for no fix any more', async () => {
    let lands = 0;
    const land = async ({ card, sendToTeam }) => {
      lands += 1;
      if (lands > 1) return { ok: true };
      await sendToTeam(card, broke(GATE_FAILED));
      return { ok: false, reason: GATE_FAILED.detail };
    };
    const t = await finished({ card: landingCard, phase: 'building', land });
    t.setKaneo((method, url) => method === 'DELETE' && url.includes('/label/'));
    await t.poll();
    assert.equal(t.held().isToFix, true);
    t.setKaneo(() => false);
    await t.move('s', 'Testing');
    await t.poll();
    assert.equal(lands, 2);
    assert.equal(t.held().isToFix, false);
  });

  test('says that the user is asked, and promises no fix, when the last fix came after a decision', async () => {
    const failed = { kind: 'landing-failed', failure: GATE_FAILED };
    const fix = roundBy('engineer', 'card');
    const decision = roundBy('tech-lead', 'card');
    decision.handoff.fields = { answer: 'Do it another way.' };
    const t = await finished({ checks: ['fail'], events: [...BUILT, failed, fix, failed, decision, fix] });
    await t.poll();
    assert.deepEqual(t.said(), ['CI failed on the pull request', 'temper asks you how to go on.']);
  });

  for (const [what, breakIt, said] of [
    ['red CI', (t) => t.setPr({ checks: ['fail'] }), /CI failed on the pull request/],
    ['a conflict', (t) => commitTo(t, 'main', 'thing.txt', 'theirs\n'), /conflicts in these files/],
  ]) {
    test(`is not there and has no PROGRESS to read it back from, so ${what} Blocks the card`, async () => {
      const t = await finished({ isHeld: false });
      breakIt(t);
      await t.poll();
      assert.equal(await t.column('s'), 'Blocked');
      assert.equal(t.phase(), 'blocked');
      assert.match(t.needsYou('s')[0], said);
      assert.equal(t.comments('s').filter((text) => text.includes('CI failed:\n')).length, what === 'red CI' ? 1 : 0);
    });
  }

  test('is not pulled back when the user has moved it elsewhere: it is Blocked as before', async () => {
    const t = await finished({ card: { column: 'Testing' }, checks: ['fail'] });
    await t.poll();
    assert.equal(await t.column('s'), 'Blocked');
    assert.deepEqual(t.newEvents(), []);
    assert.equal(t.held().isToFix, false);
  });

  test('that is ready to merge says so once in its events, however often it gets there', async () => {
    const t = await finished({ card: { column: 'In Progress' }, phase: 'ci' });
    t.setKaneo(isMove);
    await t.poll();
    assert.deepEqual(t.newEvents(), []);
    t.setKaneo(() => false);
    await t.poll();
    assert.equal(await t.column('s'), 'In Review');
    commitTo(t, 'main', 'other.txt', 'main\n');
    await t.poll();
    assert.equal(t.phase(), 'ci');
    await t.poll();
    assert.equal(t.phase(), 'review');
    assert.deepEqual(t.newEvents(), [{ kind: 'ready-to-merge' }]);
  });

  for (const [state, column] of [['MERGED', 'Done'], ['CLOSED', 'Backlog']]) {
    test(`is forgotten once its pull request is ${state}, also when it waits for a fix`, async () => {
      const t = await finished({ checks: ['fail'] });
      await t.poll();
      assert.equal(t.held().isToFix, true);
      t.setPr({ state });
      await t.poll();
      assert.equal(await t.column('s'), column);
      assert.equal(t.held(), undefined);
    });
  }

  test('is forgotten once its pull request is merged, though the card was deleted', async () => {
    const t = await finished();
    fake.state.tasks = [];
    await t.poll();
    assert.notEqual(t.held(), undefined);
    t.setPr({ state: 'MERGED' });
    await t.poll();
    assert.equal(t.held(), undefined);
  });

  async function pollForHalfAnHour(t) {
    const began = Date.now();
    for (let minute = 5; minute <= 30; minute += 5) {
      t.opts.now = () => began + minute * MIN;
      await t.poll();
    }
  }

  test('is not Blocked while it waits for its fix and GitHub is out of reach', async () => {
    const t = await finished({ checks: ['fail'] });
    await t.poll();
    t.setGh({ fail: { 'pr view': 'HTTP 502' } });
    await pollForHalfAnHour(t);
    await assertSentToFix(t, 'ci-failed');
  });

  test('is Blocked when it cannot be sent, waits for no fix then, and the same failure stays one event', async () => {
    const t = await finished({ checks: ['fail'] });
    const { slug } = fake.state.columns.find(({ name }) => name === 'In Progress');
    t.setKaneo((method, url, body) => isMove(method, url) && String(body).includes(slug));
    await pollForHalfAnHour(t);
    assert.equal(await t.column('s'), 'Blocked');
    assert.equal(t.held().isToFix, false);
    t.setKaneo(() => false);
    await t.move('s', 'In Progress');
    await t.poll();
    assert.equal(t.held().isToFix, true);
    assert.equal(t.newEvents().length, 1);
  });
});
