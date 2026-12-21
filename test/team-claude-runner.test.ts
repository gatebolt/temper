import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { claudeCodeRunner } from '../lib/team/runners/claude-code.ts';
import type { RunSpec } from '../lib/team/runner.ts';

const TIERS = { basic: 'haiku', standard: 'sonnet', strong: 'opus' };
const runner = (modelTiers = TIERS) => claudeCodeRunner({ claude: '/bin/claude', pluginDir: '/plugin', modelTiers });

const spec = (over: Partial<RunSpec> = {}): RunSpec => ({
  role: 'engineer',
  ticket: 'TEMPER-7',
  task: 2,
  round: 1,
  sessionId: 'sess-1',
  base: 'main',
  tier: 'standard',
  cwd: '/work',
  env: {},
  pidFile: '/state/p.pid',
  stderrLog: '/state/e.log',
  ...over,
});

const flag = (args: string[], name: string) => args[args.indexOf(name) + 1];

test('the role prompt and --model match contract 1, with the tier mapped through modelTiers', () => {
  const { command, args } = runner().command(spec({ settings: '/state/s.json' }));
  assert.equal(command, '/bin/claude');
  assert.equal(flag(args, '-p'), '/temper:role-engineer TEMPER-7 task=2 round=1 session=sess-1 base=main');
  assert.equal(flag(args, '--model'), 'sonnet');
  assert.equal(flag(args, '--session-id'), 'sess-1');
  assert.equal(flag(args, '--settings'), '/state/s.json');
  assert.equal(flag(args, '--plugin-dir'), '/plugin');
  for (const [name, value] of [
    ['--setting-sources', 'user'],
    ['--permission-mode', 'bypassPermissions'],
    ['--output-format', 'stream-json'],
  ]) {
    assert.equal(flag(args, name), value);
  }
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(args.includes('--verbose'));
});

test('a card-wide step says task=card, and no settings means no --settings', () => {
  const { args } = runner().command(spec({ role: 'tech-lead', task: 'card', tier: 'strong' }));
  assert.equal(flag(args, '-p'), '/temper:role-tech-lead TEMPER-7 task=card round=1 session=sess-1 base=main');
  assert.equal(flag(args, '--model'), 'opus');
  assert.ok(!args.includes('--settings'));
});

test('a note reaches the role as a file path in the prompt, never as free text', () => {
  const { args } = runner().command(spec({ note: '/state/cards/TEMPER-7.sess-1.note.md' }));
  assert.equal(
    flag(args, '-p'),
    '/temper:role-engineer TEMPER-7 task=2 round=1 session=sess-1 base=main note=/state/cards/TEMPER-7.sess-1.note.md',
  );
});

test('a modelTiers setting maps strong to another model name', () => {
  const { args } = runner({ ...TIERS, strong: 'claude-fable-5-2' }).command(spec({ tier: 'strong' }));
  assert.equal(flag(args, '--model'), 'claude-fable-5-2');
});

const end = (over: {
  code?: number | null;
  signal?: NodeJS.Signals | null;
  lastLines?: string[];
  result?: unknown;
}) => ({
  code: 1,
  signal: null,
  lastLines: [],
  ...over,
});

test('a usage-limit exit is classified usage-limit with its reset time', () => {
  const r = runner();
  assert.deepEqual(r.classifyEnd(end({ lastLines: ['Claude AI usage limit reached|1767225600'] })), {
    kind: 'usage-limit',
    resetAt: '2026-01-01T00:00:00.000Z',
  });
  assert.deepEqual(r.classifyEnd(end({ lastLines: ['Usage limit reached · resets at 3pm (Europe/London)'] })), {
    kind: 'usage-limit',
    resetAt: '3pm (Europe/London)',
  });
  assert.deepEqual(r.classifyEnd(end({ lastLines: ['API rate limit exceeded'] })), { kind: 'usage-limit' });
});

test('an overloaded API is an outage', () => {
  const r = runner();
  assert.deepEqual(r.classifyEnd(end({ lastLines: ['API Error: 529 {"type":"overloaded_error"}'] })), {
    kind: 'outage',
  });
  assert.deepEqual(r.classifyEnd(end({ lastLines: ['read ECONNRESET'] })), { kind: 'outage' });
});

test('a non-zero exit without a result is died', () => {
  assert.deepEqual(runner().classifyEnd(end({ code: 1 })), { kind: 'died' });
  assert.deepEqual(runner().classifyEnd(end({ code: null, signal: 'SIGKILL' })), { kind: 'died' });
});

test('a clean exit with a result is ok, even when its text mentions a limit', () => {
  const result = { type: 'result', is_error: false, result: 'checked the rate limit handling' };
  assert.deepEqual(runner().classifyEnd(end({ code: 0, result, lastLines: ['rate limit'] })), { kind: 'ok' });
});

test('role-session.ts names no Claude model or claude flag', () => {
  const dir = path.join(import.meta.dirname, '..', 'lib', 'team');
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  const naming = files.filter((f) => /haiku|sonnet|opus|--model/i.test(readFileSync(path.join(dir, f), 'utf8')));
  assert.deepEqual(naming, [path.join('runners', 'claude-code.ts')]);
});
