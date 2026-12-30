import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { prStore } from '../lib/prs.ts';
import { BRANCH, commit, GATE, HANG, teamScript, writeFile } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { filesAt, inColumn, pullRequests, rolesThatRan, roleStarted, stopWatchers, TEAM, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { git, lastQaCard, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const PROJECT = 'project/KAN-2-ship-it';
const INITIATIVE = { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['designed'] };
const SECOND_BRANCH = 'feat/KAN-3-import-csv';
const NOTES = 'notes.txt';
const LEAVES_WORK = [writeFile(NOTES, 'half done'), commit(NOTES), HANG];

afterEach(stopWatchers);

const remoteOf = (t, repo = 'o/app') => t.repos[repo].remote;
const inRemote = (t, ...args) => git(['--git-dir', remoteOf(t), ...args]);
const baseCommit = (t, branch) => inRemote(t, 'merge-base', branch, PROJECT);
const projectBranches = (t) => inRemote(t, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/project/');
const recordOf = (t, key = 's') => prStore(join(t.state, 'prs.json')).get(t.tasks[key].id);
const drafts = (t) => pullRequests(t).map(({ head, base }) => ({ head, base }));

function push(t, files, from, to = from) {
  const { seed } = t.repos['o/app'];
  git(['-C', seed, 'fetch', '-q', 'origin']);
  git(['-C', seed, 'checkout', '-q', '--detach', `origin/${from}`]);
  const sha = commitFiles(seed, files);
  git(['-C', seed, 'push', '-q', 'origin', `HEAD:refs/heads/${to}`]);
  return sha;
}

const projectSetup = ({ cards = [], tickets = ['s'], ...options } = {}) =>
  setup({ cards: [story({ parent: 'init' }), INITIATIVE, ...cards, lastQaCard(tickets)], gates: GATE, ...options });
const architectLeavesWork = () => teamScript('KAN-1', { work: { 'architect card': LEAVES_WORK } });
const draftOpened = (t) => waitFor(() => pullRequests(t).length === 1, 'the draft to be opened');

test('a ticket of a project is branched from the project branch, and its draft opens against it', async () => {
  const t = await projectSetup({ script: architectLeavesWork() });
  const tip = push(t, { 'project.txt': 'of the project\n' }, 'main', PROJECT);
  watch(t);
  await draftOpened(t);
  assert.equal(baseCommit(t, BRANCH), tip);
  assert.deepEqual(drafts(t), [{ head: BRANCH, base: PROJECT }]);
  const { kind, base, phase } = recordOf(t);
  assert.deepEqual({ kind, base, phase }, { kind: 'project-ticket', base: PROJECT, phase: 'building' });
});

test("a ticket that waits for another has that one's work, and main is not in the comparison", async () => {
  const second = story({ key: 'second', title: 'Import csv', parent: 'init', blockedBy: ['s'] });
  const t = await projectSetup({
    cards: [second],
    tickets: ['s', 'second'],
    mergesOnGithub: true,
    script: { ...teamScript('KAN-1'), 'KAN-3 architect card': LEAVES_WORK },
  });
  watch(t);
  await waitFor(() => projectBranches(t) === PROJECT, 'the project branch');
  push(t, { 'main-only.txt': 'of main\n' }, 'main');
  await waitFor(() => recordOf(t)?.phase === 'ci', 'the first ticket to land');
  t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, checks: ['pass'] })) });
  await inColumn(t, 'Done');
  await waitFor(() => pullRequests(t).some(({ head }) => head === SECOND_BRANCH), 'the second draft');
  assert.deepEqual(rolesThatRan(t), [...TEAM, 'architect card']);
  assert.equal(baseCommit(t, SECOND_BRANCH), t.onRemote(`refs/heads/${PROJECT}`));
  const files = filesAt(t, SECOND_BRANCH);
  assert.deepEqual(['lib/export/csv.ts', 'main-only.txt'].map((file) => files.includes(file)), [true, false]);
  assert.match(t.prompts().at(-1), /The card's branch lands on `project\/KAN-2-ship-it`\./);
});

test('the gates and the install line are read from the project branch', async () => {
  const gate = 'node --print "1"';
  const t = await projectSetup({ script: teamScript('KAN-1', { gate, work: { 'check card': [HANG] } }) });
  const temperMd = `- Install: echo installed > installed.txt\n- Gates: ${gate}\n`;
  push(t, { '.claude/temper.md': temperMd, '.gitignore': 'installed.txt\n' }, 'main', PROJECT);
  watch(t);
  await roleStarted(t, 'check card');
  const given = t.prompts().at(-1);
  assert.deepEqual([gate, GATE].map((one) => given.includes(one)), [true, false], given);
  assert.match(t.comment('s', 'STATUS'), /temper installed the packages/);
});

test('a ticket of a project goes on after a restart, on the same base', async () => {
  const t = await projectSetup({ script: architectLeavesWork() });
  const watcher = watch(t);
  await draftOpened(t);
  await watcher.stop();
  assert.equal(t.columnNow('s'), 'Blocked');
  push(t, { 'main-only.txt': 'of main\n' }, 'main');
  const tip = push(t, { 'project.txt': 'of the project\n' }, PROJECT);
  t.opts = { ...t.opts };
  await t.move('s', 'Ready');
  watch(t);
  await waitFor(() => rolesThatRan(t).length === 2, 'the Architect to go on');
  await waitFor(() => baseCommit(t, BRANCH) === tip, 'the newest project branch in the ticket');
  assert.equal(filesAt(t, BRANCH).includes('main-only.txt'), false);
  assert.deepEqual(drafts(t), [{ head: BRANCH, base: PROJECT }]);
  assert.equal(recordOf(t).base, PROJECT);
});

test('a project branch that GitHub declines Blocks the ticket, and the other board goes on', async () => {
  const t = await projectSetup({ other: [story({ key: 'elsewhere' })], script: { 'APP-1 architect card': [HANG] } });
  const declines = '#!/bin/sh\ngrep -q refs/heads/project/ || exit 0\necho "error: GH013: a rule" >&2\nexit 1\n';
  fakeBin(join(remoteOf(t), 'hooks'), 'pre-receive', declines);
  watch(t);
  await inColumn(t, 'Blocked');
  assert.match(t.needsYou('s')[0], /GH013: a rule/);
  await waitFor(() => sessionTickets(t).includes('APP-1'), 'the card on the other board to be built');
  assert.deepEqual([projectBranches(t), t.columnNow('elsewhere')], ['', 'In Progress']);
});

test('a Spike in an Initiative is refused before a project branch is made', async () => {
  const t = await projectSetup({ cards: [{ key: 'spike', type: 'spike', parent: 'init', position: -1 }], tickets: ['s', 'spike'] });
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, '{}');
  await t.move('s', 'Backlog');
  watch(t);
  await inColumn(t, 'Blocked', 'spike');
  assert.match(t.needsYou('spike')[0], /This card is a Spike/);
  assert.equal(projectBranches(t), '');
});
