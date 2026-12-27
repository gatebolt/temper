import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { branchReports } from '../lib/team/branch-reports.ts';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { designPath, handoffPathFor, planPath } from '../lib/team/core/card-files.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { cardRepo, commitFiles, git } from './helpers/card-repo.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';

const ARCHITECT = { task: 'card', role: 'architect', round: 1, sessionId: 'a1' };
const TECH_LEAD = { task: 'card', role: 'tech-lead', round: 1, sessionId: 'b2' };
const ENGINEER = { task: 1, role: 'engineer', round: 1, sessionId: 'c3' };

before(sealProcessEnv);

function cardOnBranch() {
  const repo = cardRepo();
  const names = cardNames({ ticket: 'KAN-12', title: 'Export csv' });
  const worktree = makeWorktree(repo.ctx, names);
  const { slug } = names;
  const commit = (files) => commitFiles(worktree.path, files);
  const report = (name, text) => commit({ [handoffPathFor({ slug, ...name })]: text });
  return { ...repo, worktree, slug, commit, report, read: () => branchReports(worktree, slug) };
}

test('the reports are those of the whole history, in the order of their commits, each once', () => {
  const { worktree, slug, commit, report, read } = cardOnBranch();
  const designed = report(ARCHITECT, 'the design is there');
  const planned = report(TECH_LEAD, 'the plan is there');
  commit({ [`.scratch/${slug}/handoffs/old/${handoffName(ENGINEER)}`]: 'a copy elsewhere' });
  worktree.clearScratch();
  commit({ [handoffPathFor({ slug, ...ARCHITECT })]: 'back again', [`.scratch/${slug}/handoffs/notes.md`]: 'none' });
  const built = report(ENGINEER, 'the code is there');
  assert.deepEqual(read().all(), [
    { name: ARCHITECT, commit: designed },
    { name: TECH_LEAD, commit: planned },
    { name: ENGINEER, commit: built },
  ]);
});

test('a report, the plan and the design are read as they were last there, up to a commit', () => {
  const { worktree, slug, commit, report, read } = cardOnBranch();
  const start = worktree.head();
  commit({ [planPath(slug)]: 'first plan', [designPath(slug)]: 'the design' });
  const planned = report(TECH_LEAD, 'the plan is there');
  worktree.clearScratch();
  const cleared = worktree.head();
  commit({ [planPath(slug)]: 'second plan' });
  const { report: reportAt, plan, design, tip } = read();
  assert.equal(reportAt(TECH_LEAD, cleared), 'the plan is there');
  assert.equal(reportAt(ENGINEER, cleared), null);
  assert.equal(design(cleared), 'the design');
  assert.deepEqual([start, planned, cleared, tip].map(plan), [null, 'first plan', 'first plan', 'second plan']);
});

test('a commit is found by its first characters, and only when the branch has it', () => {
  const { worktree, clone, commit, read } = cardOnBranch();
  const base = worktree.head();
  const mine = commit({ 'a.txt': 'a\n' });
  const onlyInClone = commitFiles(clone, { 'b.txt': 'b\n' });
  const { fullCommit, base: main, tip } = read();
  assert.deepEqual([main, tip], [base, mine]);
  assert.deepEqual([mine, base].map((sha) => fullCommit(sha.slice(0, 12))), [mine, base]);
  assert.equal(fullCommit(onlyInClone.slice(0, 12)), null);
});

test('the files since a commit are those of the card, without what main brought and without .scratch/', () => {
  const { worktree, commit, pushFiles, read, slug } = cardOnBranch();
  commit({ 'before.txt': 'b\n' });
  const since = worktree.head();
  commit({ 'mine.txt': 'm\n', [planPath(slug)]: 'the plan' });
  const newMain = pushFiles({ 'theirs.txt': 't\n' });
  worktree.mergeBase();
  const { base, tip, filesSince } = read();
  assert.equal(base, newMain);
  assert.deepEqual(filesSince(since), ['mine.txt']);
  assert.deepEqual(filesSince(tip), []);
});
