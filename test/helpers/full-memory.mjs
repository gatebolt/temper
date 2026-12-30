import assert from 'node:assert/strict';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planPath } from '../../lib/team/core/card-files.ts';
import { runCycle } from '../../lib/watch/cycle.ts';
import { memoOf } from '../../lib/watch/options.ts';
import { commit, engineerOf, GATE, HANG, planOf, report, teamScript, TEST, writeFile } from './build-rig.mjs';
import { session } from './fix-sessions.mjs';
import { kill, rolesThatRan } from './team-watcher.mjs';
import { waitFor } from './wait-for.mjs';
import { count, fake, git, sessionIdOf, setup, story } from './watch-setup.mjs';

export const SLUG = 'kan-1-export-csv';
const SIZE = 210_000;
export const FULL = { compact: SIZE };
export const FILLS_UP = [FULL, HANG];
export const TRIES = { tries: 300 };
const KILLED = 'temper was killed';
export const SPLIT_REPORT = 6;
const REPORT_WITHOUT_FAILING_TEST = 3;
export const HALF = "export const toCsv = () => 'half';";
export const QUOTES = { code: 'lib/export/quotes.ts', test: 'test/export-quotes.test.ts', criteria: 'C2' };
export const PLANNED = ['architect card', 'tech-lead card'];

export const poll = (t) => runCycle(t.opts);
export const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, TRIES);
export const timesRan = (t, worker) => rolesThatRan(t).filter((ran) => ran === worker).length;
export const untilRole = (t, worker, times = 1) =>
  pollUntil(t, () => timesRan(t, worker) === times, `${worker} to start for time ${times}`);
export const isLetGo = (t) => memoOf(t.opts).build === null;
export const untilBlocked = (t, needsYou = 1) =>
  pollUntil(t, () => t.columnNow('s') === 'Blocked' && isLetGo(t) && t.needsYou('s').length === needsYou, 'the card to be Blocked');
const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', SLUG);
export const progressOf = (t) => t.comment('s', 'PROGRESS');
export const statusOf = (t) => t.comment('s', 'STATUS');
export const fullOnCard = (t) => count(progressOf(t), '- temper: memory full');
// The commit that PROGRESS names.
export const savedAt = (t) => /memory full, .* tokens, [\da-f]+\.\.([\da-f]+)/.exec(progressOf(t))[1];
export const whatTemperDid = (t) =>
  [...t.events().matchAll(/note — the memory of (.*) was full, at 210000 tokens: (.*)$/gm)].map(([, who, did]) => `${who}: ${did}`);
export const untilFull = (t, times) => pollUntil(t, () => whatTemperDid(t).length === times, `full memory ${times}`);
export const inRepo = (t, ...args) => git(['-C', worktreeOf(t), ...args]);
const setScript = (t, work) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));

export async function building(work, { card = {} } = {}) {
  const t = await setup({ cards: [story(card)], gates: GATE });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  setScript(t, typeof work === 'function' ? work(t) : work);
  return t;
}

// Every role runs within this one wait, so on a busy computer it needs far longer than a wait for one role.
const WHOLE_CARD = { tries: 4 * TRIES.tries };
export const inReview = (t) =>
  waitFor(async () => (await poll(t), t.columnNow('s') === 'In Review'), 'the card to be in review', WHOLE_CARD);
export const promptOf = (t, worker) => t.prompts()[rolesThatRan(t).lastIndexOf(worker)];
export const temperStartsAgain = (t) => { t.opts = { ...t.opts }; };

export function notesOf(t, worker) {
  const folder = worktreeOf(t);
  return t.calls().filter((_, i) => rolesThatRan(t)[i] === worker).map((call) => {
    const [file] = globSync(`.scratch/${SLUG}/notes/*.${sessionIdOf(call)}.md`, { cwd: folder });
    return file === undefined ? null : readFileSync(join(folder, file), 'utf8');
  });
}

export function changeCriteria(t, edit) {
  const card = fake.state.tasks.find(({ id }) => id === t.tasks.s.id);
  const changed = edit(card.description);
  assert.notEqual(changed, card.description);
  card.description = changed;
}

export const splitsInto = (into, ...tasks) => session(
  writeFile(planPath(SLUG), planOf(...tasks)), commit(planPath(SLUG)),
  report(SPLIT_REPORT, ['tasks: 4', `tasks: ${tasks.length}`], ['split-into: 2', `split-into: ${into}`]),
);

// Its code was on the branch before this session, so its test can no longer fail before code.
export const finishes = (task) =>
  [...engineerOf(task).slice(0, -1), report(REPORT_WITHOUT_FAILING_TEST, [TEST, task.test])];

// As if temper ended at the next request to Kaneo once `isReached`.
export async function killedWhen(t, isReached, what) {
  t.fetch = async (url, init) => {
    if (isReached()) throw new Error(KILLED);
    return globalThis.fetch(url, init);
  };
  await waitFor(() => poll(t).then(() => false, isReached), what, TRIES);
  await kill(t);
  t.fetch = globalThis.fetch;
}
