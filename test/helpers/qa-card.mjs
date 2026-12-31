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
import { fake, git, project, sessionTickets, setup, testsNaming } from './watch-setup.mjs';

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

// `before`: what this QA does first. `ids`: the tests, each with three steps. `ran`: its command for each step.
export const passes = (t, { ids = ['J1'], before = [], docs, ran = TRY } = {}) => session(notes(t), ...before, bash(ran),
  qaReport(stepsOf(ids).map((id) => `${id} pass — ran \`${ran}\` — ${SAW}`), { result: docs === undefined ? 'pass' : 'fail', docs }));

// Each of `failed` fails at its second step, and the others of `ids` pass. `printed`: what the terminal showed then.
export function fails(t, { saw = '`clicks: 0`', printed, slug = QA_SLUG, failed = ['J1'], ids = failed, docs } = {}) {
  const shots = failed.map((id) => `.scratch/${slug}/qa/${id.toLowerCase()}-step-2.${printed === undefined ? 'png' : 'txt'}`);
  const linesOf = (id) => (failed.includes(id)
    ? [`${id}.1 pass — ran \`${TRY}\` — ${SAW}`, `${id}.2 fail — ran \`${TRY}\` — saw ${saw}`, `${id}.3 not-run — ${id}.2`]
    : stepsOf([id]).map((step) => `${step} pass — ran \`${TRY}\` — ${SAW}`));
  return session(notes(t), bash(TRY), ...shots.map((shot) => (printed === undefined ? { sh: `mkdir -p "$(dirname '${shot}')" && printf '\\211PNG' > ${shot}` } : writeFile(shot, printed))),
    qaReport(ids.flatMap(linesOf), { result: 'fail', docs, screenshots: shots.map((shot) => `\n- ${shot}`).join('') }));
}

// A QA card with the tests J1, J2 and so on, each with a title of its own.
export const testsTitled = (...titles) => {
  const [heading, one] = testsNaming(['KAN-3', 'KAN-4']).split('### J1: A click is counted');
  return [heading.trim(), ...titles.map((title, index) => `### J${index + 1}: ${title}${one}`)].join('\n\n');
};

// The cards that temper made, oldest first. A test can use the ticket of each as its key.
export function madeCards(t) {
  const { tasks, relations } = fake.state;
  const made = tasks.filter(({ title }) => /^(?:Bug: |Put the docs right )/.test(title));
  return made.map((task) => {
    const ticket = `KAN-${task.number}`;
    t.tasks[ticket] = Object.assign(task, { projectId: t.kan.project.id });
    const parent = relations.find(({ relationType, targetTaskId }) => relationType === 'subtask' && targetTaskId === task.id);
    const blocks = relations.filter(({ relationType, sourceTaskId }) => relationType === 'blocks' && sourceTaskId === task.id);
    return {
      ticket, title: task.title, description: task.description, column: t.columnNow(ticket), labels: t.labelsNow(ticket).sort(),
      parentId: parent?.sourceTaskId ?? null, blocks: blocks.map(({ targetTaskId }) => targetTaskId),
    };
  });
}

// Until the QA card waits for the cards of that failed run. Nobody has started on them yet.
export async function untilWaiting(t, runs, key = 'qa') {
  await pollThrough(t, () => runsOn(t, key).length === runs && t.columnNow(key) === 'Ready' && isLetGo(t), `run ${runs} to fail`);
  return madeCards(t);
}

export async function finishMadeCards(t) {
  for (const { ticket, column } of madeCards(t)) if (column !== 'Done') await t.move(ticket, 'Done');
}

export const isComment = (init, text) => init?.method === 'POST' && String(init.body).includes(text);
export const isMoveOf = (t, key, url, init) => init?.method === 'PUT' && String(url).endsWith(`/task/status/${t.tasks[key].id}`);
export const noAnswer = () => { throw new TypeError('ECONNREFUSED'); };

// Once the run is on the card, Kaneo does not take the move, until temper is killed.
export async function killBeforeTheMove(t, key = 'qa', runs = 1) {
  t.fetch = (url, init) =>
    (isMoveOf(t, key, url, init) && runsOn(t, key).length >= runs ? noAnswer() : globalThis.fetch(url, init));
  await pollThrough(t, () => runsOn(t, key).length >= runs, 'the run on the card');
  await polls(t, 1).catch(() => {});
  await kill(t);
  t.fetch = globalThis.fetch;
  if (t.columnNow(key) !== 'In Progress') throw new Error(`the card is in ${t.columnNow(key)}`);
}
