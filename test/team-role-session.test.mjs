import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { keepRecord } from '../lib/team/keep-record.ts';
import { startRole } from '../lib/team/role-session.ts';
import { claudeCodeRunner } from '../lib/team/runners/claude-code.ts';
import { fakeClaude } from './helpers/fake-claude.mjs';
import { ROOT } from './helpers/watch-setup.mjs';
import { makeRepo } from './helpers/git-fixture.mjs';
import { hermeticGit } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';

const TICKET = 'TEMPER-7';
const CARD = { id: 'c7', ticket: TICKET, title: 'Thing', type: 'story', column: 'In Progress', labels: [] };
const STEP = { role: 'engineer', task: 2, round: 1, tier: 'standard', sessionId: 'sess-1', base: 'main' };

// A clone with the card's worktree, a fake claude running the given script, and a key manager that records its calls.
function setup(script, { modelTiers = { basic: 'haiku', standard: 'sonnet', strong: 'opus' }, secrets = [] } = {}) {
  const base = tempDir('temper-role-session-');
  const home = join(base, 'home');
  mkdirSync(home, { recursive: true });
  const clone = makeRepo(join(base, 'clone'));
  const worktree = join(clone, '.claude', 'worktrees', `${TICKET}-thing`);
  hermeticGit(['-C', clone, 'worktree', 'add', '-q', '-b', `feat/${TICKET}-thing`, worktree]);
  const claude = fakeClaude(join(base, 'bin'));
  const log = join(base, 'claude.log');
  const scriptFile = join(base, 'script.json');
  writeFileSync(scriptFile, JSON.stringify(script));
  const keyCalls = [];
  const keys = {
    async sessionKey({ ticket, sessionId }) {
      const file = join(home, 'keys', sessionId);
      mkdirSync(join(home, 'keys'), { recursive: true });
      writeFileSync(file, 'key');
      keyCalls.push(['created', ticket, sessionId]);
      return { file, record: {} };
    },
    async endSession(sessionId) {
      rmSync(join(home, 'keys', sessionId), { force: true });
      keyCalls.push(['ended', sessionId]);
      return [];
    },
  };
  const posted = [];
  const uploads = [];
  const o = {
    paths: statePaths(home),
    home,
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, HOME: home, FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_SCRIPT: scriptFile },
    pluginDir: ROOT,
    kaneo: { url: 'http://127.0.0.1:9' },
    limits: { killGraceMs: 300, uploadLimitBytes: 10_000_000, treeLimitBytes: 50_000_000 },
    sandbox: 'off',
    secrets: () => secrets,
    post: (line) => posted.push(line),
    now: () => Date.now(),
    keys,
  };
  const m = { safetyNet: join(base, 'safety-net-pkg') };
  const board = { upload: async (id, part) => (uploads.push({ id, part }), { url: `https://kaneo/${part.name}` }) };
  const ctx = { clone, projectId: 'p1', board };
  const real = claudeCodeRunner({ claude, pluginDir: o.pluginDir, modelTiers, now: () => Date.now() });
  // The real runner, recording the spec it started and the exit it classified.
  const seen = { spec: null, exit: null };
  const runner = {
    ...real,
    start: (spec, onEvent) => real.start((seen.spec = spec), onEvent),
    classifyEnd: (exit) => real.classifyEnd((seen.exit = exit)),
  };
  const calls = () =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [];
  const start = (step = STEP) => startRole(o, m, ctx, CARD, step, worktree, runner);
  return { o, home, worktree, start, calls, keyCalls, posted, uploads, ctx, seen, keys, runner };
}

const endOf = async (session) => {
  let polled;
  await waitFor(() => (polled = session.poll(Date.now())).state === 'ended', 'the session to end');
  return polled;
};

test('startRole returns before the session ends', async () => {
  const s = setup({ '*': [{ sleep: 500 }, { result: { input_tokens: 1, output_tokens: 1 } }] });
  const session = await s.start();
  try {
    assert.equal(session.poll(Date.now()).state, 'running');
    assert.equal(session.sessionId, 'sess-1');
    assert.equal(session.role, 'engineer');
    assert.equal(session.tier, 'standard');
  } finally {
    await session.stop();
  }
});

test('a role session runs in the card worktree with the contract 1 prompt and the mapped model', async () => {
  const s = setup({ '*': [{ result: {} }] }, { modelTiers: { basic: 'b', standard: 'model-s', strong: 'c' } });
  await endOf(await s.start());
  const [call] = s.calls();
  assert.equal(call.cwd, s.worktree);
  assert.equal(call.argv[1], `/temper:role-engineer ${TICKET} task=2 round=1 session=sess-1 base=main`);
  assert.equal(call.argv[call.argv.indexOf('--model') + 1], 'model-s');
  assert.equal(call.env.TEMPER_SESSION_ID, 'sess-1');
  assert.equal(call.env.TEMPER_CARD, TICKET);
});

test('a note is written to a file the prompt names, there while the session runs and gone after', async () => {
  const s = setup({ '*': [{ sleep: 500 }, { result: {} }] });
  const session = await s.start({ ...STEP, note: 'Use the second option.' });
  await waitFor(() => s.calls().length > 0, 'the session to start');
  const note = s.calls()[0].argv[1].match(/ note=(\S+)$/)?.[1];
  assert.ok(note, 'the prompt names a note file');
  assert.equal(readFileSync(note, 'utf8'), 'Use the second option.\n');
  await endOf(session);
  assert.ok(!existsSync(note));
});

test('poll reports the end with usage from the result', async () => {
  const usage = { input_tokens: 12, output_tokens: 34 };
  const s = setup({ '*': [{ emit: `${TICKET} build: task 2 — wrote it` }, { resultEvent: { usage, total_cost_usd: 0.5 } }] });
  const ended = await endOf(await s.start());
  assert.deepEqual(ended.end, { kind: 'ok' });
  assert.equal(ended.usage.input_tokens, 12);
  assert.equal(ended.usage.output_tokens, 34);
  assert.equal(ended.usage.cost_usd, 0.5);
});

test('a session that exits non-zero with no result ended died', async () => {
  const s = setup({ '*': [{ exit: 3 }] });
  assert.deepEqual((await endOf(await s.start())).end, { kind: 'died' });
});

test('the session key is deleted after the session ends', async () => {
  const s = setup({ '*': [{ sleep: 200 }, { result: {} }] });
  const session = await s.start();
  assert.ok(existsSync(join(s.home, 'keys', 'sess-1')));
  await endOf(session);
  assert.deepEqual(s.keyCalls, [
    ['created', TICKET, 'sess-1'],
    ['ended', 'sess-1'],
  ]);
  assert.ok(!existsSync(join(s.home, 'keys', 'sess-1')));
});

test('a stopped session ends and its key is deleted', async () => {
  const s = setup({ '*': [{ sleep: 60_000 }] });
  const session = await s.start();
  await session.stop();
  assert.equal(session.poll(Date.now()).state, 'ended');
  assert.deepEqual(s.keyCalls.at(-1), ['ended', 'sess-1']);
});

test('the fake claude commits a handoff in its worktree', async () => {
  const s = setup({ [`${TICKET}:engineer#1`]: [{ handoff: { fields: { commit: 'abc', tests: ['a passes'] } } }] });
  await endOf(await s.start());
  const file = '.scratch/thing/handoffs/2.engineer.r1.sess-1.md';
  assert.equal(readFileSync(join(s.worktree, file), 'utf8'), 'commit: abc\ntests:\n- a passes\ndone\n');
  assert.equal(hermeticGit(['-C', s.worktree, 'status', '--porcelain'], { encoding: 'utf8' }).trim(), '');
});

test('keepRecord uploads the transcript and its readable record to the card', async () => {
  const s = setup({ '*': [{ emit: 'hello' }, { result: {} }] });
  const session = await s.start();
  await endOf(session);
  const kept = await keepRecord(s.o, s.ctx, CARD, session);
  assert.equal(kept.readable, undefined);
  assert.ok(kept.links.length >= 2, JSON.stringify(kept));
  assert.ok(s.uploads.every((u) => u.id === 'c7'));
  assert.ok(existsSync(join(s.o.paths.state, 'transcripts', TICKET)));
});

test('role session stderr is redacted in its log and in the lines its end is classified from', async () => {
  const s = setup({ '*': [{ stderr: 'token s3cret-value leaked' }, { exit: 1 }] }, { secrets: ['s3cret-value'] });
  await endOf(await s.start());
  const log = readFileSync(s.seen.spec.stderrLog, 'utf8');
  assert.ok(log.includes('token *** leaked'), log);
  assert.ok(!JSON.stringify(s.seen.exit).includes('s3cret-value'), JSON.stringify(s.seen.exit));
  assert.ok(s.seen.exit.errorLines.includes('token *** leaked'));
});

test('the role session gets the kill grace, and keeps its model and key records', async () => {
  const s = setup({ '*': [{ result: {} }] }, { modelTiers: { basic: 'b', standard: 'model-s', strong: 'c' } });
  s.keys.endSession = async () => [{ name: 'temper TEMPER-7 sess-1' }];
  const session = await s.start();
  assert.equal(s.seen.spec.killGraceMs, 300);
  assert.equal(session.model, 'model-s');
  assert.deepEqual(session.keys, []);
  await endOf(session);
  assert.deepEqual(session.keys, [{ name: 'temper TEMPER-7 sess-1' }]);
});

test('a start that fails keeps its own error when ending the key fails too', async () => {
  const s = setup({ '*': [] });
  s.runner.start = () => {
    throw new Error('spawn went wrong');
  };
  s.keys.endSession = async () => {
    throw new Error('Kaneo is down');
  };
  await assert.rejects(s.start(), /spawn went wrong/);
});
