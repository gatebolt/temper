import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { prStore } from '../lib/prs.ts';
import { bash, BRANCH, commit, FAILS, FOLLOWS_PROJECT, GATE, GOOD_WORK, HANG, report, teamScript, writeFile } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { filesAt, inColumn, pullRequests, rolesThatRan, roleStarted, stopWatchers, TEAM, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { fake, git, lastQaCard, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const PROJECT = 'project/KAN-2-ship-it';
const INITIATIVE = { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['designed'] };
const SECOND_BRANCH = 'feat/KAN-3-import-csv';
const NOTES = 'notes.txt';
const LEAVES_WORK = [writeFile(NOTES, 'half done'), commit(NOTES), HANG];

afterEach(stopWatchers);

const remoteOf = (t, repo = 'o/app') => t.repos[repo].remote;
const inRemote = (t, ...args) => git(['--git-dir', remoteOf(t), ...args]);
const baseCommit = (t, branch) => inRemote(t, 'merge-base', branch, PROJECT);
// As the roles are told to compare.
const changedOn = (t, branch) =>
  inRemote(t, 'diff', '--name-only', `${PROJECT}...${branch}`, '--', '.', ':(exclude).scratch').split('\n');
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

test("a ticket that waits for another has that one's work and main's, and only its own is in the comparison", async () => {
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
  assert.deepEqual(['lib/export/csv.ts', 'main-only.txt'].map((file) => files.includes(file)), [true, true]);
  assert.deepEqual(changedOn(t, SECOND_BRANCH), [NOTES]);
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
  const newest = () => t.onRemote(`refs/heads/${PROJECT}`);
  await waitFor(() => newest() !== tip && baseCommit(t, BRANCH) === newest(), 'the newest project branch in the ticket');
  const files = filesAt(t, BRANCH);
  assert.deepEqual(['project.txt', 'main-only.txt'].map((file) => files.includes(file)), [true, true]);
  assert.deepEqual(changedOn(t, BRANCH), [NOTES]);
  assert.deepEqual(drafts(t), [{ head: BRANCH, base: PROJECT }]);
  assert.equal(recordOf(t).base, PROJECT);
});

test('a project branch that GitHub declines Blocks the ticket, and the other board goes on', async () => {
  const t = await projectSetup({ other: [story({ key: 'elsewhere' })], script: { 'APP-1 architect card': [HANG] } });
  const declines = '#!/bin/sh\ngrep -q refs/heads/project/ || exit 0\necho "error: GH013: a rule" >&2\nexit 1\n';
  fakeBin(join(remoteOf(t), 'hooks'), 'pre-receive', declines);
  watch(t);
  await inColumn(t, 'Blocked');
  await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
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
  await waitFor(() => t.needsYou('spike').length === 1, 'NEEDS YOU');
  assert.match(t.needsYou('spike')[0], /This card is a Spike/);
  assert.equal(projectBranches(t), '');
});

describe('a ticket that temper leaves to the user is finished on the project branch', { concurrency: 1 }, () => {
  const ON_PROJECT = `If there is no open pull request, open one into ${PROJECT}\n`;
  const NOTES_OUT = `git fetch origin ${PROJECT} && git restore `;
  const isTold = (t, count) => waitFor(() => t.needsYou('s').length === count, `NEEDS YOU ${count}`);
  function assertOnProject(t, reason) {
    const needsYou = t.needsYou('s').at(-1);
    assert.match(needsYou, reason);
    assert.ok(needsYou.includes(ON_PROJECT) && needsYou.includes(NOTES_OUT), needsYou);
  }
  async function stoppedTicket(work) {
    const t = await projectSetup({ script: teamScript('KAN-1', { work }) });
    const watcher = watch(t);
    await isTold(t, 1);
    await watcher.stop();
    t.opts = { ...t.opts };
    return t;
  }
  function takeProgressOff(t) {
    const { comments } = fake.state;
    comments.splice(comments.findIndex(({ taskId, content }) => taskId === t.tasks.s.id && content.includes('**PROGRESS**')), 1);
  }
  function deleteBranchEverywhere(t) {
    const clone = t.clone();
    git(['-C', clone, 'worktree', 'remove', '--force', join(clone, '.claude', 'worktrees', 'kan-1-export-csv')]);
    git(['-C', clone, 'branch', '-D', BRANCH]);
    if (t.onRemote(BRANCH) !== null) inRemote(t, 'update-ref', '-d', `refs/heads/${BRANCH}`);
    writeFileSync(join(t.state, 'prs.json'), '[]');
    t.setGh({ prs: [] });
  }

  test('when it has a branch from earlier work', async () => {
    const t = await projectSetup();
    push(t, { 'mine.txt': 'mine\n' }, 'main', 'feat/KAN-1-mine');
    watch(t);
    await isTold(t, 1);
    assertOnProject(t, /already has the branch feat\/KAN-1-mine/);
  });

  test("when its branch is gone, with the team's work", async () => {
    const t = await stoppedTicket({ 'tech-lead card': [FAILS] });
    deleteBranchEverywhere(t);
    await t.move('s', 'Ready');
    watch(t);
    await isTold(t, 2);
    assertOnProject(t, /is gone, and the team's work with it/);
  });

  test('when it is answered, and there is nothing to go on from', async () => {
    const t = await stoppedTicket({ 'architect card': session(asksUser('architect')) });
    deleteBranchEverywhere(t);
    takeProgressOff(t);
    await t.say('s', 'Answer: all of them');
    watch(t);
    await isTold(t, 2);
    assertOnProject(t, /no work of the team to go on from/);
  });

  test('when its steps cannot be proven', async () => {
    const report = '.scratch/kan-1-export-csv/handoffs/lost.md';
    const work = [writeFile(NOTES, 'half done'), writeFile(report, 'x'), commit(NOTES, report), FAILS];
    const t = await stoppedTicket({ 'architect card': work });
    takeProgressOff(t);
    rmSync(join(t.state, 'cards', 'KAN-1.story.json'));
    await t.move('s', 'Ready');
    watch(t);
    await isTold(t, 2);
    assertOnProject(t, /temper could not go on with the card: the branch has code, but no step/);
  });
});

describe("a ticket of a project that has a design", { concurrency: 1 }, () => {
  const DESIGN = '.scratch/kan-2-ship-it/design.md';
  const DESIGN_TEXT = 'People are kept in one file.\n';
  const DESIGNS = [...GOOD_WORK['architect card'].slice(0, -1), report(FOLLOWS_PROJECT)];
  const toldTo = (t) => rolesThatRan(t).filter((_, i) => t.prompts()[i].includes(`The project's design is at \`${DESIGN}\`.`));
  async function ticketOf(work, files = { [DESIGN]: DESIGN_TEXT }) {
    const t = await projectSetup({ script: teamScript('KAN-1', { work }) });
    push(t, { 'project.txt': 'of the project\n', ...files }, 'main', PROJECT);
    return t;
  }
  async function restarted(t, watcher) {
    await watcher.stop();
    t.opts = { ...t.opts };
    await t.move('s', 'Ready');
    watch(t);
  }

  test("is built by it: a change of it is refused once, and the pull request doesn't show it", async () => {
    const changesIt = session(...DESIGNS.slice(0, -1), writeFile(DESIGN, 'People are kept in memory.'), commit(DESIGN), DESIGNS.at(-1));
    const putsItBack = session(bash(`git checkout -q origin/${PROJECT} -- ${DESIGN} && git commit -qm 'docs: put it back'`), DESIGNS.at(-1));
    const t = await ticketOf({ 'architect card': [changesIt, putsItBack] });
    watch(t);
    await waitFor(() => recordOf(t)?.phase === 'ci', 'the ticket to land');
    assert.deepEqual(rolesThatRan(t), ['architect card', ...TEAM]);
    assert.deepEqual(toldTo(t), ['architect card', 'architect card', 'tech-lead card', 'check card']);
    assert.match(t.comment('s', 'NOTES'), /it changed, but a ticket leaves the project's design as it is/);
    assert.equal(inRemote(t, 'show', `${BRANCH}:${DESIGN}`), DESIGN_TEXT.trim());
    assert.doesNotMatch(inRemote(t, 'diff', '--name-only', `${PROJECT}...${BRANCH}`), /\.scratch/);
  });

  test('hears of it once the project branch is merged in, when it started before', async () => {
    const t = await ticketOf({ 'check card': [HANG] }, {});
    watch(t);
    await roleStarted(t, 'tech-lead card');
    push(t, { [DESIGN]: DESIGN_TEXT }, PROJECT);
    await roleStarted(t, 'check card');
    assert.deepEqual(toldTo(t), ['check card']);
  });

  test('hears of it after a restart in the middle of its first step', async () => {
    const t = await ticketOf({ 'architect card': LEAVES_WORK }, {});
    const watcher = watch(t);
    await draftOpened(t);
    push(t, { [DESIGN]: DESIGN_TEXT }, PROJECT);
    await restarted(t, watcher);
    await waitFor(() => rolesThatRan(t).length === 2, 'the Architect to go on');
    assert.deepEqual(toldTo(t), ['architect card']);
  });

  test('still knows it after a restart later on', async () => {
    const t = await ticketOf({ 'architect card': session(...DESIGNS), 'tech-lead card': [HANG] });
    const watcher = watch(t);
    await roleStarted(t, 'tech-lead card');
    await restarted(t, watcher);
    await waitFor(() => rolesThatRan(t).length === 3, 'the Tech lead to go on');
    assert.deepEqual(toldTo(t), ['architect card', 'tech-lead card', 'tech-lead card']);
  });
});
