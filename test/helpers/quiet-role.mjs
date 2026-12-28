import { randomUUID } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claimed, count } from './build-checks.mjs';
import { bash, HANG, report, rolesThatRan, teamScript } from './build-rig.mjs';
import { session } from './fix-sessions.mjs';

export const MINUTE = 60_000;
export const LONG_TEST = 'node --test test/import.test.ts';
export const INVESTIGATOR_LOOKED = 'The Investigator looked at';

const LOOK_REPORT = 2;
const LOOKED_AT = 'git log --oneline -1';
const looks = (...edits) => session(bash(LOOKED_AT), report(LOOK_REPORT, ['ps -o pid,time,command -ax', LOOKED_AT], ...edits));
export const SAYS_WORKING = looks();
export const SAYS_NO_PROGRESS = looks(['progress: yes', 'progress: no']);
export const SAYS_STUCK = looks(['look: working\nprogress: yes', 'look: stuck']);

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
// look, or a list of them for each.
export async function quietArchitect(investigator, { commands = [LONG_TEST], lastly = [HANG] } = {}) {
  const t = await claimed();
  const calls = commands.map((command) => longCall(t, command));
  t.script(teamScript('KAN-1', { work: {
    'architect card': [...calls.map(({ action }) => action), ...lastly],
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
