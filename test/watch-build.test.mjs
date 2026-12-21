import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fakeBin } from './helpers/fake-bin.mjs';
import { alive } from './helpers/alive.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { readVersion } from '../lib/version.ts';
import { FIX_LINE, runCycle, runWatcher, supervisionTick } from '../lib/watch.ts';
import { tempDir } from './helpers/temp-dir.ts';
import { FIXTURE_FACTS, breakLineMidFile, installFixture } from './helpers/agent-tree-fixtures.ts';
import { ROOT, TOKEN, BOT_PASSWORD, esc, NAMES, git, sleep, MIN, setup, result, ready, done, blockedNote, blockedPr, every5Min, botKeys, sessionComment, gunzipped, pluginOf, updateDuringSession, silentFetch, entriesOf, fake } from './helpers/watch-setup.mjs';

test('resumes a card left In Progress after a restart', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
});

test('a card answered from Blocked back to Ready resumes from its branch', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'idle');
  git(['-C', t.clone(), 'branch', 'feat/kan-1-thing']);
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
  assert.match(t.events(), /^KAN-1 watch: resume — resuming from branch feat\/kan-1-thing at [0-9a-f]+$/m);
});

test('the card skill words its fix lines as the watcher matches them', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'card', 'SKILL.md'), 'utf8');
  const examples = [...skill.matchAll(/`([a-z][\w-]*: fixes — round[^`]*)`/g)].map((m) => m[1]);
  assert.ok(examples.length, 'the skill gives a fix line');
  for (const line of examples) assert.match(`KAN-12 ${line}`, FIX_LINE);
});

test('a fix line counts a fix round; the fourth blocks', async () => {
  const fixes = [1, 2, 3, 4].flatMap((n) => [{ emit: `check: fixes — round ${n}, fixing 1 finding` }, { sleep: 60 }]);
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [...fixes, { sleep: 20_000 }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — 4th fix round'), t.comments('s').join('\n'));
  assert.equal(t.cardState('KAN-1').fixRounds, 4);
  assert.equal(alive(t.calls()[0].pid), false);
});

test('three fix lines leave the card to finish', async () => {
  const fixes = [1, 2, 3].map((n) => ({ emit: `check: fixes — round ${n}, fixing 1 finding` }));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [...fixes, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.cardState('KAN-1').fixRounds, 3);
});

test('a card whose PR upkeep left to the user resumes once the user moves it out of Blocked to In Progress',
  async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready },
    upkeep: async () => 'skipped' });
  blockedPr(t, 's');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 1, costUsd: 1, blocked: true,
    tokens: { input: 0, output: 0 } }));
  assert.equal(await runCycle(t.opts), 'idle');
  await t.move('s', 'In Progress');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
  assert.equal(JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0].phase, 'fixing');
});

test('a card whose PR was left to the user, answered to Ready and cut short by a restart, is resumed', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], upkeep: async () => 'skipped',
    script: { 'KAN-1#1': [{ emit: 'build: task 1/1 — go' }, { sleep: 30_000 }], 'KAN-1#2': ready } });
  blockedPr(t, 's');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, blocked: true,
    tokens: { input: 0, output: 0 } }));
  await t.move('s', 'Ready');
  const controller = new AbortController();
  const first = runCycle({ ...t.opts, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  controller.abort();
  await first;
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(await runCycle({ ...t.opts }), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card KAN-1 resume base=main']);
});

test('progress lines keep a card alive past the stall limit', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [...every5Min(8), ...ready] },
    limits: { stallMs: 20 * MIN },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(Number(readFileSync(t.clockFile, 'utf8')) >= 40 * MIN);
  assert.equal(await t.column('s'), 'In Progress');
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('tool events alone keep a card alive past the stall limit', async () => {
  const toolEvent = { raw: JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } }) };
  const tools = Array.from({ length: 8 }, () => [toolEvent, { sleep: 40 }, { advanceClock: 5 * MIN }]).flat();
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [...tools, ...ready] },
    limits: { stallMs: 20 * MIN },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(Number(readFileSync(t.clockFile, 'utf8')) >= 40 * MIN);
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('with a stall time set, silence past it stops the session', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — stall 20 min. Got to: KAN-1 build: task 1/1 — start'),
    t.comments('s').join('\n'));
  assert.match(t.events(), /^KAN-1 watch: blocked — budget exceeded — stall 20 min$/m);
  assert.equal(alive(t.calls()[0].pid), false);
});

test('a quiet session gets a still running line naming the deepest running command, every 5 minutes', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } },
      { emit: 'build: task 2/5 — email sign-in' }, { sleep: 200 },
      { advanceClock: 6 * MIN }, { sleep: 200 }, { advanceClock: 5 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const quiet = t.events().split('\n').filter((l) => / — still running: /.test(l));
  assert.equal(quiet.length, 2, t.events());
  for (const l of quiet) assert.match(l, /^KAN-1 build: task 2\/5 — still running: pnpm test \(\d+ min\)$/);
});

test('a session that posts its own line between quiet spells gets a fresh watcher line naming the new step', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } },
      { emit: 'build: task 1/5 — email sign-in' }, { sleep: 200 },
      { advanceClock: 6 * MIN }, { sleep: 200 },
      { emit: 'build: task 2/5 — reset tokens' }, { sleep: 200 },
      { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const quiet = t.events().split('\n').filter((l) => / — still (running|working)/.test(l));
  assert.equal(quiet.length, 2, t.events());
  assert.match(quiet[0], /^KAN-1 build: task 1\/5 — still /);
  assert.match(quiet[1], /^KAN-1 build: task 2\/5 — still /);
});

test('a session that keeps posting gets no watcher line', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const steps = Array.from({ length: 4 }, (_, i) => [{ emit: `build: task ${i + 1}/4 — go` }, { sleep: 100 }, { advanceClock: 4 * MIN }]).flat();
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...steps, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.doesNotMatch(t.events(), /still (running|working)/);
});

test('a quiet session with no transcript gets a still working line', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 card: session — still working \(\d+ min since last line\)$/m);
});

test('a quiet session too large to read gets a still working line', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    limits: { stallMs: null, quietMs: 5 * MIN, treeLimitBytes: 1000 },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 card: session — still working \(\d+ min since last line\)$/m);
  assert.doesNotMatch(t.events(), /still running/);
});

test('a quiet session with a long, multi-line open command shows its first line cut to 60 characters', async () => {
  const folder = tempDir('temper-tree-');
  const file = join(folder, 'root.jsonl');
  const dir = join(folder, 'root');
  mkdirSync(dir);
  const first = `pnpm test ${'x'.repeat(80)}`;
  writeFileSync(file, [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:01:00.000Z', message: { model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: `${first}\necho second line` } }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join(''));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file, dir } }, { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const line = t.events().split('\n').find((l) => / — still running: /.test(l)) ?? '';
  const shown = /still running: (.*) \(\d+ min\)$/.exec(line)?.[1] ?? '';
  assert.match(shown, /^pnpm test x+…$/, line);
  assert.equal(shown.length, 60, line);
  assert.doesNotMatch(line, /second line/);
});

test('a quiet session whose only open call is an Agent call gets a still working line', async () => {
  const folder = tempDir('temper-tree-');
  const file = join(folder, 'root.jsonl');
  const dir = join(folder, 'root');
  mkdirSync(dir);
  writeFileSync(file, [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:01:00.000Z', message: { model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'build it', prompt: 'go' } }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join(''));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file, dir } }, { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 card: session — still working \(\d+ min since last line\)$/m);
  assert.doesNotMatch(t.events(), /still running/);
});

test('watcher lines don\'t keep a stalled session alive', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    limits: { stallMs: undefined, quietMs: 5 * MIN }, watch: '{ "stallMinutes": 20 }',
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 200 },
      ...Array.from({ length: 5 }, () => [{ advanceClock: 5 * MIN }, { sleep: 200 }]).flat(), { sleep: 20_000 }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /still working/);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — stall 20 min. Got to: KAN-1 build: task 1/1 — start'),
    t.comments('s').join('\n'));
});

test('a stopped session records its tokens from its transcript, with cost unknown', async () => {
  const msg = (output) => JSON.stringify({ type: 'assistant', message: {
    id: 'msg_1', model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 0, output_tokens: output } } });
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ transcript: `${msg(4)}\n${msg(50)}\n` }, { emit: 'build: task 1/1 — start' }, { sleep: 300 },
      { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => /tokens in 100 \/ out 50 · cost unknown/.test(c)), t.comments('s').join('\n'));
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens in 100 / out 50, cost unknown']);
});

test('each session adds one line to sessions.jsonl', async () => {
  const resultEvent = { total_cost_usd: 0.6, modelUsage: { 'claude-opus-5-5': { inputTokens: 10, cacheReadInputTokens: 90, outputTokens: 50 } } };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [initEvent, { label: 'ready-to-land' }, { resultEvent }] } });
  const { pluginDir } = pluginOf(t, '0.17.0');
  assert.equal(await runCycle({ ...t.opts, pluginDir }), 'ran');
  const lines = readFileSync(join(t.state, 'sessions.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse);
  assert.equal(lines.length, 1);
  const [line] = lines;
  assert.match(line.session, /^[0-9a-f-]{36}$/);
  assert.equal(typeof line.minutes, 'number');
  assert.match(line.at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual({ ...line, session: null, minutes: null, at: null }, { at: null, repo: 'o/app', ticket: 'KAN-1', type: 'story',
    session: null, temper: '0.17.0', minutes: null, outcome: 'ready to land', tokens: { 'claude-opus-5-5': { in: 100, out: 50 } }, costUsd: 0.6 });
});

test('a stalled session adds its line with the outcome stalled and no cost', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const [line, ...rest] = readFileSync(join(t.state, 'sessions.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse);
  assert.equal(rest.length, 0);
  assert.equal(line.outcome, 'stalled');
  assert.equal(line.costUsd, null);
});

test('a session log that cannot be written is only a note, and the session comment is still posted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ label: 'ready-to-land' }, result()] } });
  mkdirSync(join(t.state, 'sessions.jsonl'), { recursive: true });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 watch: note — session log not written: /m);
  assert.equal(t.comments('s').filter((c) => /^🔧 temper: Session /.test(c)).length, 1, t.comments('s').join('\n'));
});

test('a transcript that cannot be read leaves the tokens unknown and the card going', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  // Once the session has written its transcript, swap the file for a directory, so reading it fails.
  const projects = join(t.opts.home, '.claude', 'projects');
  const spoil = () => {
    if (!existsSync(projects)) return;
    for (const d of readdirSync(projects)) for (const f of readdirSync(join(projects, d))) {
      const file = join(projects, d, f);
      if (f.endsWith('.jsonl') && statSync(file).isFile() && statSync(file).size > 0) { rmSync(file); mkdirSync(file); }
    }
  };
  assert.equal(await runCycle({ ...t.opts, sleep: (ms) => { spoil(); return sleep(ms); } }), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.events(), /^KAN-1 watch: note — tokens not read: /m);
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens unknown, cost unknown']);
});

test('with no stall time, hours of silence do not stop the session', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], limits: { stallMs: undefined },
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { advanceClock: 5 * 60 * MIN }, { sleep: 300 }, ...ready] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('the supervise tick is 30 s with no stall time and a quarter of it otherwise', () => {
  assert.equal(supervisionTick(null), 30_000);
  assert.equal(supervisionTick(20 * MIN), 30_000);
  assert.equal(supervisionTick(60_000), 15_000);
});

test('a running session is supervised every 30 s when no stall time is set', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], limits: { stallMs: undefined, tickMs: undefined },
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, ...ready] },
  });
  const asked = [];
  // Ask for the real tick, wait only a moment, so the loop is seen without waiting 30 s.
  const sleepFast = (ms) => { asked.push(ms); return sleep(Math.min(ms, 20)); };
  assert.equal(await runCycle({ ...t.opts, sleep: sleepFast }), 'ran');
  assert.ok(asked.includes(30_000), `asked for ${[...new Set(asked)].join(', ')}`);
});

test('the wrap-up runs once the tree is done, and a wrapped initiative gets one project PR', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it' },
      { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
    ],
    script: { 'KAN-1': [
      { board: ['card-update', { ref: 'KAN-1', description: '## Wrap-up\n\nShipped it all.' }] },
      { label: 'wrapped' }, result()] },
  });
  git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=project/kan-1-ship-it']);
  assert.equal(await runCycle(t.opts), 'idle');
  const { prs } = t.ghState();
  assert.equal(prs.length, 1);
  assert.deepEqual([prs[0].head, prs[0].base, prs[0].title, prs[0].body],
    ['project/kan-1-ship-it', 'main', 'feat(KAN-1): ship it', prs[0].body]);
  assert.match(prs[0].body, /^Shipped it all\.\n\nTemper-Card: KAN-1\nTemper-Sessions: [\w-]+\n$/);
  assert.match((await t.card('init')).description, /^PR: https:\/\/github\.com\/o\/app\/pull\/1/);
  assert.ok(t.comments('init').includes(`🔧 temper: PR: https://github.com/o/app/pull/1\nOpened by temper ${readVersion(ROOT)}`),
    t.comments('init').join('\n'));
  assert.equal(t.calls().length, 1, 'one wrap-up');
});

test('a wrap-up run again after an earlier one is a resume', async () => {
  for (const how of ['section', 'state']) {
    const t = await setup({
      cards: [
        { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it',
          description: how === 'section' ? '## Wrap-up\n\nHalf written.' : '' },
        { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
      ],
      script: { 'KAN-1': [{ label: 'wrapped' }, result()] },
    });
    git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
    if (how === 'state') {
      mkdirSync(join(t.state, 'cards'), { recursive: true });
      writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, costUsd: 1 }));
    }
    assert.equal(await runCycle(t.opts), 'ran', how);
    assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=project/kan-1-ship-it'], how);
    await fake.close();
  }
});

test('a wrap-up that ends without labelling the Initiative wrapped Blocks it', async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Progress' }, { key: 'e', type: 'epic', column: 'Done',
      parent: 'init' }],
    script: { '*': [result()] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('init'), 'Blocked');
  assert.ok(blockedNote(t, 'init', 'the wrap-up session ended without labelling the Initiative wrapped'));
});

test('records tokens and cost in the card state and the cost in its session comment', async () => {
  const resultEvent = {
    total_cost_usd: 1.25,
    modelUsage: { a: { inputTokens: 10, outputTokens: 5, costUSD: 1 }, b: { inputTokens: 1000, outputTokens: 200 } },
  };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, { resultEvent }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('s').some((c) => /^🔧 temper: Session [0-9a-f-]{36} — Done\nTime \d+ min · tokens in 1010 \/ out 205 · cost \$1\.25 · fix round 0 of 3\n/.test(c)),
    t.comments('s').join('\n'));
  const state = t.cardState('KAN-1');
  assert.deepEqual(state.tokens, { input: 1010, output: 205 });
  assert.equal(state.costUsd, 1.25);
  assert.equal(state.fixRounds, 0);
});

const initEvent = { raw: JSON.stringify({ type: 'system', subtype: 'init', claude_code_version: '2.1.351',
  plugins: [{ name: 'superpowers', version: '7.0.2' }, { name: 'mattpocock-skills', version: '1.3.1' }] }) };

const UPDATED = '⚠ temper was updated from 0.17.0 to 0.18.0 while this session was running, so it may have used files '
  + 'from both.';

const noteOf = (t, key) => t.comments(key).find((c) => c.includes('Moved to Blocked')) ?? '';

test('the session comment says which versions the card was built with', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [initEvent, ...done] } });
  const { pluginDir } = pluginOf(t, '0.17.0');
  await runCycle({ ...t.opts, pluginDir });
  const lines = sessionComment(t, 's');
  assert.match(lines[1], /^Time \d+ min · tokens in 1 \/ out 1 · cost unknown · /);
  assert.equal(lines[2], "temper 0.17.0, Claude Code 2.1.351, Superpowers 7.0.2, Matt's skills 1.3.1");
  assert.doesNotMatch(lines.join('\n'), /⚠/);
});

test('a version that is not known is written unknown', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  const { pluginDir } = pluginOf(t, null);
  await runCycle({ ...t.opts, pluginDir });
  assert.equal(sessionComment(t, 's')[2],
    "temper unknown, Claude Code unknown, Superpowers unknown, Matt's skills unknown");
});

test('a wrap-up\'s comment has the versions too', async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Progress' }, { key: 'e', type: 'epic', column: 'Done',
      parent: 'init' }],
    script: { '*': [initEvent, { label: 'wrapped' }, result()] },
  });
  await runCycle(t.opts);
  assert.match(sessionComment(t, 'init')[2], /, Claude Code 2\.1\.351, Superpowers 7\.0\.2, /);
});

// Each way the watcher Blocks a card after its session, with temper updated while the session ran.
test('a temper update during a session whose card is then Blocked is in the Needs you: note and the comment', async () => {
  for (const [how, card, script, limits, why] of [
    ['a session that ends too early', { type: 'story' }, [result()], {}, 'card session ended at In Progress'],
    ['a session that takes its card over its cost', { type: 'epic', column: 'Testing' }, [
      { board: ['card-create', { type: 'bug', title: 'flow breaks', column: 'Backlog' }] },
      { board: ['card-link', { source: '#2', target: '#1', type: 'blocks' }] },
      { move: 'In Progress' }, { resultEvent: { total_cost_usd: 9 } }],
      { cardCostLimitUsd: 5 }, 'budget exceeded — cost $9.00 of $5.00'],
    ['a wrap-up that leaves no label', { type: 'initiative', column: 'In Progress' }, [result()], {},
      'the wrap-up session ended without labelling the Initiative wrapped'],
  ]) {
    const t = await setup({ cards: [{ key: 's', ...card }, ...(card.type === 'initiative'
      ? [{ key: 'e', type: 'epic', column: 'Done', parent: 's' }] : [])], script: { '*': script }, limits });
    const plugin = pluginOf(t, '0.17.0');
    updateDuringSession(t, plugin, '0.18.0');
    assert.equal(await runCycle({ ...t.opts, pluginDir: plugin.pluginDir }), 'ran');
    assert.ok(noteOf(t, 's').includes(`Needs you: ${why}`), t.comments('s').join('\n'));
    assert.equal(noteOf(t, 's').split('\n').at(-1), UPDATED, how);
    assert.equal(sessionComment(t, 's')[3], UPDATED, how);
    await fake.close();
  }
});

test('a temper update during a session that Blocked its own card is only in the session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Blocked' }, result()] } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, '0.18.0');
  await runCycle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.equal(t.comments('s').filter((c) => c.includes(UPDATED)).length, 1);
  assert.equal(sessionComment(t, 's')[3], UPDATED);
});

test('a version on disk that can not be read at the end of a session is not called an update', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [result()] } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, null);
  await runCycle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.doesNotMatch(sessionComment(t, 's').join('\n'), /⚠/);
  assert.doesNotMatch(noteOf(t, 's'), /⚠/);
});

test('each session leaves one session comment with its commits, files, check, fix round and keys', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, { emit: 'check: verdict — clean' },
    { label: 'ready-to-land' }, { result: { input_tokens: 1, output_tokens: 1 } }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const mine = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(mine.length, 1, t.comments('s').join('\n'));
  const [text] = mine;
  const id = t.cardState('KAN-1').sessions[0];
  assert.match(text, new RegExp(`^🔧 temper: Session ${id} — ready to land\\nTime \\d+ min · tokens in 1 / out 1 · cost unknown · fix round 0 of 3\\n`));
  assert.match(text, /\nCommits:\n[0-9a-f]+ feat\(KAN-1\): one\n/);
  assert.match(text, /\nFiles changed: 1: feat-one\.txt\n/);
  assert.match(text, /\nCheck: clean\n/);
  assert.match(text, new RegExp(`\\nKeys: ${esc(NAMES.session('KAN-1', id))} \\(id \\S+, starts \\S+\\) \\S+ → \\S+\\n`));
  assert.match(text, new RegExp(`\\nTranscript: \\[${id}\\.jsonl\\.gz\\]\\(\\S+\\), \\[${id}\\.log\\.md\\]\\(\\S+\\)$`));
});

test("the session comment's check comes from the verdict the session commented, with no progress line", async () => {
  const verdict = (result) => ({ board: ['card-comment', { ref: 'KAN-1',
    markdown: `## Check verdict\n\n- Result: ${result}\n- Commit: abc1234, tree clean` }] });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, verdict('not clean'), verdict('clean'),
    { label: 'ready-to-land' }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [text] = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.match(text, /\nCheck: clean\n/);
});

test('a verdict commented before the session started is not its check; the progress line is the fallback', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, { emit: 'check: verdict — not clean' },
    { label: 'ready-to-land' }] } });
  await t.kan.board.comment('KAN-1', '## Check verdict\n\n- Result: clean');
  assert.equal(await runCycle(t.opts), 'ran');
  const [text] = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.match(text, /\nCheck: not clean\n/);
});

const sessionComments = (t) => t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));

const keptTranscript = (t, id) => join(t.state, 'transcripts', 'KAN-1', `${id}.jsonl`);

const sessionLine = (t) => t.comments('s').find((c) => /^🔧 temper: Session /.test(c))?.split('\n').at(-1);

const redactedKept = (kept) => kept.replaceAll(BOT_PASSWORD, '[redacted]');

// A session that says a progress line holding a secret, then runs a command.
const scriptedSession = () => [
  { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { role: 'user', content: 'go' } },
  { type: 'assistant', timestamp: '2026-12-16T12:00:01.000Z', message: { role: 'assistant', model: 'claude-opus-5-5',
    content: [{ type: 'text', text: `build: one — hello, found ${BOT_PASSWORD}` }] } },
  { type: 'assistant', timestamp: '2026-12-16T12:00:02.000Z', message: { role: 'assistant', model: 'claude-opus-5-5',
    content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }] } },
  { type: 'user', timestamp: '2026-12-16T12:00:09.000Z', message: { role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 't1', content: 'all pass' }] } },
].map((line) => `${JSON.stringify(line)}\n`).join('');

const rawUploads = () => fake.state.uploads.filter((u) => u.contentType === 'application/gzip');

test('a session\'s transcript is kept on the VM and linked from its comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ transcript: scriptedSession() }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const kept = readFileSync(keptTranscript(t, id), 'utf8');
  assert.match(kept, /build: one — hello/);
  const uploads = fake.state.uploads;
  assert.deepEqual(uploads.map((u) => [u.taskId, u.filename, u.contentType]),
    [[t.tasks.s.id, `${id}.jsonl.gz`, 'application/gzip'], [t.tasks.s.id, `${id}.log.md`, 'text/markdown']]);
  assert.equal(uploads[0].headers.authorization, undefined, 'no Kaneo key went to S3');
  assert.equal(gunzipped(uploads.slice(0, 1)), redactedKept(kept));
  const readable = uploads[1].bytes.toString('utf8');
  assert.match(readable, /^\d\d:\d\d:\d\d 💬 build: one — hello, found \[redacted\]$/m);
  assert.match(readable, /^\d\d:\d\d:\d\d ▶ .*npm test/m);
  assert.ok(!readable.includes(BOT_PASSWORD));
  assert.equal(sessionLine(t), `Transcript: [${id}.jsonl.gz](${uploads[0].url}), [${id}.log.md](${uploads[1].url})`);
  assert.match(sessionComments(t)[0], /^Summary:\n```\nSlowest commands:\n- 7 s · .*npm test/m);
  assert.equal(await t.column('s'), 'Done');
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
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ transcript: lines }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^- 10 min 00 s · echo padding .*\[redacted\]/m);
  for (let n = 8; n <= BOT_PASSWORD.length; n++) {
    assert.ok(!comment.includes(BOT_PASSWORD.slice(0, n)), `the comment holds ${BOT_PASSWORD.slice(0, n)}`);
  }
});

test('a readable record that can\'t be built leaves the raw upload and the comment intact', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { treeLimitBytes: 10 },
    script: { '*': [{ transcript: scriptedSession() }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const uploads = fake.state.uploads;
  assert.deepEqual(uploads.map((u) => u.filename), [`${id}.jsonl.gz`]);
  assert.equal(sessionLine(t),
    `Transcript: [${id}.jsonl.gz](${uploads[0].url}); readable record not attached — session too large to read (0 MB)`);
  assert.match(t.events(), /^KAN-1 watch: note — readable record not attached: session too large to read \(0 MB\)$/m);
  assert.doesNotMatch(sessionComments(t)[0], /Summary/);
  assert.equal(await t.column('s'), 'Done');
});

test('the end-of-session comment carries the session\'s agent tree', async () => {
  const fixture = installFixture('nested', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^Agents:\n```\n.*[✓✗⏳?] .+ · \d+ min · .+ · \d+ calls/m);
  assert.match(comment, /\n```\nSummary:\n```\n[^`]*\n```\n(?:.*\n)?Commits: /);
  assert.ok(comment.includes(FIXTURE_FACTS.nested.agents[0].name), 'a known agent is drawn');
});

test('a session with no agents gets no Agents block, even with an open call', async () => {
  const folder = tempDir('temper-tree-');
  const file = join(folder, 'root.jsonl');
  const dir = join(folder, 'root');
  mkdirSync(dir);
  writeFileSync(file, [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:01:00.000Z', message: { model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'sleep 100' } }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join(''));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ tree: { file, dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.doesNotMatch(comment, /Agents|now: /);
  assert.match(comment, /^Commits: /m);
});

test('a session too large to draw is a note, and the comment is still posted', async () => {
  const fixture = installFixture('nested', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { treeLimitBytes: 1000 },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^Agents: tree not drawn — session too large to draw \(\d+ MB\)$/m);
  assert.match(comment, /^Commits: /m);
  assert.equal(await t.column('s'), 'Done');
});

test('an unreadable tree is a note, and the comment is still posted', async () => {
  const fixture = installFixture('nested', { configDir: tempDir('temper-tree-') });
  breakLineMidFile(fixture.sessionFile, 1);
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^Agents: tree not drawn — .+$/m);
  assert.match(comment, /^Commits: /m);
  assert.equal(await t.column('s'), 'Done');
});

test('a large transcript is uploaded in parts', async () => {
  const limit = 200 * 1024;
  const text = `${randomBytes(500 * 1024).toString('base64')}\n`;
  const t = await setup({ cards: [{ key: 's', type: 'story' }], watch: JSON.stringify({ uploadLimitBytes: limit }),
    script: { '*': [{ transcript: text }, ...done] } });
  fake.state.uploadLimit = limit;
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const uploads = rawUploads();
  assert.ok(uploads.length > 1, `${uploads.length} parts`);
  const names = uploads.map((u, i) => `${id}.jsonl.part${i + 1}of${uploads.length}.gz`);
  assert.deepEqual(uploads.map((u) => u.filename), names);
  assert.equal(gunzipped(uploads), text);
  assert.ok(sessionLine(t).startsWith(`Transcript: ${uploads.map((u) => `[${u.filename}](${u.url})`).join(', ')}`), sessionLine(t));
});

test('a failed upload is noted and the card still lands', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ worktree: 'kan-1-add-thing' }, { commit: 'feat: add thing' }, ...ready] } });
  fake.state.uploadFails = true;
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  assert.equal(sessionLine(t),
    `Transcript: not uploaded — storage unavailable; kept on the VM at ${keptTranscript(t, id)}`);
  assert.ok(existsSync(keptTranscript(t, id)));
  assert.match(t.events(), /^KAN-1 watch: note — transcript not uploaded: storage unavailable$/m);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.ghState().prs.length, 1);
  assert.notEqual(await t.column('s'), 'Blocked');
});

test('a session stopped by a watcher shutdown still leaves its comment, with the VM copy of its transcript', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: one — hello' }, { sleep: 30_000 }] } });
  const controller = new AbortController();
  const running = runCycle({ ...t.opts, sleep: undefined, signal: controller.signal });
  await waitFor(() => t.events().includes('build: one — hello'), 'the session\'s first line');
  controller.abort();
  await running;
  const id = t.cardState('KAN-1').sessions[0];
  const mine = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(mine.length, 1, t.comments('s').join('\n'));
  assert.match(mine[0], new RegExp(`^🔧 temper: Session ${id} — stopped\n`));
  assert.match(mine[0], new RegExp(`\\nKeys: ${esc(NAMES.session('KAN-1', id))} \\(id \\S+, starts \\S+\\) \\S+ → \\S+\\n`));
  assert.equal(sessionLine(t), `Transcript: on the VM at ${keptTranscript(t, id)}`);
  assert.deepEqual(fake.state.uploads, []);
});

test('a missing transcript is noted in the session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  // Claude keeps its transcripts under CLAUDE_CONFIG_DIR when it is set; the fake writes under ~/.claude regardless.
  const env = { ...t.env, CLAUDE_CONFIG_DIR: join(t.base, 'claude-config') };
  assert.equal(await runCycle({ ...t.opts, env }), 'ran');
  assert.equal(sessionLine(t), 'Transcript: none found');
  assert.deepEqual(fake.state.uploads, []);
  assert.equal(await t.column('s'), 'Done');
});

test('no uploaded transcript contains a key, the bot password or the GitHub token', async () => {
  const fromGh = 'gho_FROM-GH-AUTH-555';
  const fromEnv = 'ghp_FROM-ENV-444';
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { emit: `found ${BOT_PASSWORD}, ${TOKEN}, ${fromEnv} and ${fromGh}` }, { sh: 'cat "$TEMPER_KANEO_KEY_FILE"' },
    ...done] } });
  const ghDir = join(t.base, 'auth-gh');
  fakeBin(ghDir, 'gh', `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${fromGh}\n`);
  const env = { ...t.env, PATH: `${ghDir}:${t.env.PATH}`, GH_TOKEN: fromEnv };
  assert.equal(await runCycle({ ...t.opts, env }), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const sessionKey = /key=([A-Za-z]{64})/.exec(readFileSync(keptTranscript(t, id), 'utf8'))?.[1];
  assert.ok(sessionKey, 'the session read its key into its transcript');
  const uploaded = gunzipped(fake.state.uploads);
  assert.match(uploaded, /found \[redacted\], \[redacted\], \[redacted\] and \[redacted\]/);
  for (const secret of [BOT_PASSWORD, TOKEN, fromEnv, fromGh, sessionKey, ...botKeys()]) {
    assert.ok(!uploaded.includes(secret), secret);
    assert.ok(!t.events().includes(secret), secret);
  }
});

test('a crashed session still gets its session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ exit: 3 }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('s').some((c) => /^🔧 temper: Session \S+ — crashed — 3\n/.test(c)), t.comments('s').join('\n'));
});

test('the old Duration comment is gone: tokens and cost are on the one session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, result()] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(!t.comments('s').some((c) => /Duration \d+ min/.test(c)), t.comments('s').join('\n'));
  assert.equal(t.comments('s').filter((c) => /tokens (in|unknown)/.test(c)).length, 1, t.comments('s').join('\n'));
});

test('a session that lingers after labelling its card ready-to-land is stopped after the grace, and not Blocked',
  async () => {
  const pidFile = join(tempDir('temper-daemon-'), 'pid');
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], limits: { endGraceMs: 200 },
    script: { '*': [{ daemon: pidFile }, { label: 'ready-to-land' }, { sleep: 60_000 }] },
  });
  const dockerBin = join(t.base, 'dockerbin');
  fakeBin(dockerBin, 'docker');
  try {
    assert.equal(await runCycle({ ...t.opts, env: { ...t.env, PATH: `${dockerBin}:${t.env.PATH}` } }), 'ran');
    const pid = Number(readFileSync(pidFile, 'utf8'));
    await waitFor(() => !alive(pid), 'the detached child to die', { tries: 40 });
    const card = await t.card('s');
    assert.notEqual(card.column, 'Blocked');
    assert.ok(card.labels.includes('ready-to-land'));
    assert.match(t.events(), /^KAN-1 watch: ended — stopped the session 200 ms after the card's end state$/m);
    assert.match(readFileSync(join(dockerBin, 'docker.calls'), 'utf8'),
      /--filter label=com\.docker\.compose\.project=temper-kan-1-card/);
  } finally {
    try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch { /* gone */ }
    rmSync(pidFile, { force: true });
  }
});

test('a progress line read after the session was reaped does not bring its card back to the status', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const go = join(t.base, 'go');
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({
    '*': [{ lateLine: 'check: gates — late', after: go }, ...done] }));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.status().current, null);
  writeFileSync(go, '');
  await waitFor(() => t.events().includes('KAN-1 check: gates — late'), 'the late line');
  assert.equal(t.status().current, null);
});

test('a stop deletes the session\'s key and posts its comment before anything else it tells Kaneo', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stopMs: 1500 },
    script: { '*': [{ emit: 'build: one — hello' }, { sleep: 30_000 }] } });
  const controller = new AbortController();
  const asked = [];
  const answers = silentFetch((url) => controller.signal.aborted && url.includes('/time-entry'));
  const fetch = (url, init) => {
    if (controller.signal.aborted) asked.push(`${init.method} ${String(url).split('/api/')[1].split('/').slice(0, 3).join('/')}`);
    return answers(url, init);
  };
  const running = runWatcher({ ...t.opts, sleep: undefined, pollMs: () => 60_000, signal: controller.signal, fetch });
  await waitFor(() => t.events().includes('build: one — hello'), 'the session\'s first line');
  controller.abort();
  await running;
  const id = t.cardState('KAN-1').sessions[0];
  const [comment] = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.match(comment, new RegExp(`\\nKeys: ${esc(NAMES.session('KAN-1', id))} \\(id \\S+, starts \\S+\\) \\S+ → \\S+\\n`));
  assert.match(t.events(), /time entry for KAN-1 failed/);
  const at = (what) => asked.findIndex((a) => a.startsWith(what));
  assert.ok(at('POST auth/api-key/delete') < at('POST comment/'), asked.join('\n'));
  assert.ok(at('POST comment/') > 0 && at('POST comment/') < at('POST time-entry'), asked.join('\n'));
});

test('a card session logs one time entry with its tokens and cost', async () => {
  const resultEvent = { total_cost_usd: 1.25, modelUsage: { a: { inputTokens: 1010, outputTokens: 205 } } };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, { resultEvent }] } });
  await runCycle(t.opts);
  const [entry, ...rest] = entriesOf(t, 's');
  assert.equal(rest.length, 0);
  assert.equal(entry.description, 'temper: card session — tokens in 1010 / out 205, $1.25');
  assert.ok(Date.parse(entry.startTime) <= Date.parse(entry.endTime));
  assert.equal(entry.userId, 'u_bot', 'written as AI Snr Dev');
  const sessions = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(sessions.length, 1);
  assert.match(sessions[0], /^Time \d+ min · tokens in 1010 \/ out 205 · cost \$1\.25 · fix round /m);
  assert.ok(!t.comments('s').some((c) => /Duration \d+ min/.test(c)), 'no second comment with the duration and cost');
});

test('a session with no result still logs its time, with its figures unknown', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }] } });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens unknown, cost unknown']);
  const sessions = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(sessions.length, 1);
  assert.match(sessions[0], /^Time \d+ min · tokens unknown · cost unknown · fix round /m);
  assert.doesNotMatch(sessions[0], /\$0\.00/);
});

test('a refused time entry is a note, and the card goes on', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  fake.state.refuseTimeEntries = true;
  await runCycle(t.opts);
  assert.match(t.events(), /watch: note — time entry for KAN-1 failed: /);
  assert.equal(await t.column('s'), 'Done');
  assert.equal(t.comments('s').filter((c) => /^🔧 temper: Session /.test(c)).length, 1);
});
