import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { assertStopped, claimed, WHY } from './helpers/build-checks.mjs';
import {
  bash, cleanReview, closeBuildRigs, CODE, GATE, HANG, openBuildRigs, report, rolesThatRan, SECRET,
} from './helpers/build-rig.mjs';
import { assertReadyToLand, cleanCheckOf, edit, fix, noteFileOf, session, sessionsBy } from './helpers/fix-sessions.mjs';
import { REFUSES_ENV_FILES } from './helpers/safety-net.mjs';
import { tempDir } from './helpers/temp-dir.ts';

before(openBuildRigs);
after(closeBuildRigs);

const TO_THE_CHECK = ['architect card', 'tech-lead card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card'];
const FIX = ['engineer card', 'reviewer card', 'qa card', 'check card'];
const RED = 'node red.mjs';
const RED_ON_BOTH = `console.error('error: ${SECRET} is wrong');\nprocess.exitCode = 1;\n`;
const onTheCard = (then, otherwise = '') => `import { existsSync, readFileSync } from 'node:fs';
const isCard = existsSync('${CODE}');
if (isCard && !readFileSync('${CODE}', 'utf8').includes('version')) { ${then} } else if (!isCard) { ${otherwise} }
`;
const FAILS = "throw new Error('the card broke it')";
// Stays at work on main until it is stopped.
const HANGS_ON_MAIN = onTheCard(FAILS, 'setTimeout(() => {}, 600_000);');

const gateLines = (gates) => gates.map((gate) => `- ${gate} — it ran`).join('\n');
const blockingCheck = (...gates) => session(...gates.map(bash), report(0,
  ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', gateLines(gates)],
  ['verdict: clean', 'verdict: blocking\nask: architect'], ['- minor: K1', `- blocking: K1 ${CODE}:1`]));
const endsWith = (role, keys) => report(0, edit(role, /(?<=\nsummary: .*\n)[^]*(?=\ndone\n$)/, keys));
const temperMd = (...gates) => `- Install: none\n- Gates: ${gates.join('; ')}\n`;

const SHIP_IT = { title: 'Ship it', column: 'In Progress', labels: ['type:initiative'] };
const ENV_GATE = '[ -f .env ] || cp .env.example .env';
const ENV_GATE_REFUSED = /A guard refuses these commands of the Gates line, so the Check could not run them:\n```text\n\[ -f \.env \] \|\| cp \.env\.example \.env\nrefused by CC Safety Net: Access to a sensitive path is not allowed\. \(rule secret\.basename\.env\)\n```/;

const withCheck = (red, gates, checks = [blockingCheck(...gates), cleanCheckOf(...gates)], { files = {}, ...options } = {}) => claimed({
  ...options,
  files: { '.claude/temper.md': temperMd(...gates), 'red.mjs': red, ...files },
  work: { 'engineer card': fix(2), 'reviewer card': session(...cleanReview), 'check card': checks },
});

const lookedAtMain = (t) => t.posts.some((line) => line.includes('on main: '));
const scratchLeft = (t) => existsSync(t.o.paths.land) && readdirSync(t.o.paths.land).length > 0;
const now = (t) => /\*\*Now:\*\* (.*)\. \*\*Next:\*\*/.exec(t.comment('STATUS'))?.[1];
const LOOKS_AT_MAIN = 'a gate failed, and temper runs the gates on main to see whether it fails there too';
const NEEDS_MAIN_RIGHT = /\*\*A \(recommended\): Go on with the card\*\*\n1\. Put the gate right on main\n2\. Move the card to Ready\n\nThen: temper goes on where it stopped\./;

async function assertBlocked(t, ...reasons) {
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.equal(t.needsYou().length, 1);
  for (const reason of reasons) assert.match(t.needsYou()[0], reason);
  assert.deepEqual(rolesThatRan(t), TO_THE_CHECK);
  assert.equal(scratchLeft(t), false);
  assert.equal(t.build.isRunning(), false);
}

describe('a Check that blocks', { concurrency: 3 }, () => {
  test('with a gate that fails on main too stops the card, though it has a finding: no fix, no decision', async () => {
    const t = await withCheck(RED_ON_BOTH, [GATE, RED]);
    await assertBlocked(t, /The Check found a gate that fails:\n```text\nthis gate fails on main too, so temper starts no fix: node red\.mjs: error: \*\*\* is wrong\n/, NEEDS_MAIN_RIGHT);
  });

  test('with a gate that fails on the project branch too says to put it right there', async () => {
    const t = await withCheck(RED_ON_BOTH, [RED], undefined, { others: [SHIP_IT], under: 1 });
    await assertBlocked(t, /this gate fails on project\/KAN-2-ship-it too/, /\n1\. Put the gate right on project\/KAN-2-ship-it\n/);
  });

  test('with a gate that fails on the card only gets a fix, and STATUS says that main was asked', async () => {
    const t = await withCheck(onTheCard(FAILS), [RED]);
    await assertReadyToLand(t);
    assert.deepEqual(rolesThatRan(t), [...TO_THE_CHECK, ...FIX]);
    assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[0]), /^Check blocking:\n/);
    assert.match(t.comment('STATUS'), /temper looked at main, and what failed in the Check does not fail there/);
    assert.equal(scratchLeft(t), false);
  });

  test('with every gate green gets a fix, and main is never looked at', async () => {
    const t = await withCheck('', [GATE]);
    await assertReadyToLand(t);
    assert.deepEqual(rolesThatRan(t), [...TO_THE_CHECK, ...FIX]);
    assert.equal(lookedAtMain(t), false);
  });

  test('with a gate that main has lost since the Check started gets a fix, and no gate runs on main', async () => {
    const t = await withCheck(RED_ON_BOTH, [RED], [blockingCheck(RED)]);
    await t.untilRunning('check card');
    t.pushFiles({ '.claude/temper.md': temperMd(GATE) });
    const said = new Set();
    await t.pollUntil(() => said.add(now(t)) && rolesThatRan(t).includes('engineer card'), 'the fix');
    assert.equal(said.has(LOOKS_AT_MAIN), false);
    assert.equal(lookedAtMain(t), false);
  });

  test('with a gate after one that fails on main stops the card, as nobody can tell', async () => {
    const ONLY_MAIN = `test -f ${CODE}`;
    const t = await withCheck(onTheCard(FAILS), [ONLY_MAIN, RED]);
    await assertBlocked(t,
      /gate failed: node red\.mjs\ntemper cannot tell whether it fails on main too, so it starts no fix: another gate before it fails there: test -f lib\/export\/csv\.ts\n/,
      NEEDS_MAIN_RIGHT);
  });

  test('waits while GitHub is down, and then gives the right answer', async () => {
    const t = await withCheck(RED_ON_BOTH, [RED]);
    await t.untilRunning('check card');
    const back = t.takeGithubDown();
    await t.pollUntil(() => t.poll().then(() => false, () => /^temper waits for GitHub/.test(now(t))), 'temper to wait');
    assert.equal(scratchLeft(t), false);
    back();
    await assertBlocked(t, /this gate fails on main too/);
  });
});

describe('a card that stopped as a gate fails on main', { concurrency: 2 }, () => {
  const stillBlocking = session(bash(RED), report(1,
    ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 44 pass', gateLines([RED])],
    ['verdict: clean', 'verdict: blocking\nask: architect'], ['- K1 fixed', '- K1 still — the gate fails'],
    ['findings: none', `findings:\n- blocking: K1 ${CODE}:1 the gate fails`]));
  const goesOn = async (t) => {
    await t.usersBoard.moveCard(t.task.id, 'In Progress');
    assert.notEqual(await t.claim(), null);
  };

  test('lands once main is right: the Check runs again on the newest main, and no Engineer', async () => {
    const t = await withCheck(RED_ON_BOTH, [RED]);
    await assertBlocked(t, /this gate fails on main too/);
    t.pushFiles({ 'red.mjs': '' });
    await goesOn(t);
    await t.finish();
    assert.equal(t.needsYou().length, 1);
    assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
    assert.deepEqual(rolesThatRan(t), [...TO_THE_CHECK, 'check card']);
    assert.match(noteFileOf(t, sessionsBy(t, 'check', 'card')[1]), /K1/);
  });

  test('lands once its Gates line is put right on main: the Check runs the new gates, and no Engineer', async () => {
    const t = await withCheck(RED_ON_BOTH, [GATE, RED], [blockingCheck(GATE, RED), cleanCheckOf(GATE)]);
    await assertBlocked(t, /this gate fails on main too/);
    t.pushFiles({ '.claude/temper.md': temperMd(GATE) });
    await goesOn(t);
    await t.finish();
    assert.equal(t.needsYou().length, 1);
    assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
    assert.deepEqual(rolesThatRan(t), [...TO_THE_CHECK, 'check card']);
  });

  test('stops with what is wrong when temper.md on main can no longer be read, and lands once that is right', async () => {
    const t = await withCheck(RED_ON_BOTH, [GATE, RED], [blockingCheck(GATE, RED), cleanCheckOf(GATE)]);
    await assertBlocked(t, /this gate fails on main too/);
    t.pushFiles({ '.claude/temper.md': '- Install: none\n' });
    await goesOn(t);
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[1], /The repo is not ready for temper:\n```text\n.*no "- Gates:" line/);
    assert.equal(t.m.stoppedCards.get(t.task.id).wayOn, 'ready');
    assert.deepEqual(rolesThatRan(t), TO_THE_CHECK);
    t.pushFiles({ '.claude/temper.md': temperMd(GATE) });
    await goesOn(t);
    await t.finish();
    assert.equal(t.needsYou().length, 2);
    assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
    assert.deepEqual(rolesThatRan(t), [...TO_THE_CHECK, 'check card']);
  });

  test('is Blocked again when main is not right yet, also with no Engineer', async () => {
    const t = await withCheck(RED_ON_BOTH, [RED], [blockingCheck(RED), stillBlocking]);
    await assertBlocked(t, /this gate fails on main too/);
    await goesOn(t);
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    assert.equal(t.needsYou().length, 2);
    assert.match(t.needsYou()[1], /this gate fails on main too/);
    assert.deepEqual(rolesThatRan(t), [...TO_THE_CHECK, 'check card']);
  });
});

test('a Check that got stuck on a bad gate goes on with the Gates line that was put right on main', async () => {
  const cannotRun = endsWith('check', `command: ${RED}\nstuck: this gate may not run here`);
  const t = await withCheck(RED_ON_BOTH, [GATE, RED], [session(bash(RED), cannotRun), session(bash(GATE), report(0,
    ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', gateLines([GATE])]))]);
  await assertBlocked(t, /The Check \(the whole card, round 1\) got stuck/);
  t.pushFiles({ '.claude/temper.md': temperMd(GATE) });
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  assert.notEqual(await t.claim(), null);
  await t.finish();
  assert.equal(t.needsYou().length, 1);
  assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
  assert.deepEqual(rolesThatRan(t), [...TO_THE_CHECK, 'check card']);
});

describe('a gate that a guard refuses', { concurrency: 2 }, () => {
  test('stops the card before its install and any role, and the card starts once the gate is right on main', async () => {
    const installed = join(tempDir('temper-installs-'), 'log');
    const settings = (...gates) => `- Install: echo x >> ${installed}\n- Gates: ${gates.join('; ')}\n`;
    const t = await claimed({
      files: { '.claude/temper.md': settings(GATE, ENV_GATE) }, safetyNet: REFUSES_ENV_FILES, work: { 'architect card': [HANG] },
    });
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], ENV_GATE_REFUSED);
    assert.match(t.needsYou()[0], NEEDS_MAIN_RIGHT);
    assert.deepEqual([t.ran(), existsSync(installed)], [[], false]);
    t.pushFiles({ '.claude/temper.md': settings(GATE) });
    await t.usersBoard.moveCard(t.task.id, 'In Progress');
    assert.notEqual(await t.claim(), null);
    await t.untilRunning('architect card');
    assert.equal(t.needsYou().length, 1);
  });

  test('stops a ticket of a project too, and says to put it right on the project branch', async () => {
    const t = await claimed({
      files: { '.claude/temper.md': temperMd(GATE, ENV_GATE) }, safetyNet: REFUSES_ENV_FILES, others: [SHIP_IT], under: 1,
    });
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], ENV_GATE_REFUSED);
    assert.match(t.needsYou()[0], /\n1\. Put the gate right on project\/KAN-2-ship-it\n/);
    assert.deepEqual(t.ran(), []);
  });

  test('stops the card before QA when a merge of main brings it', async () => {
    const t = await claimed({ files: { '.claude/temper.md': temperMd(GATE) }, safetyNet: REFUSES_ENV_FILES });
    await t.untilRunning('architect card');
    t.pushFiles({ '.claude/temper.md': temperMd(GATE, ENV_GATE) });
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], ENV_GATE_REFUSED);
    assert.deepEqual(rolesThatRan(t), TO_THE_CHECK.slice(0, -2));
  });
});

test('from the end of the Check until main has answered, STATUS never promises the Engineer', async () => {
  const t = await withCheck(HANGS_ON_MAIN, [RED]);
  await t.untilRunning('check card');
  const { board } = t.ctx;
  const { editComment } = board;
  const saidNext = [];
  board.editComment = (id, text) => {
    saidNext.push(.../\*\*Next:\*\* .*/.exec(text) ?? []);
    return editComment(id, text);
  };
  await t.pollUntil(() => now(t) === LOOKS_AT_MAIN, 'the gates to run on main');
  assert.match(saidNext.at(-1), /a fix by the team, or your turn if it fails there too/);
  assert.doesNotMatch(saidNext.join('\n'), /the Engineer|merges the base branch/);
});

describe('while the gates run on main', { concurrency: 2 }, () => {
  async function atMain() {
    const t = await withCheck(HANGS_ON_MAIN, [RED]);
    await t.pollUntil(() => now(t) === LOOKS_AT_MAIN, 'the gates to run on main');
    assert.equal(await t.poll(), 'working', 'the watcher is not held up');
    assert.equal(t.build.isRunning(), true);
    assert.equal(t.build.current().phase, 'the gates on main');
    return t;
  }

  test('the user moves the card: they are stopped, and it is left there', async () => {
    const t = await atMain();
    await t.usersBoard.moveCard(t.task.id, 'Backlog');
    await t.finish();
    assert.equal(await t.column(), 'Backlog');
    assert.deepEqual(t.needsYou(), []);
    assert.equal(t.build.isRunning(), false);
    assert.equal(scratchLeft(t), false);
  });

  test('temper stops: they are stopped, and the card is Blocked', async () => {
    const t = await atMain();
    await t.build.stop(t.ctx, WHY);
    await assertStopped(t, /The watcher was told to stop\./);
    assert.equal(scratchLeft(t), false);
  });
});
