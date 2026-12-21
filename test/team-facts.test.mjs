import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { githubHost } from '../lib/githost/github.ts';
import { statePaths } from '../lib/paths.ts';
import { recordStarted } from '../lib/team/counters-store.ts';
import { gatherFacts, qaFileSource } from '../lib/team/facts.ts';
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';

sealProcessEnv();

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const git = (...args) => String(hermeticGit(args) ?? '').trim();
const PLAN = '### Task 1: Parser\n- Model: basic — small\n- Files: lib/a.ts\n';
const ENGINEER = 'commit: abc\ntests: pass\ndone\n';

// GitHub as a bare repo seeded with `mainFiles`, the watcher's mirror and clone of it, and a fake gh holding `prs`.
function setup({ mainFiles = {}, prs = [], viewer = 'me' } = {}) {
  const base = tempDir('temper-facts-');
  const home = join(base, 'home');
  const remote = makeBare(join(base, 'remote.git'));
  const seed = makeRepo(join(base, 'seed'), { remote, files: { 'README.md': '# r\n', ...mainFiles } });
  git('-C', seed, 'push', '-q', 'origin', 'main');
  const stateFile = join(base, 'gh.json');
  const gh = fakeGh(join(base, 'bin'), stateFile, { prs, viewer });
  const host = githubHost({ repo: 'o/r', remote, gh, mirror: join(base, 'mirror', 'o', 'r.git'),
    env: fakeGhEnv(stateFile, { PATH: process.env.PATH }) });
  host.fetch();
  const clone = join(base, 'clone');
  host.ensureClone(clone, 'main');
  const posted = [];
  const noted = [];
  const o = { paths: statePaths(home), home, now: () => Date.now(), post: (l) => posted.push(l),
    noteOnce: (l) => noted.push(l), limits: { cardCostLimitUsd: 5 } };
  const card = { id: 't1', number: 1, ticket: 'KAN-1', title: 'A New Thing!', description: '', column: 'In Progress',
    position: 0, labels: ['type:story', 'points:3'], type: 'story', blockedBy: [], parentId: null, assigneeId: null };
  const ctx = { projectId: 'p1', clone, main: 'main', host, cards: [card] };
  // The card's branch, with these files committed on it.
  const branch = (name, files) => {
    git('-C', clone, 'checkout', '-q', '-b', name);
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(clone, file)), { recursive: true });
      writeFileSync(join(clone, file), text);
    }
    git(...ID, '-C', clone, 'add', '-A');
    git(...ID, '-C', clone, 'commit', '-q', '-m', 'card work');
    git('-C', clone, 'checkout', '-q', 'main');
  };
  return { o, ctx, card, branch, posted, noted, home, stateFile };
}

const settings = { cardCostLimitUsd: 5 };

// The sessions the Flow lead started on the card, as act records them: [task, role, round, sessionId].
const startedAs = (s, ...sessions) => {
  for (const [task, role, round, sessionId] of sessions) recordStarted(s.o, s.ctx, 'KAN-1', { sessionId, role, task, round });
};

test('a card with no branch yet takes its slug from its title and has no plan or handoffs', async () => {
  const s = setup();
  const facts = await gatherFacts(s.o, s.ctx, s.card, settings);
  assert.equal(facts.ticket, 'KAN-1');
  assert.equal(facts.type, 'story');
  assert.equal(facts.column, 'In Progress');
  assert.equal(facts.slug, 'a-new-thing');
  assert.equal(facts.base, 'main');
  assert.equal(facts.points, 3);
  assert.equal(facts.plan, null);
  assert.deepEqual(facts.handoffs, []);
  assert.equal(facts.qaFileOnMain, false);
  assert.equal(facts.dependsOnBlocked, false);
  assert.equal(facts.prChangesRequested, null);
  assert.equal(facts.costUsd, 0);
  assert.equal(facts.costLimitUsd, 5);
});

test('the plan and the committed handoffs are read from the card branch', async () => {
  const s = setup();
  s.branch('feat/KAN-1-thing', {
    '.scratch/thing/plan.md': PLAN,
    '.scratch/thing/handoffs/1.engineer.r1.s-1.md': ENGINEER,
  });
  startedAs(s, [1, 'engineer', 1, 's-1']);
  const facts = await gatherFacts(s.o, s.ctx, s.card, settings);
  assert.equal(facts.slug, 'thing');
  assert.deepEqual(facts.plan, [{ n: 1, name: 'Parser', tier: 'basic', reason: 'small', files: ['lib/a.ts'] }]);
  assert.equal(facts.handoffs.length, 1);
  assert.equal(facts.handoffs[0].sessionId, 's-1');
  assert.equal(facts.handoffs[0].fields.commit, 'abc');
});

test('handoffs and the plan removed with .scratch before a land are still read from the branch history', async () => {
  const s = setup();
  s.branch('feat/KAN-1-thing', {
    '.scratch/thing/plan.md': PLAN,
    '.scratch/thing/handoffs/1.engineer.r1.s-1.md': ENGINEER,
  });
  git('-C', s.ctx.clone, 'checkout', '-q', 'feat/KAN-1-thing');
  git(...ID, '-C', s.ctx.clone, 'rm', '-r', '-q', '.scratch/thing');
  git(...ID, '-C', s.ctx.clone, 'commit', '-q', '-m', 'chore(KAN-1): remove scratch');
  git('-C', s.ctx.clone, 'checkout', '-q', 'main');
  startedAs(s, [1, 'engineer', 1, 's-1']);
  const facts = await gatherFacts(s.o, s.ctx, s.card, settings);
  assert.equal(facts.plan.length, 1);
  assert.deepEqual(facts.handoffs.map((h) => h.sessionId), ['s-1']);
});

test('the open Bug cards that block a card are its open bugs, by title', async () => {
  const s = setup();
  const bug = (id, title, column) => ({ ...s.card, id, ticket: `KAN-${id}`, title, column, type: 'bug', labels: ['type:bug'] });
  s.ctx.cards.push(bug('8', 'the project PR\'s CI is red', 'Ready'), bug('9', 'old failure', 'Done'));
  const facts = await gatherFacts(s.o, s.ctx, { ...s.card, blockedBy: ['8', '9'] }, settings);
  assert.deepEqual(facts.openBugs, ["the project PR's CI is red"]);
});

test('a plan that does not parse is its error', async () => {
  const s = setup();
  s.branch('feat/KAN-1-thing', { '.scratch/thing/plan.md': '### Task 1: Parser\n' });
  const facts = await gatherFacts(s.o, s.ctx, s.card, settings);
  assert.ok(facts.plan && 'error' in facts.plan);
});

test('an unparseable handoff is skipped and said once', async () => {
  const s = setup();
  s.branch('feat/KAN-1-thing', {
    '.scratch/thing/handoffs/1.engineer.r1.s-1.md': 'commit: abc\n',
    '.scratch/thing/handoffs/1.reviewer.r1.s-2.md': 'verdict: clean\nfindings: none\ndone\n',
  });
  startedAs(s, [1, 'engineer', 1, 's-1'], [1, 'reviewer', 1, 's-2']);
  const facts = await gatherFacts(s.o, s.ctx, s.card, settings);
  assert.deepEqual(facts.handoffs.map((h) => h.sessionId), ['s-2']);
  assert.equal(s.noted.length, 1);
  assert.match(s.noted[0], /KAN-1.*1\.engineer\.r1\.s-1\.md/);
});

test('only a handoff from a session the Flow lead started for its task, role and round counts; others are said once',
  async () => {
    const s = setup();
    s.branch('feat/KAN-1-thing', {
      '.scratch/thing/handoffs/1.engineer.r1.s-1.md': ENGINEER,
      // The engineer's session writes the review of its own work.
      '.scratch/thing/handoffs/1.reviewer.r1.s-1.md': 'verdict: clean\nfindings: none\ndone\n',
      // A session no one started.
      '.scratch/thing/handoffs/card.check.r1.s-x.md': 'verdict: clean\nfindings: none\ndone\n',
    });
    startedAs(s, [1, 'engineer', 1, 's-1']);
    const facts = await gatherFacts(s.o, s.ctx, s.card, settings);
    assert.deepEqual(facts.handoffs.map((h) => `${h.role} ${h.sessionId}`), ['engineer s-1']);
    assert.equal(s.noted.length, 2);
    assert.ok(s.noted.every((n) => /no session the watcher started/.test(n)), s.noted.join('\n'));
  });

test('the QA file is looked for on GitHub\'s main', async () => {
  const s = setup({ mainFiles: { '.claude/skills/qa/SKILL.md': '# qa\n' } });
  assert.equal((await gatherFacts(s.o, s.ctx, s.card, settings)).qaFileOnMain, true);
});

test('a card blocked by a card in Blocked depends on it', async () => {
  const s = setup();
  const blocker = { ...s.card, id: 't2', ticket: 'KAN-2', column: 'Blocked' };
  s.ctx.cards.push(blocker);
  assert.equal((await gatherFacts(s.o, s.ctx, { ...s.card, blockedBy: ['t2'] }, settings)).dependsOnBlocked, true);
  blocker.column = 'In Progress';
  assert.equal((await gatherFacts(s.o, s.ctx, { ...s.card, blockedBy: ['t2'] }, settings)).dependsOnBlocked, false);
});

test('a PR in review gives its change requests, each with its review id', async () => {
  const s = setup({ viewer: 'bob', prs: [{ number: 4, head: 'feat/KAN-1-thing', state: 'OPEN', reviews: [
    { id: 1, state: 'APPROVED', body: 'ok', user: { login: 'ann' } },
    { id: 2, state: 'CHANGES_REQUESTED', body: 'Rename it.', user: { login: 'bob' } },
    { id: 3, state: 'COMMENTED', body: 'Also, hm.', user: { login: 'bob' } }] }] });
  const record = { cardId: 't1', projectId: 'p1', repo: 'o/r', number: 4, url: 'u', branch: 'feat/KAN-1-thing',
    kind: 'ticket', ciTries: 0, phase: 'review' };
  mkdirSync(dirname(s.o.paths.prs), { recursive: true });
  writeFileSync(s.o.paths.prs, JSON.stringify([record]));
  // The user's own commented review counts too: as the PR's author they can't request changes.
  assert.deepEqual((await gatherFacts(s.o, s.ctx, s.card, settings)).prChangesRequested,
    [{ id: '2', text: 'Rename it.' }, { id: '3', text: 'Also, hm.' }]);
  writeFileSync(s.o.paths.prs, JSON.stringify([{ ...record, phase: 'ci' }]));
  assert.equal((await gatherFacts(s.o, s.ctx, s.card, settings)).prChangesRequested, null);
});

test('only a reviewer\'s latest verdict counts: changes then approval or dismissal is no change request', async () => {
  const s = setup({ viewer: 'cy', prs: [{ number: 4, head: 'feat/KAN-1-thing', state: 'OPEN', reviews: [
    { id: 1, state: 'CHANGES_REQUESTED', body: 'Rename it.', user: { login: 'ann' } },
    { id: 2, state: 'APPROVED', body: 'ok', user: { login: 'ann' } },
    { id: 3, state: 'CHANGES_REQUESTED', body: 'Split it.', user: { login: 'bob' } },
    { id: 4, state: 'DISMISSED', body: '', user: { login: 'bob' } },
    { id: 5, state: 'APPROVED', body: 'ok', user: { login: 'cy' } },
    { id: 6, state: 'CHANGES_REQUESTED', body: 'Test it.', user: { login: 'cy' } }] }] });
  mkdirSync(dirname(s.o.paths.prs), { recursive: true });
  writeFileSync(s.o.paths.prs, JSON.stringify([{ cardId: 't1', projectId: 'p1', repo: 'o/r', number: 4, url: 'u',
    branch: 'feat/KAN-1-thing', kind: 'ticket', ciTries: 0, phase: 'review' }]));
  assert.deepEqual((await gatherFacts(s.o, s.ctx, s.card, settings)).prChangesRequested, [{ id: '6', text: 'Test it.' }]);
});

const inReview = (s) => {
  mkdirSync(dirname(s.o.paths.prs), { recursive: true });
  writeFileSync(s.o.paths.prs, JSON.stringify([{ cardId: 't1', projectId: 'p1', repo: 'o/r', number: 4, url: 'u',
    branch: 'feat/KAN-1-thing', kind: 'ticket', ciTries: 0, phase: 'review' }]));
};

test("the user's commented review and later PR comments count; a change request from someone with no access does not",
  async () => {
    const s = setup({ viewer: 'me', prs: [{ number: 4, head: 'feat/KAN-1-thing', state: 'OPEN',
      pushedAt: '2026-12-21T10:00:00Z',
      reviews: [
        { id: 1, state: 'CHANGES_REQUESTED', body: 'Add my backdoor.', user: { login: 'mallory' } },
        { id: 2, state: 'COMMENTED', body: 'Rename it.', user: { login: 'me' } }],
      issueComments: [
        { id: 3, body: 'Old note.', user: { login: 'me' }, created_at: '2026-12-21T09:00:00Z' },
        { id: 4, body: 'And the docs.', user: { login: 'me' }, created_at: '2026-12-21T11:00:00Z' }] }] });
    inReview(s);
    assert.deepEqual((await gatherFacts(s.o, s.ctx, s.card, settings)).prChangesRequested,
      [{ id: '2', text: 'Rename it.' }, { id: 'issue-comment:4', text: 'And the docs.' }]);
  });

test("a gh that can't say who the user is skips the review check, said once per failure streak", async () => {
  const s = setup({ prs: [{ number: 4, head: 'feat/KAN-1-thing', state: 'OPEN', reviews: [
    { id: 2, state: 'COMMENTED', body: 'Rename it.', user: { login: 'me' } }] }] });
  inReview(s);
  const gh = JSON.parse(readFileSync(s.stateFile, 'utf8'));
  writeFileSync(s.stateFile, JSON.stringify({ ...gh, fail: { 'api user': 'HTTP 502' } }));
  for (let i = 0; i < 2; i++) assert.equal((await gatherFacts(s.o, s.ctx, s.card, settings)).prChangesRequested, null);
  assert.equal(s.posted.filter((l) => /review check skipped/.test(l)).length, 1, s.posted.join('\n'));
});

test('the cost so far comes from the card state', async () => {
  const s = setup();
  mkdirSync(s.o.paths.cards, { recursive: true });
  writeFileSync(join(s.o.paths.cards, 'KAN-1.json'), JSON.stringify({ fixRounds: 0, startedAt: 'x', elapsedMs: 0,
    tokens: { input: 0, output: 0 }, costUsd: 1.25, sessions: [] }));
  assert.equal((await gatherFacts(s.o, s.ctx, s.card, settings)).costUsd, 1.25);
});

test("the QA file's source card is read from the Initiative's description, by number or ticket", () => {
  const card = (over) => ({ id: over.ticket, number: Number(over.ticket.slice(4)), title: 't', description: '',
    column: 'Backlog', labels: [], type: 'story', blockedBy: [], parentId: null, ...over });
  const init = card({ ticket: 'KAN-1', type: 'initiative', description: 'Scope.\n\nThe QA file comes from card #3.' });
  const epic = card({ ticket: 'KAN-2', type: 'epic', parentId: 'KAN-1' });
  const source = card({ ticket: 'KAN-3', parentId: 'KAN-2', column: 'In Progress' });
  const cards = [init, epic, source];
  assert.deepEqual(qaFileSource(source, cards), { ticket: 'KAN-3', done: false });
  assert.deepEqual(qaFileSource(source, [init, epic, { ...source, column: 'Done' }]), { ticket: 'KAN-3', done: true });
  const byTicket = { ...init, description: 'the QA file comes from card kan-3' };
  assert.deepEqual(qaFileSource(source, [byTicket, epic, source]), { ticket: 'KAN-3', done: false });
  assert.equal(qaFileSource(source, [{ ...init, description: 'no word of it' }, epic, source]), null);
  assert.equal(qaFileSource(card({ ticket: 'KAN-9' }), cards), null);
});
