import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { claudeCodeRunner, commandLine } from '../lib/team/runners/claude-code.ts';
import type { RunSpec } from '../lib/team/runner.ts';

const TIERS = { basic: 'haiku', standard: 'sonnet', strong: 'opus' };
const runner = (modelTiers = TIERS) => {
  const o = { claude: '/bin/claude', pluginDir: '/plugin', modelTiers, now: Date.now };
  return { ...claudeCodeRunner(o), command: (s: RunSpec) => commandLine(o, s) };
};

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
  errorLines?: string[];
  result?: unknown;
}) => ({
  code: 1,
  signal: null,
  lastLines: [],
  errorLines: [],
  ...over,
});

test('a usage-limit exit is classified usage-limit with its reset time', () => {
  const r = runner();
  assert.deepEqual(r.classifyEnd(end({ errorLines: ['Claude AI usage limit reached|1767225600'] })), {
    kind: 'usage-limit',
    resetAt: '2026-01-01T00:00:00.000Z',
  });
  assert.deepEqual(r.classifyEnd(end({ errorLines: ['API rate limit exceeded'] })), { kind: 'usage-limit' });
});

// 2026-01-10 at 14:00 UTC; London is on UTC in January.
const NOON_ISH = Date.UTC(2026, 0, 10, 14, 0);
const at = (now: number) =>
  claudeCodeRunner({ claude: '/bin/claude', pluginDir: '/plugin', modelTiers: TIERS, now: () => now });
const resetOf = (now: number, line: string) => at(now).classifyEnd(end({ errorLines: [line] })).resetAt;

// The same wall-clock time in the machine's own zone, next after `now`.
function localNext(now: number, hours: number, minutes: number) {
  const d = new Date(now);
  d.setHours(hours, minutes, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.toISOString();
}

test('a clock-time reset with a time zone is the next such instant', () => {
  assert.equal(resetOf(NOON_ISH, 'Usage limit reached · resets at 3pm (Europe/London)'), '2026-01-10T15:00:00.000Z');
  assert.equal(resetOf(NOON_ISH, 'limit reached · resets 1:30pm (UTC)'), '2026-01-11T13:30:00.000Z');
  assert.equal(resetOf(NOON_ISH, 'limit reached · resets 15:00 (America/New_York)'), '2026-01-10T20:00:00.000Z');
});

test('the five-hour limit is a usage limit whose clock-time reset is the next one in local time', () => {
  assert.deepEqual(at(NOON_ISH).classifyEnd(end({ errorLines: ['5-hour limit reached ∙ resets 3pm'] })), {
    kind: 'usage-limit',
    resetAt: localNext(NOON_ISH, 15, 0),
  });
  assert.equal(resetOf(NOON_ISH, 'limit reached · resets 3:30pm'), localNext(NOON_ISH, 15, 30));
  assert.equal(resetOf(NOON_ISH, 'limit reached · resets 09:05'), localNext(NOON_ISH, 9, 5));
});

test('reset words that are no clock time are passed on as they are, for the shell to fall back from', () => {
  assert.equal(resetOf(NOON_ISH, 'limit reached · resets tomorrow morning'), 'tomorrow morning');
  assert.equal(resetOf(NOON_ISH, 'limit reached · resets 3pm (Nowhere/Atlantis)'), '3pm (Nowhere/Atlantis)');
  assert.equal(resetOf(NOON_ISH, 'limit reached · resets 25:00'), '25:00');
});

test('an error result with unrecognised text is died', () => {
  const result = { type: 'result', is_error: true, result: 'something odd happened' };
  assert.deepEqual(runner().classifyEnd(end({ code: 1, result })), { kind: 'died' });
});

test('an overloaded API is an outage', () => {
  const r = runner();
  assert.deepEqual(r.classifyEnd(end({ errorLines: ['API Error: 529 {"type":"overloaded_error"}'] })), {
    kind: 'outage',
  });
  assert.deepEqual(r.classifyEnd(end({ errorLines: ['read ECONNRESET'] })), { kind: 'outage' });
});

test('a 503 status is an outage, and so is an error result about one', () => {
  const r = runner();
  assert.deepEqual(r.classifyEnd(end({ errorLines: ['request failed with status 503'] })), { kind: 'outage' });
  const result = { type: 'result', is_error: true, result: 'API Error: 500 Internal server error' };
  assert.deepEqual(r.classifyEnd(end({ result })), { kind: 'outage' });
});

test('a died run whose assistant text mentions rate limit is died', () => {
  assert.deepEqual(runner().classifyEnd(end({ lastLines: ['I will add a rate limit to the API'] })), { kind: 'died' });
});

test('a died run mentioning TEMPER-512 is died', () => {
  const lines = ['TEMPER-512 build: task 1 — wrote the 500 error page'];
  assert.deepEqual(runner().classifyEnd(end({ lastLines: lines, errorLines: ['fatal: TEMPER-512 not found'] })), {
    kind: 'died',
  });
});

test('a note path with whitespace is refused, as the role splits its prompt on spaces', () => {
  assert.throws(() => runner().command(spec({ note: '/state/my cards/n.md' })), /note path .* has whitespace/);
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
