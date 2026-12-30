import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MOVE_MARKER } from '../../lib/board.ts';
import { prStore } from '../../lib/prs.ts';
import { runCycle } from '../../lib/watch/cycle.ts';
import { commitFiles } from './card-repo.mjs';
import { pullRequests } from './team-watcher.mjs';
import { fake, git, lastQaCard, setup } from './watch-setup.mjs';

export const PROJECT = 'project/KAN-1-ship-it';
export const DESIGN = '.scratch/kan-1-ship-it/design.md';
export const REVIEW_RECORD = [
  '## Review record', '', 'What each task did:', '- The Engineer (task 1, round 1): added the link', '',
  'Minor findings:', '- The Reviewer (task 1, round 1): minor: R1 rename rows',
].join('\n');

export const poll = (t) => runCycle(t.opts);
export const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
export const restart = (t) => { t.opts = { ...t.opts }; };
export const inRemote = (t, ...args) => git(['--git-dir', t.repos['o/app'].remote, ...args]);
export const recordOf = (t) => prStore(join(t.state, 'prs.json')).get(t.tasks.init.id);
export const movesOf = (t, key = 'init') => t.comments(key).filter((text) => text.startsWith(MOVE_MARKER)).join('\n');
export const setPullRequest = (t, number, changes) =>
  t.setGh({ prs: pullRequests(t).map((pr) => (pr.number === number ? { ...pr, ...changes } : pr)) });

export function callsToGh(t) {
  const file = `${t.repos['o/app'].stateFile}.calls`;
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
}

export function push(t, files, from, to = from) {
  const { seed } = t.repos['o/app'];
  git(['-C', seed, 'fetch', '-q', 'origin']);
  git(['-C', seed, 'checkout', '-q', '--detach', `origin/${from}`]);
  const sha = commitFiles(seed, files);
  git(['-C', seed, 'push', '-q', 'origin', `HEAD:refs/heads/${to}`]);
  return sha;
}

// A project with its design and its first ticket on the project branch. Only its last QA card is not Done, and is not to be
// run yet. A test can put its own `t.fetch` between the watcher and Kaneo.
export async function projectAtItsEnd({ init = {}, first = {}, cards = [], lastQa = {}, ...options } = {}) {
  const t = await setup({
    mergesOnGithub: true,
    cards: [
      { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['designed'],
        description: 'The ask.\n\n## What you get\n\n- Add a link', ...init },
      { key: 'first', type: 'story', column: 'Done', parent: 'init', title: 'Add a link',
        description: `PR: https://github.com/o/app/pull/41\n\nThe link.\n\n${REVIEW_RECORD}`, ...first },
      lastQaCard(['first'], { column: 'Backlog', ...lastQa }),
      ...cards,
    ],
    ...options,
  });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  push(t, { [DESIGN]: 'The design.\n', 'link.txt': 'a link\n' }, 'main', PROJECT);
  return t;
}

// The user has run the tests on the last QA card.
export async function finishedProject(options) {
  const t = await projectAtItsEnd(options);
  await t.move('lastQa', 'Done');
  return t;
}

export async function openedPullRequest(options) {
  const t = await finishedProject(options);
  await poll(t);
  return t;
}

export async function inReview(options) {
  const t = await openedPullRequest(options);
  setPullRequest(t, 1, { checks: ['pass'] });
  await poll(t);
  return t;
}

// A ticket that the user adds under the Initiative.
export function addTicket(t, { column = 'Backlog', title = 'Count the clicks', description = '' } = {}) {
  const { id: projectId } = t.kan.project;
  const late = fake.state.addTask({ projectId, title, column, labels: ['type:story'], description });
  fake.state.addRelation(t.tasks.init.id, late.id, 'subtask');
  t.tasks.late = Object.assign(late, { projectId });
}

export function takeOutOfProject(t, key) {
  const { relations } = fake.state;
  relations.splice(relations.findIndex(({ targetTaskId }) => targetTaskId === t.tasks[key].id), 1);
}

// The other Initiative waits in Backlog.
export function moveToOtherProject(t, key) {
  takeOutOfProject(t, key);
  const { id: projectId } = t.kan.project;
  const other = fake.state.addTask({ projectId, title: 'Another project', column: 'Backlog', labels: ['type:initiative'] });
  fake.state.addRelation(other.id, t.tasks[key].id, 'subtask');
  return other.id;
}
