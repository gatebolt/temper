import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { mirrorDir } from '../lib/paths.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import {
  bash, BRANCH, CODE, commit, FAILS, GATE, GOOD_WORK, HANG, report, teamScript, TEST, writeFile,
} from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { asksUser, codeOf, decides, fix, RUN_TEST, session, testOf } from './helpers/fix-sessions.mjs';
import { filesAt, kill, rolesThatRan, TEAM } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, MIN, sessionIdOf, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const TRIES = { tries: 400 };
const DRAFT = 'lib/export/draft.ts';
const DESIGN = '.scratch/kan-1-export-csv/design.md';
const HANGS_ONCE = Object.fromEntries(TEAM.map((worker) => [worker, [[HANG], session(...GOOD_WORK[worker])]]));
const ARCHITECT_HANGS = { 'architect card': [[HANG], [HANG]] };
const KILLED = 'temper was killed';
const ARCHITECT_FOUND = 'The Architect (the whole card, round 1): its report and its commits are in the branch';

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, TRIES);
const rolesOf = (t) => rolesThatRan(t).filter((_, i) => sessionTickets(t)[i] === 'KAN-1');
const untilRole = (t, worker, times = 1) =>
  pollUntil(t, () => rolesOf(t).filter((ran) => ran === worker).length === times, `${worker} to start`);
const untilStopped = (t, needsYou = 1) =>
  pollUntil(t, () => t.columnNow('s') === 'Blocked' && t.needsYou('s').length === needsYou, `NEEDS YOU number ${needsYou}`);
const isHeld = (t) => memoOf(t.opts).stoppedCards.has(t.tasks.s.id);
const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv');
const progressOf = (t) => t.comment('s', 'PROGRESS');
const cutOffEntries = (t) => count(t.comment('s', 'REPORTS'), '\nwas cut off, as temper stopped');
const setScript = (t, work) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify({
  ...teamScript('KAN-1', { work }), ...teamScript('KAN-2', { work: { 'architect card': [HANG] } }),
}));

async function building(work, { cards = [], files } = {}) {
  const t = await setup({ cards: [story(), ...cards], gates: GATE, files });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  setScript(t, work);
  return t;
}

async function architectCutOff(options) {
  const t = await building(ARCHITECT_HANGS, options);
  await untilRole(t, 'architect card');
  await kill(t);
  return t;
}

// What is written on the card, and not the keys that temper makes for itself.
const isWriteOnCard = (url, init) =>
  (init?.method ?? 'GET') !== 'GET' && /\/api\/(comment|task|label)|\/s3\//.test(String(url));

// The same write made again has the same name.
function nameOfWrite(url, { method, body }) {
  const path = new URL(url).pathname;
  if (path.startsWith('/s3/')) return `storage ${/[^/-]*$/.exec(path)[0]}`;
  const { content = '', filename = '' } = JSON.parse(body ?? '{}');
  return `${method} ${path} ${content.split('\n')[0]} ${filename}`;
}

// `instead` answers each different write the first time it is made. Gives the names of those writes.
function atEachWrite(t, instead) {
  const seen = new Set();
  t.fetch = async (url, init) => {
    if (!isWriteOnCard(url, init) || seen.has(nameOfWrite(url, init))) return globalThis.fetch(url, init);
    seen.add(nameOfWrite(url, init));
    return instead(url, init);
  };
  return seen;
}

function assertToldOnce(t, needsYou = 1) {
  assert.equal(t.columnNow('s'), 'Blocked');
  assert.equal(t.needsYou('s').length, needsYou);
  assert.equal(cutOffEntries(t), 1, t.comment('s', 'REPORTS'));
  assert.equal(count(progressOf(t), '- temper: stopped'), 1, progressOf(t));
  assert.match(progressOf(t), /now: stopped at/);
}

describe('a card that was being built when temper was killed', { concurrency: 1 }, () => {
  test('killed at every role of a card, it goes on from Ready each time', async () => {
    const t = await building(HANGS_ONCE);
    let kills = 0;
    const cutOff = async (what) => {
      await kill(t);
      assert.equal(t.columnNow('s'), 'In Progress');
      kills += 1;
      await untilStopped(t, kills);
      assert.match(t.needsYou('s').at(-1), what);
      await polls(t, 2);
      assert.equal(t.columnNow('s'), 'Blocked');
      await t.move('s', 'Ready');
    };
    for (const worker of TEAM) {
      await untilRole(t, worker);
      await cutOff(/temper stopped while .* was at work\./);
      if (worker !== 'reviewer 1') continue;
      await pollUntil(t, () => rolesOf(t).filter((ran) => ran === worker).length === 2
        && t.status().current?.phase === 'between two steps', 'the time between two steps');
      await cutOff(/temper stopped between two steps\.\nDone and safe: .*the Reviewer \(task 1, round 1\)\.\nNot finished: the Tech writer/);
    }
    await pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in review');
    assert.deepEqual(rolesOf(t), TEAM.flatMap((worker) => [worker, worker]));
    assert.equal(t.needsYou('s').length, TEAM.length + 1);
    assert.equal(cutOffEntries(t), TEAM.length);
  });

  test('the same on a new computer', async () => {
    const t = await building(HANGS_ONCE);
    await untilRole(t, 'architect card');
    await kill(t);
    await untilStopped(t);
    await t.move('s', 'Ready');
    await untilRole(t, 'tech-lead card');
    await poll(t);
    await kill(t);
    for (const name of readdirSync(t.state)) if (name !== 'safety-net') rmSync(join(t.state, name), { recursive: true });
    for (const folder of [t.clone(), mirrorDir(t.home, 'o/app'), join(t.home, '.claude')]) rmSync(folder, { recursive: true });
    writeFileSync(t.clockFile, String(2 * MIN));
    await untilStopped(t, 2);
    assert.match(t.needsYou('s')[1], /while the Tech lead was at work\.\nDone and safe: the Architect/);
    await t.move('s', 'Ready');
    await untilRole(t, 'engineer 1');
    assert.deepEqual(rolesOf(t).slice(1), ['architect card', 'tech-lead card', 'tech-lead card', 'engineer 1']);
    assert.equal(count(t.comment('s', 'STATUS'), ARCHITECT_FOUND), 1, t.comment('s', 'STATUS'));
    for (const title of ['STATUS', 'PROGRESS']) {
      const [older, newest] = t.comments('s').filter((text) => text.includes(`**${title}**`));
      assert.match(older, /^This part is from another computer\. The newest is below\.$/m);
      assert.doesNotMatch(older, /at work since|is at work\./);
      assert.match(newest, /at work since|is at work\./);
    }
  });

  // Its write reached Kaneo each time, and temper never knew.
  test('killed after each write of the cut-off', async () => {
    const t = await architectCutOff();
    const isKilled = (err) => String(err.message).includes(KILLED);
    let isDead = false;
    const writes = atEachWrite(t, async (url, init) => {
      await globalThis.fetch(url, init);
      isDead = true;
      throw new Error(KILLED);
    });
    const { fetch } = t;
    t.fetch = async (...request) => {
      if (isDead) throw new Error(KILLED);
      return fetch(...request);
    };
    let kills = 0;
    let quietPolls = 0;
    await waitFor(async () => {
      await poll(t).catch((err) => { if (!isKilled(err)) throw err; });
      quietPolls += 1;
      if (isDead) {
        await kill(t);
        kills += 1;
        quietPolls = 0;
        isDead = false;
      }
      return t.needsYou('s').length > 0 && quietPolls > 3;
    }, 'the cut-off to be over', TRIES);
    assertToldOnce(t);
    assert.equal(t.calls().length, 1);
    assert.ok(kills > 8 && kills === writes.size, [...writes].join('\n'));
  });

  test('Kaneo fails at each write of the cut-off', async () => {
    const t = await architectCutOff();
    const writes = atEachWrite(t, async () => new Response('{"message":"down"}', { status: 503 }));
    await untilStopped(t);
    await polls(t, 3);
    assertToldOnce(t);
    assert.ok(writes.size > 8, [...writes].join('\n'));
  });

  test('GitHub refuses the last push of the cut-off', async () => {
    const t = await building({ 'architect card': [[writeFile(DESIGN, 'half a design'), HANG]] }, { cards: [story({ key: 'b' })] });
    await untilRole(t, 'architect card');
    await waitFor(() => existsSync(join(worktreeOf(t), DESIGN)), 'the draft');
    await kill(t);
    writeFileSync(join(t.repos['o/app'].remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    await untilStopped(t);
    await pollUntil(t, () => sessionTickets(t).includes('KAN-2'), 'the other card to start');
    assertToldOnce(t);
    assert.match(t.needsYou('s')[0], /\*\*Also:\*\* The newest commits are only in temper's clone/);
  });

  test('while storage does not take its log, another card starts, and the cut-off waits', async () => {
    const t = await architectCutOff({ cards: [story({ key: 'b' })] });
    t.fetch = async (url, init) => (/\/s3\/.*(jsonl|log\.md)/.test(String(url)) ? new Response('', { status: 503 }) : globalThis.fetch(url, init));
    await pollUntil(t, () => sessionTickets(t).includes('KAN-2'), 'the other card to start');
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, isHeld(t)], ['In Progress', 0, false]);
  });

  // The user dragged the card from Blocked, so the NEEDS YOU before it still stands.
  async function draggedAndGoingOn() {
    const t = await building({ 'architect card': [[FAILS], [HANG], [HANG]] });
    await untilStopped(t);
    await t.move('s', 'In Progress');
    await untilRole(t, 'architect card', 2);
    return t;
  }

  const isStoppedOnCard = (t) => /now: stopped at/.test(progressOf(t));

  test('killed again while a dragged card goes on', async () => {
    const t = await draggedAndGoingOn();
    await kill(t);
    await untilStopped(t, 2);
    await polls(t, 3);
    assert.deepEqual([t.columnNow('s'), t.calls().length], ['Blocked', 2]);
  });

  test('killed between the PROGRESS that says stopped and the move to Blocked', async () => {
    const t = await draggedAndGoingOn();
    await kill(t);
    t.fetch = async (url, init) => {
      if (isStoppedOnCard(t)) throw new Error(KILLED);
      return globalThis.fetch(url, init);
    };
    await waitFor(() => poll(t).then(() => false, () => isStoppedOnCard(t)), 'PROGRESS to say stopped', TRIES);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['In Progress', 1]);
    await kill(t);
    t.fetch = globalThis.fetch;
    await untilStopped(t, 2);
    await polls(t, 3);
    assert.deepEqual([t.columnNow('s'), t.calls().length], ['Blocked', 2]);
  });

  // The Tech lead's report on the branch then splits the card and names no plan, so no next step can be worked out.
  function loseThePlan(t) {
    const folder = '.scratch/kan-1-export-csv/handoffs';
    const file = readdirSync(join(worktreeOf(t), folder)).find((name) => name.includes('tech-lead'));
    const path = join(worktreeOf(t), folder, file);
    const split = 'points: 8\nsplit:\n- 5 points — Export to CSV — C1\n- 3 points — Import from CSV — C2\ndone';
    writeFileSync(path, readFileSync(path, 'utf8').replace(/^(points|plan|tasks): .*\n/gm, '').replace(/^done$/m, split));
    const withoutPlan = commitFiles(worktreeOf(t), {}).slice(0, 12);
    const progress = fake.state.comments.find(({ content }) => content.includes('**PROGRESS**') && content.includes('card: KAN-1\n'));
    progress.content = progress.content.replace(/(- tech-lead, .*\.\.)[\da-f]{12}/, `$1${withoutPlan}`);
    assert.ok(progress.content.includes(withoutPlan));
    rmSync(join(t.state, 'cards', 'KAN-1.story.json')); // or temper writes its own PROGRESS over this one
  }

  test('a card whose next step can not be worked out is Blocked all the same, and another card starts', async () => {
    const t = await building({ 'engineer 1': [[FAILS]] }, { cards: [story({ key: 'b' })] });
    await killedOnce(t, () => isStoppedOnCard(t), 'PROGRESS to say stopped');
    loseThePlan(t);
    await untilStopped(t);
    await pollUntil(t, () => sessionTickets(t).includes('KAN-2'), 'the other card to start');
    assert.match(t.needsYou('s')[0], /temper stopped between two steps\.[^]*temper cannot work out what comes next/);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['Blocked', 1]);
  });

  test('a normal stop that was killed before the move to Blocked is no drag either', async () => {
    const t = await building({ 'architect card': [[FAILS], [FAILS], [HANG]] });
    await untilStopped(t);
    await t.move('s', 'In Progress');
    t.fetch = async (url, init) => {
      if (t.calls().length === 2 && init?.method === 'PUT' && String(url).includes('/task/status/')) throw new Error(KILLED);
      return globalThis.fetch(url, init);
    };
    await waitFor(() => poll(t).then(() => false, () => true), 'the move to Blocked', TRIES);
    assert.deepEqual([t.columnNow('s'), isStoppedOnCard(t)], ['In Progress', true]);
    await kill(t);
    t.fetch = globalThis.fetch;
    await untilStopped(t, 2);
    await polls(t, 3);
    assert.deepEqual([t.columnNow('s'), t.calls().length], ['Blocked', 2]);
  });

  test('a dragged card that could not be restored at the first try still goes on', async () => {
    const t = await building({ 'architect card': [[FAILS], [HANG]] });
    await untilStopped(t);
    await kill(t);
    rmSync(join(t.state, 'prs.json'), { force: true });
    t.setGh({ fail: { 'pr list': 'HTTP 502' } });
    await t.move('s', 'In Progress');
    await assert.rejects(poll(t), { name: 'HostError' });
    await assert.rejects(poll(t), { name: 'HostError' });
    t.setGh({ fail: {} });
    await untilRole(t, 'architect card', 2);
    assert.equal(t.needsYou('s').length, 1);
  });

  async function killedOnce(t, isReached, what) {
    t.fetch = async (url, init) => {
      if (isReached()) throw new Error(KILLED);
      return globalThis.fetch(url, init);
    };
    await waitFor(() => poll(t).then(() => false, isReached), what, TRIES);
    assert.deepEqual(t.needsYou('s'), []);
    await kill(t);
    t.fetch = globalThis.fetch;
  }

  const movedWithoutComment = (t) => killedOnce(t, () => t.columnNow('s') === 'Blocked', 'the move to Blocked');

  const asksWhichColumns = () => ({ 'architect card': [session(asksUser('architect')), [HANG]] });

  function fixFailsAgain() {
    const comma = 'a field with a comma is not quoted';
    const stillOpen = session(report(1, ['verdict: clean', 'verdict: blocking'], ['- R1 fixed', `- R1 still — ${comma}`],
      ['findings:', `findings:\n- blocking: R1 ${CODE}:1 ${comma}`]));
    const build = session(writeFile(TEST, testOf(1)), bash(RUN_TEST), writeFile(CODE, codeOf(1)), bash(RUN_TEST),
      commit(CODE, TEST), report());
    return {
      'tech-lead card': [session(...GOOD_WORK['tech-lead card']), decides('Quote every field.')],
      'engineer 1': [build, fix(2), fix(3)], 'reviewer 1': [session(report()), stillOpen, stillOpen],
    };
  }

  const WHAT_IS_ASKED = [
    ['an open question', asksWhichColumns, /The Architect asks you:\n```text\nWhich columns\?/],
    ['a fix that failed again', fixFailsAgain, /^[^]*The Reviewer has blocked 3 times in a row on task 1[^]*comment `Answer: /],
  ];
  const KILLED_BEFORE = [
    ['the move to Blocked', (t) => killedOnce(t, () => isStoppedOnCard(t), 'PROGRESS to say stopped'), 'In Progress'],
    ['its comment', movedWithoutComment, 'Blocked'],
  ];
  for (const [asked, work, itsText] of WHAT_IS_ASKED) {
    for (const [before, killedBefore, column] of KILLED_BEFORE) {
      test(`${asked}, killed before ${before}: a move to Ready while temper was off is no answer to it`, async () => {
        const t = await building(work());
        await killedBefore(t);
        assert.equal(t.columnNow('s'), column);
        const ran = rolesOf(t);
        await t.move('s', 'Ready');
        await untilStopped(t);
        await polls(t, 3);
        assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, rolesOf(t)], ['Blocked', 1, ran]);
        assert.match(t.needsYou('s')[0], itsText);
      });
    }
  }

  for (const title of ['PROGRESS', 'STATUS', 'REPORTS']) {
    test(`Kaneo refuses ${title} of the cut-off for good`, async () => {
      const t = await architectCutOff();
      const cutOffId = sessionIdOf(t.calls()[0]);
      const isRefused = (url, init) => isWriteOnCard(url, init) && String(init.body).includes(`**${title}**`);
      t.fetch = async (url, init) =>
        (isRefused(url, init) ? new Response('{"message":"too odd"}', { status: 400 }) : globalThis.fetch(url, init));
      await untilStopped(t);
      await polls(t, 3);
      assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, t.calls().length], ['Blocked', 1, 1]);
      assert.match(t.needsYou('s')[0], /\*\*Also:\*\* [^]*could not write everything on the card[^]*too odd/);
      assert.equal(fake.state.uploads.filter(({ filename }) => filename === `${cutOffId}.log.md`).length, 1);
    });
  }

  describe('killed between the move to Blocked and its comment', () => {
    async function blockedWithoutComment(t) {
      await movedWithoutComment(t);
      await untilStopped(t);
      await polls(t, 3);
      assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['Blocked', 1]);
    }

    test('of a cut-off', async () => {
      const t = await architectCutOff();
      await blockedWithoutComment(t);
      assertToldOnce(t);
      assert.match(t.needsYou('s')[0], /temper stopped while the Architect was at work\./);
    });

    test('with an open question it is that question, and an answer that is there already counts', async () => {
      const t = await building(asksWhichColumns());
      await movedWithoutComment(t);
      await t.say('s', 'Answer: Name and price.');
      await untilRole(t, 'architect card', 2);
      assert.equal(t.needsYou('s').length, 1);
      assert.match(t.needsYou('s')[0], /The Architect asks you:\n```text\nWhich columns\?/);
      assert.match(t.comment('s', 'NOTES'), /answer: Name and price\./);
    });

    test('with a fix that failed again it is that text', async () => {
      const t = await building(fixFailsAgain());
      await blockedWithoutComment(t);
      assert.match(t.needsYou('s')[0], /The Reviewer has blocked 3 times in a row on task 1, the last time after a decision:/);
      assert.match(t.needsYou('s')[0], /comment `Answer: /);
    });
  });

  for (const [what, afterKill] of [
    ['', async () => {}],
    [', also when the card was moved to Ready while temper was off', (t) => t.move('s', 'Ready')],
  ]) {
    test(`unfinished files are committed, on GitHub, and there for the next session${what}`, async () => {
      const t = await building({ 'engineer 1': [[writeFile(DRAFT, 'export {};'), bash('pwd'), HANG], [HANG]] });
      const hasDraft = () => existsSync(join(worktreeOf(t), DRAFT));
      await untilRole(t, 'engineer 1');
      await waitFor(hasDraft, 'the draft');
      const cutOffId = sessionIdOf(t.calls().at(-1));
      await kill(t);
      await afterKill(t);
      if (what === '') {
        await untilStopped(t);
        assert.ok(filesAt(t, BRANCH).includes(DRAFT));
        await t.move('s', 'Ready');
      }
      await untilRole(t, 'engineer 1', 2);
      await poll(t);
      assert.ok(filesAt(t, BRANCH).includes(DRAFT));
      assert.ok(hasDraft());
      assert.match(t.comment('s', 'NOTES'), /Cut off:/);
      assert.match(t.comment('s', 'REPORTS'), new RegExp(`from the Engineer \\(task 1\\)[^]*Attached: \\[${cutOffId}\\.log\\.md\\]`));
      assert.equal(cutOffEntries(t), 1);
    });
  }

  test('while GitHub fails on it, another card starts, and the cut-off waits', async () => {
    const t = await architectCutOff({ cards: [story({ key: 'b' })] });
    rmSync(join(t.state, 'prs.json'), { force: true });
    t.setGh({ fail: { 'pr list': 'HTTP 502' } });
    await pollUntil(t, () => sessionTickets(t).includes('KAN-2'), 'the other card to start');
    assert.deepEqual([t.columnNow('s'), rolesOf(t), isHeld(t)], ['In Progress', ['architect card'], false]);
  });

  test('no other card is claimed when temper is told to end while it deals with the cut-off', async () => {
    const t = await architectCutOff({ cards: [story({ key: 'b' })] });
    const controller = new AbortController();
    t.opts = { ...t.opts, signal: controller.signal };
    atEachWrite(t, async (url, init) => {
      controller.abort();
      return globalThis.fetch(url, init);
    });
    await poll(t);
    assert.equal(controller.signal.aborted, true);
    assert.deepEqual([t.calls().length, t.columnNow('b'), memoOf(t.opts).build], [1, 'Ready', null]);
  });

  describe('while temper is paused', () => {
    const DRAFTS_AND_HANGS = { 'architect card': [[writeFile(DESIGN, 'half a design'), HANG]] };

    async function draftCutOff(options) {
      const t = await building(DRAFTS_AND_HANGS, options);
      await untilRole(t, 'architect card');
      await waitFor(() => existsSync(join(worktreeOf(t), DESIGN)), 'the draft');
      await kill(t);
      return t;
    }

    function assertBlockedOnce(t) {
      assertToldOnce(t);
      assert.match(t.needsYou('s')[0], /temper stopped while the Architect was at work\./);
      assert.ok(filesAt(t, BRANCH).includes(DESIGN));
      assert.equal(t.calls().length, 1);
    }

    test('a card that was cut off is saved, told and Blocked, and no other card starts', async () => {
      const t = await draftCutOff({ cards: [story({ key: 'b' })] });
      writePause(t.home, 'user');
      assert.equal(await poll(t), 'idle');
      assertBlockedOnce(t);
      assert.equal(t.status().watcherPaused?.idle, true);
      const uploads = fake.state.uploads.length;
      await polls(t, 3);
      assertBlockedOnce(t);
      assert.deepEqual([fake.state.uploads.length, t.columnNow('b')], [uploads, 'Ready']);
    });

    test('the same while its safety net is not ready', async () => {
      const t = await draftCutOff();
      rmSync(join(t.state, 'safety-net'), { recursive: true });
      const npm = fakeBin(join(t.base, 'npmbin'), 'npm', '#!/bin/sh\nexit 1\n');
      t.opts = { ...t.opts, npm };
      assert.equal(await poll(t), 'idle');
      assertBlockedOnce(t);
    });

    test('one that GitHub fails on waits, and is Blocked once GitHub is back', async () => {
      const t = await draftCutOff();
      rmSync(join(t.state, 'prs.json'), { force: true });
      t.setGh({ fail: { 'pr list': 'HTTP 502' } });
      writePause(t.home, 'user');
      await polls(t, 2);
      assert.deepEqual([t.columnNow('s'), t.status().watcherPaused?.idle], ['In Progress', true]);
      t.setGh({ fail: {} });
      await polls(t, 2);
      assertBlockedOnce(t);
    });

    test('one that the user moves away meanwhile stays where they put it', async () => {
      const t = await draftCutOff();
      writePause(t.home, 'user');
      const writes = atEachWrite(t, async (url, init) => {
        if (writes.size === 1) await t.move('s', 'Backlog');
        return globalThis.fetch(url, init);
      });
      await polls(t, 3);
      assert.deepEqual([t.columnNow('s'), t.needsYou('s'), t.calls().length], ['Backlog', [], 1]);
      assert.ok(filesAt(t, BRANCH).includes(DESIGN));
    });

    test('a stopped card that was dragged to In Progress stays there, and goes on once the pause is over', async () => {
      const t = await building({ 'architect card': [[FAILS], [HANG]] });
      await untilStopped(t);
      await kill(t);
      writePause(t.home, 'user');
      await t.move('s', 'In Progress');
      await polls(t, 3);
      assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, t.calls().length], ['In Progress', 1, 1]);
      clearPause(t.home);
      await untilRole(t, 'architect card', 2);
      assert.equal(t.needsYou('s').length, 1);
    });

    test('a new card in In Progress is left alone until the pause is over', async () => {
      const t = await building({});
      writePause(t.home, 'user');
      fake.state.tasks.find(({ id }) => id === t.tasks.s.id).status = 'in-progress';
      await polls(t, 2);
      assert.deepEqual([t.columnNow('s'), t.needsYou('s')], ['In Progress', []]);
      clearPause(t.home);
      await untilStopped(t);
      assert.deepEqual(t.calls(), []);
    });
  });

  test('a new card dragged to In Progress is told to go to Ready', async () => {
    const t = await building({});
    fake.state.tasks.find(({ id }) => id === t.tasks.s.id).status = 'in-progress';
    await untilStopped(t);
    assert.match(t.needsYou('s')[0], /In Progress, and temper builds only cards in Ready\.\n[^]*A \(recommended\): move the card to Ready/);
    assert.deepEqual(t.calls(), []);
  });
});
