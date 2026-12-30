import { runCycle } from '../../lib/watch/cycle.ts';
import { memoOf } from '../../lib/watch/options.ts';
import { GATE, teamScript } from './build-rig.mjs';
import { rolesThatRan } from './team-watcher.mjs';
import { waitFor } from './wait-for.mjs';
import { setup, story } from './watch-setup.mjs';

const TRIES = { tries: 400 };

export const poll = (t) => runCycle(t.opts);
export async function polls(t, times) { for (let n = 0; n < times; n += 1) await poll(t); }
export const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, TRIES);
export const inReview = (t) => pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in review');
export const untilStopped = (t) =>
  pollUntil(t, () => t.columnNow('s') === 'Blocked' && memoOf(t.opts).build === null, 'the card to stop');
export const timesRan = (t, worker) => rolesThatRan(t).filter((name) => name === worker).length;
export const untilRole = (t, worker, times = 1) =>
  pollUntil(t, () => timesRan(t, worker) >= times, `${worker} to start`);
export const restart = (t) => { t.opts = { ...t.opts }; };
export const progressOf = (t) => t.comment('s', 'PROGRESS');
export const promptsOf = (t, worker) => t.prompts().filter((_, i) => rolesThatRan(t)[i] === worker);

export const takeDocsOnlyOff = (t) => t.kan.board.unlabel(t.tasks.s.id, 'docs-only');
export const putDocsOnlyBack = (t) => t.kan.board.label(t.tasks.s.id, 'docs-only');

export async function cardOfType(type, work = {}, labels = [], files = {}) {
  const t = await setup({
    cards: [story({ type, labels })], gates: GATE, files, script: teamScript('KAN-1', { work }),
  });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  return t;
}
