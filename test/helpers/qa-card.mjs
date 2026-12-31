import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';
import { runCycle } from '../../lib/watch/cycle.ts';
import { memoOf } from '../../lib/watch/options.ts';
import { bash, report, writeFile } from './build-rig.mjs';
import { push } from './finished-project.mjs';
import { session } from './fix-sessions.mjs';
import { kill, pullRequests, rolesThatRan } from './team-watcher.mjs';
import { waitFor } from './wait-for.mjs';
import { fake, git, project, sessionTickets, setup } from './watch-setup.mjs';

export const PROJECT = 'project/KAN-1-ship-it';
export const QA_SLUG = 'kan-5-test-the-epic';
export const DONE = { column: 'Done' };
const PRODUCT = 'clicks.txt';
const TRY = `cat ${PRODUCT}`;
const SAW = 'saw `clicks: 1`';
const ON_QA_CARD = 1;
const TRIES = { tries: 150, everyMs: 5 };

export const poll = (t) => runCycle(t.opts);
export const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
export const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, TRIES);
// Through the failures of Kaneo that the test makes.
export const pollThrough = (t, isTrue, what) => waitFor(async () => (await poll(t).catch(() => {}), isTrue()), what, TRIES);

export const taskOf = (t, key) => fake.state.tasks.find(({ id }) => id === t.tasks[key].id);
export const isLetGo = (t) => memoOf(t.opts).build === null;
export const isDone = (t, key = 'qa') => t.columnNow(key) === 'Done' && isLetGo(t);
export const isBlocked = (t, key = 'qa') => t.columnNow(key) === 'Blocked' && isLetGo(t);
export const runsOn = (t, key = 'qa') => t.comments(key).filter((text) => /^\S+ temper:\s+## Run /.test(text));
export const headingsOf = (t, key) => runsOn(t, key).map((text) => /## (Run .*)/.exec(text)[1]);
export const qaSessions = (t, ticket = 'KAN-5') =>
  sessionTickets(t).filter((one, i) => one === ticket && rolesThatRan(t)[i] === 'qa card').length;
export const untilQaWorks = (t, times = 1, ticket) =>
  pollUntil(t, () => qaSessions(t, ticket) === times, `QA to start ${times} times`);
export const testedCommit = (text) => /^Tested: commit (\S+),/m.exec(text)[1];
export const commitOfProject = (t) => t.onRemote(`refs/heads/${PROJECT}`).slice(0, 7);
export const pushProduct = (t, clicks) => push(t, { [PRODUCT]: `clicks: ${clicks}\n` }, PROJECT);
export const branchesOnGithub = (t) =>
  git(['--git-dir', t.repos['o/app'].remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/']).split('\n');
export const leftInClone = (t) => ({
  branches: git(['-C', t.clone(), 'branch', '--list', 'run/*']),
  worktrees: git(['-C', t.clone(), 'worktree', 'list', '--porcelain']).split('\n').filter((line) => line.startsWith('worktree ')).slice(1),
  pullRequests: pullRequests(t),
});
export const NOTHING_LEFT = { branches: '', worktrees: [], pullRequests: [] };

// KAN-2 has two tickets that are Done and its QA card, KAN-5. The last QA card, KAN-6, waits in Backlog. `changes` are by
// key. A test can put its own `t.fetch` between the watcher and Kaneo.
export async function projectToTest({ changes = {}, extra = [], ...options } = {}) {
  const all = { a: DONE, b: DONE, lastQa: { column: 'Backlog' }, ...changes };
  const t = await setup({ cards: project(extra).map((card) => ({ ...card, ...all[card.key] })), ...options });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  push(t, { [PRODUCT]: 'clicks: 1\n' }, 'main', PROJECT);
  return t;
}

export const script = (t, sessions) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(sessions));

// What each QA found in its worktree: the product and the tests, oldest first.
export const noted = (t) =>
  readdirSync(t.base).filter((name) => name.startsWith('noted-')).sort()
    .map((name) => readFileSync(join(t.base, name), 'utf8'));
const notes = ({ base }) =>
  ({ sh: `cat ${PRODUCT} .scratch/kan-*/tests.md > "${base}/noted-$(ls '${base}' | grep -c '^noted-')"` });

const stepsOf = (ids) => ids.flatMap((id) => [1, 2, 3].map((step) => `${id}.${step}`));
const [EXAMPLE_SAYS] = /(?<=\n)summary: [^]*(?=\ndone\n$)/.exec(ROLE_SPECS.qa.examples[ON_QA_CARD].text);
const qaReport = (lines, { result, docs = 'pass — README.md describes it', screenshots = ' none' }) => report(ON_QA_CARD, [EXAMPLE_SAYS, [
  'summary: Ran the tests.', `result: ${result}`, 'criteria:', ...lines.map((line) => `- ${line}`), `docs: ${docs}`, `screenshots:${screenshots}`,
].join('\n')]);

// `before`: what this QA does first. `ids`: the tests, each with three steps.
export const passes = (t, { ids = ['J1'], before = [], docs } = {}) => session(notes(t), ...before, bash(TRY),
  qaReport(stepsOf(ids).map((id) => `${id} pass — ran \`${TRY}\` — ${SAW}`), { result: docs === undefined ? 'pass' : 'fail', docs }));

// J1 fails at its second step.
export function fails(t, { saw = '`clicks: 0`', slug = QA_SLUG } = {}) {
  const shot = `.scratch/${slug}/qa/j1-step-2.png`;
  const lines = [`J1.1 pass — ran \`${TRY}\` — ${SAW}`, `J1.2 fail — ran \`${TRY}\` — saw ${saw}`, 'J1.3 not-run — J1.2'];
  return session(notes(t), bash(TRY), writeFile(shot, 'a picture'), qaReport(lines, { result: 'fail', screenshots: `\n- ${shot}` }));
}

export const isComment = (init, text) => init?.method === 'POST' && String(init.body).includes(text);
export const isMoveOf = (t, key, url, init) => init?.method === 'PUT' && String(url).endsWith(`/task/status/${t.tasks[key].id}`);
export const noAnswer = () => { throw new TypeError('ECONNREFUSED'); };

// Once the run is on the card, Kaneo does not take the move, until temper is killed.
export async function killBeforeTheMove(t, key = 'qa') {
  t.fetch = (url, init) =>
    (isMoveOf(t, key, url, init) && runsOn(t, key).length > 0 ? noAnswer() : globalThis.fetch(url, init));
  await pollThrough(t, () => runsOn(t, key).length > 0, 'the run on the card');
  await polls(t, 1).catch(() => {});
  await kill(t);
  t.fetch = globalThis.fetch;
  if (t.columnNow(key) !== 'In Progress') throw new Error(`the card is in ${t.columnNow(key)}`);
}
