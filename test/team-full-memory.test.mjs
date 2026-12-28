import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { withTrailers } from '../lib/conventional.ts';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { lookAtMemory, NOTHING_SEEN } from '../lib/team/full-memory.ts';
import { claimed, count } from './helpers/build-checks.mjs';
import { closeBuildRigs, COST, GOOD_WORK, HANG, openBuildRigs, teamScript } from './helpers/build-rig.mjs';
import { cardRepo, commitFiles } from './helpers/card-repo.mjs';
import { session } from './helpers/fix-sessions.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';
import { logOf, stateOfCard } from './helpers/quiet-role.mjs';

const CODE = 'lib/export.ts';
const FULL = { tokensBefore: 210_000 };
const ENGINEER = { role: 'engineer', task: 1, round: 1 };
const ARCHITECT = { role: 'architect', task: 'card', round: 1 };
const FRESH_BEFORE = { kind: 'memory-full', worker: ARCHITECT, next: 'fresh' };

before(openBuildRigs);
after(closeBuildRigs);
beforeEach(sealProcessEnv);

function atWork(worker = ENGINEER, { events = [], signal } = {}) {
  const { base, ctx } = cardRepo({ files: { [CODE]: 'export {};\n' } });
  const names = cardNames({ ticket: 'KAN-12', title: 'Export csv' });
  const worktree = makeWorktree(ctx, names);
  const startCommit = worktree.head();
  const posts = [];
  const o = { post: (line) => posts.push(line), now: () => 7, secrets: () => [], signal };
  const soFar = events.map((event) => ({ ...event, tip: startCommit }));
  const build = {
    o, card: { ticket: 'KAN-12' }, onTeam: { slug: names.slug }, progress: { plan: null, events: soFar }, worktree,
    seenMemory: NOTHING_SEEN,
  };
  const look = (compactions, state = 'running') => {
    const session = { poll: () => ({ state, stoppedByWatcher: false, context: { compactions } }) };
    const step = lookAtMemory(build, { kind: 'running', round: { step: worker, startCommit, failedTries: [] }, session, full: null });
    if (step !== null) build.seenMemory = step.seen;
    return step?.full ?? null;
  };
  return { base, worktree, posts, look };
}

test('a full memory is looked at once, and says how much it held', () => {
  const { look, posts } = atWork();
  assert.equal(look([]), null);
  assert.deepEqual(look([FULL]), { at: 7, tokens: 210_000, did: 'split' });
  assert.equal(look([FULL]), null);
  assert.deepEqual(posts, ['KAN-12 watch: note — the memory of the Engineer (task 1) was full, at 210000 tokens: split']);
});

test('two full memories between two looks are one, with the size of the newest', () => {
  const { look, posts } = atWork();
  assert.deepEqual(look([FULL, { tokensBefore: null }]), { at: 7, tokens: null, did: 'split' });
  assert.equal(look([FULL, FULL]), null);
  assert.match(posts.join('\n'), /was full, at an unknown size: split$/);
});

test('it is not looked at once the role has ended, or when temper stops', () => {
  assert.equal(atWork().look([FULL], 'ended'), null);
  assert.equal(atWork(ENGINEER, { signal: AbortSignal.abort() }).look([FULL]), null);
});

test('later in a session, only a new commit or other files let the role carry on', () => {
  const { look, worktree } = atWork(ARCHITECT, { events: [FRESH_BEFORE] });
  assert.equal(look([FULL]).did, 'carry-on');
  commitFiles(worktree.path, { [CODE]: 'one\n' }, withTrailers('feat: work', { card: 'KAN-12', sessions: ['s'] }));
  assert.equal(look([FULL, FULL]).did, 'carry-on');
  assert.equal(look([FULL, FULL, FULL]).did, 'ask-user');
});

test('work that can not be read counts as new, now and the next time', () => {
  const { look, worktree, posts } = atWork(ARCHITECT, { events: [FRESH_BEFORE] });
  assert.equal(look([FULL]).did, 'carry-on');
  rmSync(join(worktree.path, '.git'));
  assert.equal(look([FULL, FULL]).did, 'carry-on');
  assert.equal(look([FULL, FULL, FULL]).did, 'carry-on');
  assert.match(posts.join('\n'), /note — temper could not tell what the Architect has done so far: /);
});

test('a report counts, and its cost once, though temper meets an error right after it stopped the full Engineer', async () => {
  const t = await claimed();
  const reportsAndFillsUp = [...session(...GOOD_WORK['engineer 1']), { compact: 210_000 }, HANG];
  t.script(teamScript('KAN-1', { work: { 'engineer 1': reportsAndFillsUp } }));
  const { post } = t.o;
  let isRefused = false;
  t.o.post = (line) => {
    if (!isRefused && line.includes('role ended — the Engineer')) {
      isRefused = true;
      throw new Error('ENOSPC: no space left on device');
    }
    post(line);
  };
  await t.finish();
  assert.equal(isRefused, true);
  assert.match(t.needsYou()[0], /ENOSPC/);
  assert.match(t.comment('PROGRESS'), /- engineer, task 1, round 1: passed, /);
  assert.doesNotMatch(t.comment('PROGRESS'), /memory full/);
  assert.match(t.comment('REPORTS'), /^exit: signal SIGTERM, stopped by temper after its report, as its memory was full$/m);
  assert.match(t.comment('FULL MEMORY'), /^temper did: nothing, as the role had ended\nresult: the Engineer finished$/m);
  assert.equal(count(logOf(t), 'role ended — the Engineer'), 1);
  assert.equal(stateOfCard(t).costUsd, 3 * COST);
  const { sessions } = t.o.paths;
  assert.equal(readFileSync(sessions, 'utf8').trim().split('\n').length, 3);
});
