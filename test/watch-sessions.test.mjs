// Kept behaviour of the old single card session, ported to role sessions: resuming after a restart or an answer,
// what a session leaves on its card (its record, with no secret), and its time entry.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fakeBin } from './helpers/fake-bin.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { runCycle, runWatcher } from '../lib/watch.ts';
import { BOT_PASSWORD, ID, PLAN, TOKEN, blockedPr, botKeys, count, entriesOf, fake, git, gunzipped, roles, settle, setup, team }
  from './helpers/watch-setup.mjs';

const LEAD = '/temper:role-tech-lead KAN-1 task=card round=1';
const ENGINEER = '/temper:role-engineer KAN-1 task=1 round=1';

const sessionIdOf = (call) => call.argv[call.argv.indexOf('--session-id') + 1];
const keptTranscript = (t, id) => join(t.state, 'transcripts', 'KAN-1', `${id}.jsonl`);
const leadComment = (t) => t.comments('s').find((c) => c.startsWith('🔧 temper: **tech-lead** '));
const transcriptLine = (t) => leadComment(t)?.split('\n').find((l) => l.startsWith('Transcript: '));

// The card's branch in the watcher's clone, with the tech lead's plan and handoff committed on it.
function seedPlanned(t, branch = 'feat/KAN-1-s') {
  const dir = join(t.base, 'seeded');
  git(['-C', t.clone(), 'worktree', 'add', '-q', '-b', branch, dir, 'origin/main']);
  const scratch = join(dir, '.scratch', branch.split('KAN-1-')[1]);
  mkdirSync(join(scratch, 'handoffs'), { recursive: true });
  writeFileSync(join(scratch, 'plan.md'), PLAN);
  writeFileSync(join(scratch, 'handoffs', 'card.tech-lead.r1.s-0.md'), 'points: 2\nplan: plan.md\ndone\n');
  git([...ID, '-C', dir, 'add', '-A']);
  git([...ID, '-C', dir, 'commit', '-q', '--no-verify', '-m', 'chore(KAN-1): tech-lead handoff']);
  git(['-C', t.clone(), 'worktree', 'remove', '--force', dir]);
  // As the Flow lead records the sessions it starts: only their handoffs count.
  const file = join(t.state, 'boards', `${t.tasks.s.projectId}.json`);
  const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...state,
    started: { 'KAN-1': [{ sessionId: 's-0', role: 'tech-lead', task: 'card', round: 1 }] } }));
}

test('a role session resumes from committed handoffs after a restart', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: team({ 'KAN-1:engineer@1': [{ sleep: 30_000 }] }) });
  const controller = new AbortController();
  const running = runWatcher({ ...t.opts, signal: controller.signal });
  await waitFor(() => roles(t).includes(ENGINEER), 'the engineer');
  controller.abort();
  await running;
  assert.equal(await t.column('s'), 'In Progress');
  // A new watcher: a fresh options object, so nothing is remembered in memory.
  await settle({ ...t.opts });
  assert.deepEqual(roles(t).slice(0, 3), [LEAD, ENGINEER, ENGINEER]);
  assert.equal(t.ghState().prs.length, 1);
});

test('a card answered from Blocked back to Ready resumes from its branch', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: team() });
  assert.equal(await runCycle(t.opts), 'idle');
  seedPlanned(t);
  await t.move('s', 'Ready');
  await settle(t.opts);
  assert.equal(roles(t)[0], ENGINEER, 'the plan on the branch stands: no tech lead again');
  assert.equal(t.ghState().prs.length, 1);
});

test('a card whose PR upkeep left to the user resumes once the user moves it out of Blocked to In Progress',
  async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: team(),
    upkeep: async () => 'skipped' });
  blockedPr(t, 's');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 1, costUsd: 1, blocked: true,
    tokens: { input: 0, output: 0 } }));
  assert.equal(await runCycle(t.opts), 'idle');
  seedPlanned(t);
  await t.move('s', 'In Progress');
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the engineer');
  assert.deepEqual(roles(t), [ENGINEER]);
  assert.equal(JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0].phase, 'fixing');
  await settle(t.opts);
});

test('a card whose PR was left to the user, answered to Ready and cut short by a restart, is resumed', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], upkeep: async () => 'skipped',
    script: team({ 'KAN-1:tech-lead@1': [{ emit: 'build: task 1/1 — go' }, { sleep: 30_000 }] }) });
  blockedPr(t, 's');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, blocked: true,
    tokens: { input: 0, output: 0 } }));
  await t.move('s', 'Ready');
  const controller = new AbortController();
  const first = runWatcher({ ...t.opts, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the tech lead');
  controller.abort();
  await first;
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(await runCycle({ ...t.opts }), 'ran');
  await waitFor(() => t.calls().length === 2, 'the next watcher\'s tech lead');
  assert.deepEqual(roles(t), [LEAD, LEAD]);
});

test('no uploaded transcript contains a key, the bot password or the GitHub token', async () => {
  const fromGh = 'gho_FROM-GH-AUTH-555';
  const fromEnv = 'ghp_FROM-ENV-444';
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team({ 'tech-lead': [
    { emit: `found ${BOT_PASSWORD}, ${TOKEN}, ${fromEnv} and ${fromGh}` }, { sh: 'cat "$TEMPER_KANEO_KEY_FILE"' },
    ...team()['tech-lead']] }) });
  const ghDir = join(t.base, 'auth-gh');
  fakeBin(ghDir, 'gh', `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${fromGh}\n`);
  const env = { ...t.env, PATH: `${ghDir}:${t.env.PATH}`, GH_TOKEN: fromEnv };
  await settle({ ...t.opts, env });
  const id = sessionIdOf(t.calls()[0]);
  const sessionKey = /key=([A-Za-z]{64})/.exec(readFileSync(keptTranscript(t, id), 'utf8'))?.[1];
  assert.ok(sessionKey, 'the session read its key into its transcript');
  const uploaded = gunzipped(fake.state.uploads);
  assert.match(uploaded, /found \[redacted\], \[redacted\], \[redacted\] and \[redacted\]/);
  for (const secret of [BOT_PASSWORD, TOKEN, fromEnv, fromGh, sessionKey, ...botKeys()]) {
    assert.ok(!uploaded.includes(secret), secret);
    assert.ok(!t.events().includes(secret), secret);
    assert.ok(!t.comments('s').join('\n').includes(secret), secret);
  }
});

test('a secret cut short in the summary leaves none of itself in the comment', async () => {
  // The secret starts 66 characters in, so the summary's 80-character cut goes through it.
  const command = `${'echo padding '.repeat(5)}x`.padEnd(66, ' ') + `${BOT_PASSWORD} && sleep 600`;
  const lines = [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { role: 'user', content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:00:02.000Z', message: { role: 'assistant', model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command } }] } },
    { type: 'user', timestamp: '2026-12-16T12:10:02.000Z', message: { role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join('');
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: team({ 'tech-lead': [{ transcript: lines }, ...team()['tech-lead']] }) });
  await settle(t.opts);
  const comment = leadComment(t);
  assert.match(comment, /^- 10 min 00 s · echo padding .*\[redacted\]/m);
  for (let n = 8; n <= BOT_PASSWORD.length; n++) {
    assert.ok(!comment.includes(BOT_PASSWORD.slice(0, n)), `the comment holds ${BOT_PASSWORD.slice(0, n)}`);
  }
});

test('a failed upload is noted and the card still lands', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team() });
  fake.state.uploadFails = true;
  await settle(t.opts);
  const id = sessionIdOf(t.calls()[0]);
  assert.equal(transcriptLine(t),
    `Transcript: not uploaded — storage unavailable; kept on the VM at ${keptTranscript(t, id)}`);
  assert.ok(existsSync(keptTranscript(t, id)));
  assert.match(t.events(), /^KAN-1 watch: note — transcript not uploaded: storage unavailable$/m);
  assert.equal(t.ghState().prs.length, 1);
  assert.notEqual(await t.column('s'), 'Blocked');
});

// The tech lead asks a question, so its session is the card's only one.
const asks = (end) => [{ handoff: { fields: { points: 2, plan: 'plan.md', question: ['Which one?'] } } }, ...end];

test('a role session logs one time entry with its tokens and cost', async () => {
  const resultEvent = { total_cost_usd: 1.25, modelUsage: { a: { inputTokens: 1010, outputTokens: 205 } } };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team({ 'tech-lead': asks([{ resultEvent }]) }) });
  await settle(t.opts);
  const [entry, ...rest] = entriesOf(t, 's');
  assert.equal(rest.length, 0);
  assert.equal(entry.description, 'temper: card session — tokens in 1010 / out 205, $1.25');
  assert.ok(Date.parse(entry.startTime) <= Date.parse(entry.endTime));
  assert.equal(entry.userId, 'u_bot', 'written as AI Snr Dev');
  assert.match(leadComment(t), /\nCost \$1\.25 · card total \$1\.25\n/);
});

test('a session with no result still logs its time, with its figures unknown', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team({ 'tech-lead': [{ exit: 2 }] }) });
  await settle(t.opts);
  const entries = entriesOf(t, 's').map((e) => e.description);
  assert.equal(entries.length, 2, 'the session and its one retry');
  for (const e of entries) assert.equal(e, 'temper: card session — tokens unknown, cost unknown');
});

test('a refused time entry is a note, and the card goes on', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team() });
  fake.state.refuseTimeEntries = true;
  await settle(t.opts);
  assert.match(t.events(), /watch: note — time entry for KAN-1 failed: /);
  assert.equal(t.ghState().prs.length, 1);
  assert.equal(t.comments('s').filter((c) => c.startsWith('🔧 temper: **')).length, 5);
});

test('changes requested on a PR start a card-level engineer round with the review, and the card lands again', async () => {
  const fix = [{ commit: 'fix: rename the flag' }, { handoff: { fields: { commit: 'def', tests: ['flag renamed'] } } }, { result: {} }];
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team({ 'KAN-1:engineer@2': fix }) });
  await settle(t.opts);
  const gh = t.ghState();
  gh.prs[0].checks = ['pass'];
  writeFileSync(t.repos['o/app'].stateFile, JSON.stringify(gh));
  await settle(t.opts);
  assert.equal(await t.column('s'), 'In Review');
  const asked = t.ghState();
  asked.prs[0].reviews = [{ id: 7, state: 'CHANGES_REQUESTED', body: 'rename the flag', user: { login: 'me' } }];
  writeFileSync(t.repos['o/app'].stateFile, JSON.stringify(asked));
  await settle(t.opts);
  const round = t.calls().find((c) => c.argv[1].startsWith('/temper:role-engineer KAN-1 task=card round=1 '));
  assert.ok(round, roles(t).join('\n'));
  assert.match(round.note, /rename the flag/);
  assert.equal(roles(t).filter((r) => r.startsWith('/temper:role-engineer KAN-1 task=card')).length, 1, 'once per review');
  assert.match(t.events(), /^KAN-1 land: pushed — feat\/KAN-1-s, PR /m);
  assert.equal(count(t.events(), 'KAN-1 land: pushed'), 2, t.events());
});
