import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { alive } from './alive.mjs';
import { claimed, count } from './build-checks.mjs';
import { bash, HANG, report, rolesThatRan, teamScript } from './build-rig.mjs';
import { session } from './fix-sessions.mjs';

export const MINUTE = 60_000;
export const LONG_TEST = 'node --test test/import.test.ts';
export const INVESTIGATOR_LOOKED = 'The Investigator looked at';

const LOOK_REPORT = 2;
const LOOKED_AT = 'git log --oneline -1';
// temper reads each line that the evidence names, and the example names one of another repo.
const IN_THE_REPO = ['test/import.test.ts:8', 'README.md:1'];
const looks = (...edits) =>
  session(bash(LOOKED_AT), report(LOOK_REPORT, ['ps -o pid,time,command -ax', LOOKED_AT], IN_THE_REPO, ...edits));
export const SAYS_WORKING = looks();
export const SAYS_NO_PROGRESS = looks(['progress: yes', 'progress: no']);
const STUCK = ['look: working\nprogress: yes', 'look: stuck'];
export const SAYS_STUCK = looks(STUCK);
export const saysStuck = (cause) => looks(STUCK, ['the import test reads a large fixture one row at a time', cause]);
export const saysStuckAt = (location) => looks(STUCK, ['README.md:1', location]);

// A command of the role, in which it stays quiet until `end` is called.
export function longCall({ base }, command = LONG_TEST) {
  const file = join(base, `call-${randomUUID()}`);
  const [started, until] = [`${file}.started`, `${file}.done`];
  return {
    action: { running: command, started, until },
    hasStarted: () => existsSync(started),
    end: () => writeFileSync(until, ''),
  };
}

// The Architect is quiet in the first of its `calls`, and temper has read that. `investigator` has the actions of every
// look, or a list of them for each. `then` has the sessions of the Architect after the first.
export async function quietArchitect(
  investigator,
  { commands = [LONG_TEST], lastly = [HANG], then = [], limits = {} } = {},
) {
  const t = await claimed({ limits });
  const calls = commands.map((command) => longCall(t, command));
  t.script(teamScript('KAN-1', { work: {
    'architect card': [[...calls.map(({ action }) => action), ...lastly], ...then],
    'tech-lead card': [HANG],
    'investigator card': investigator,
  } }));
  await untilQuietIn(t, calls[0]);
  return { t, calls };
}

// What was printed before the file is there reaches temper before the poll after it ends.
export async function untilQuietIn(t, call) {
  await t.pollUntil(call.hasStarted, 'the role to be quiet');
  await t.poll();
}

export const looksStarted = (t) => rolesThatRan(t).filter((worker) => worker.startsWith('investigator')).length;
export const looksOnCard = (t) => count(t.comment('STATUS'), INVESTIGATOR_LOOKED);
export const untilLookStarted = (t, times = 1) => t.pollUntil(() => looksStarted(t) === times, `look ${times} to start`);
export const untilLookOnCard = (t, times = 1) => t.pollUntil(() => looksOnCard(t) === times, `look ${times} on the card`);
export const pass = (t, minutes) => { t.clock.ahead += minutes * MINUTE; };

export async function nextLook(t, times) {
  pass(t, 15);
  await untilLookOnCard(t, times);
}

export async function pollTimes(t, times) {
  for (let i = 0; i < times; i += 1) await t.poll();
}

// What the record on the card says after `key`, for each look.
export const recorded = (t, key) =>
  [...t.comment('INVESTIGATIONS').matchAll(new RegExp(`^${key}: (.*)$`, 'gm'))].map(([, value]) => value);
export const TRIES_AGAIN = 'stopped it, to try once more in a new session that goes on from its work';
export const GIVES_UP = 'stopped it, to move the card to Blocked, as this was its second try';
export const STOPPED_CARD = 'stopped it, as temper stopped work on this card';
export const HAD_ENDED = 'nothing, as the role had ended';
export const LEFT_ALONE = 'left it alone';

export const stateOfCard = (t) => JSON.parse(readFileSync(join(t.o.paths.cards, 'KAN-1.json'), 'utf8'));
export const logOf = (t) => t.posts.join('\n');
export const reportsFrom = (t, who) => count(t.comment('REPORTS'), `, from ${who}:`);

export async function assertRoleGoesOn(t) {
  assert.equal(await t.poll(), 'working');
  assert.ok(alive(t.ran()[0].pid), 'the role is still at work');
  assert.deepEqual([await t.column(), t.needsYou()], ['In Progress', []]);
}
