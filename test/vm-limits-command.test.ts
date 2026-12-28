import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { main } from '../lib/vm/main.ts';
import { KNOWN_SETTINGS, readWatchSettings } from '../lib/watch/settings.ts';
import { fakeVm } from './helpers/fake-vm.ts';

process.env.TZ = 'UTC';

function vm({ settings = '{}' }: { settings?: string | null } = {}) {
  const t = fakeVm();
  const file = join(t.home, '.config', 'temper', 'watch.json');
  if (settings !== null) {
    mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
    writeFileSync(file, settings);
  }
  return {
    ...t,
    file,
    read: () => readFileSync(file, 'utf8'),
    events: () => readFileSync(statePaths(t.home).events, 'utf8'),
    limits: (...args: string[]) => main(['limits', ...args], t.vm),
  };
}

const USAGE =
  'say which: temper limits stall <minutes>|off, temper limits cost <dollars>|off or temper limits context <tokens>|off';
const LATER = 'A running watcher uses it from its next card.';

test('no argument shows the stall time, the cost limit and the context limit in use', async () => {
  for (const [settings, said] of [
    ['{}', 'Stall: 15 min. Cost per card: off. Context: 200,000 tokens.'],
    ['{"stallMinutes": 5}', 'Stall: 5 min. Cost per card: off. Context: 200,000 tokens.'],
    [null, 'Stall: 15 min. Cost per card: off. Context: 200,000 tokens.'],
    [
      '{"stallMinutes": 30, "cardCostLimitUsd": 40, "contextTokens": 150000}',
      'Stall: 30 min. Cost per card: $40.00. Context: 150,000 tokens.',
    ],
  ] as const) {
    const t = vm({ settings });
    assert.equal(await t.limits(), 0);
    assert.equal(t.output(), said);
  }
});

test('stall 30 writes stallMinutes, keeps other settings and logs it', async () => {
  const t = vm({ settings: '{"cardCostLimitUsd": 40}' });
  assert.equal(await t.limits('stall', '30'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { cardCostLimitUsd: 40, stallMinutes: 30 });
  assert.equal(t.output(), `Stall set to 30 min. ${LATER}`);
  assert.match(t.events(), /limits: stall 30 min — set by temper limits stall 30\n$/);
});

test('cost 40 and cost 12.5 write cardCostLimitUsd', async () => {
  const t = vm();
  assert.equal(await t.limits('cost', '40'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { cardCostLimitUsd: 40 });
  assert.match(t.output(), new RegExp(`^Cost per card set to \\$40\\.00\\. ${LATER}$`));
  assert.match(t.events(), /limits: cost \$40\.00 — set by temper limits cost 40\n$/);
  assert.equal(await t.limits('cost', '12.5'), 0);
  assert.equal(JSON.parse(t.read()).cardCostLimitUsd, 12.5);
});

test('stall 040 is 40 and cost 12.50 is 12.5', async () => {
  const t = vm();
  assert.equal(await t.limits('stall', '040'), 0, t.output());
  assert.equal(await t.limits('cost', '12.50'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { stallMinutes: 40, cardCostLimitUsd: 12.5 });
});

test('stall off and cost off remove the key', async () => {
  const t = vm({ settings: '{"stallMinutes": 30, "cardCostLimitUsd": 40}' });
  assert.equal(await t.limits('stall', 'off'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { cardCostLimitUsd: 40 });
  assert.equal(t.output(), `Stall set to 15 min, the default. ${LATER}`);
  assert.match(t.events(), /limits: stall 15 min — set by temper limits stall off\n$/);
  const fifteen = vm({ settings: '{"stallMinutes": 15}' });
  assert.equal(await fifteen.limits('stall', 'off'), 0, fifteen.output());
  assert.equal(fifteen.output(), `Stall set to 15 min, the default. ${LATER}`);
  assert.equal(await t.limits('cost', 'off'), 0);
  assert.deepEqual(JSON.parse(t.read()), {});
  assert.match(t.output(), new RegExp(`Cost limit off\\. ${LATER}$`));
  assert.match(t.events(), /limits: cost off — set by temper limits cost off\n$/);
});

test('context 150000 writes contextTokens, keeps other settings and logs it', async () => {
  const t = vm({ settings: '{"cardCostLimitUsd": 40}' });
  assert.equal(await t.limits('context', '150000'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { cardCostLimitUsd: 40, contextTokens: 150_000 });
  assert.equal(t.output(), `Context limit set to 150,000 tokens. ${LATER}`);
  assert.match(t.events(), /limits: context 150,000 tokens — set by temper limits context 150000\n$/);
});

test('context 100000, the lowest value, is accepted', async () => {
  const t = vm();
  assert.equal(await t.limits('context', '100000'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { contextTokens: 100_000 });
});

test('context off removes the key and says the default', async () => {
  const t = vm({ settings: '{"stallMinutes": 30, "contextTokens": 150000}' });
  assert.equal(await t.limits('context', 'off'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { stallMinutes: 30 });
  assert.equal(t.output(), `Context limit set to 200,000 tokens, the default. ${LATER}`);
  assert.match(t.events(), /limits: context 200,000 tokens — set by temper limits context off\n$/);
});

test('setting the context limit it has says already and writes nothing', async () => {
  const text = '{"contextTokens": 150000}';
  const t = vm({ settings: text });
  assert.equal(await t.limits('context', '150000'), 0);
  assert.equal(t.output(), 'The context limit is already 150,000 tokens.');
  assert.equal(t.read(), text);
  const off = vm();
  assert.equal(await off.limits('context', 'off'), 0);
  assert.equal(off.output(), 'The context limit is already 200,000 tokens, the default.');
  assert.equal(off.read(), '{}');
  assert.equal(existsSync(statePaths(t.home).events), false);
  assert.equal(existsSync(statePaths(off.home).events), false);
});

test('a context limit that Claude Code would not use is refused with the lowest value, and nothing is written', async () => {
  const text = '{"contextTokens": 150000}';
  for (const value of ['99999', '0', '1.5', '200k', 'abc', '-5', '99999999999999999999']) {
    const t = vm({ settings: text });
    assert.equal(await t.limits('context', value), 1, value);
    assert.equal(
      t.stderr(),
      'context must be a whole number of tokens, or off. The lowest is 100,000, as Claude Code accepts no less',
    );
    assert.equal(t.read(), text);
  }
});

test('setting the value it has says already and writes nothing', async () => {
  const text = '{"stallMinutes": 30, "cardCostLimitUsd": 40}';
  const t = vm({ settings: text });
  assert.equal(await t.limits('stall', '30'), 0);
  assert.equal(t.output(), 'The stall limit is already 30 min.');
  assert.equal(await t.limits('cost', '40.00'), 0);
  assert.match(t.output(), /The cost limit is already \$40\.00\.$/);
  assert.equal(t.read(), text);
  const off = vm();
  assert.equal(await off.limits('stall', 'off'), 0);
  assert.equal(off.output(), 'The stall limit is already 15 min, the default.');
  assert.equal(await off.limits('cost', 'off'), 0);
  assert.match(off.output(), /The cost limit is already off\.$/);
  assert.equal(off.read(), '{}');
  assert.equal(existsSync(statePaths(off.home).events), false);
  assert.equal(existsSync(statePaths(t.home).events), false);
});

test('stall 1 is stored as it is', async () => {
  const t = vm();
  assert.equal(await t.limits('stall', '1'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { stallMinutes: 1 });
  assert.equal(t.output(), `Stall set to 1 min. ${LATER}`);
  assert.match(t.events(), /limits: stall 1 min — set by temper limits stall 1\n$/);
});

test('the help says what a stall time, a context limit and off do', async () => {
  const t = vm();
  assert.equal(await t.limits('--help'), 0);
  const lines = t
    .output()
    .split('\n')
    .map((line) => line.trim().replace(/ +/g, ' '));
  const help = lines.join(' ');
  assert.ok(
    help.includes(
      'stall <minutes> How long a role is quiet before temper looks at it, and then between looks: a whole number from 1. Off means 15.',
    ),
    help,
  );
  assert.ok(
    help.includes(
      "context <tokens> How full a role's memory may get: a whole number from 100000, the lowest that Claude Code accepts. Off means 200000.",
    ),
    help,
  );
  assert.ok(
    help.includes('off Removes the cost limit, or sets the stall time back to 15 and the context limit to 200000.'),
    help,
  );
  assert.match(help, /A running watcher uses new limits from its next card\.$/);
  assert.doesNotMatch(help, /no effect/i);
});

test('0 is refused with a pointer to off, for stall and cost, and nothing is written', async () => {
  const t = vm({ settings: '{"stallMinutes": 30}' });
  for (const [which, zero] of [
    ['stall', '0'],
    ['cost', '0'],
    ['cost', '0.0'],
    ['cost', '0.00'],
  ]) {
    assert.equal(await t.limits(which, zero), 1);
  }
  assert.match(t.stderr(), /0 isn't a stall time: temper limits stall off sets it back to 15 min/);
  assert.match(t.stderr(), /0 isn't a limit: temper limits cost off removes it/);
  assert.equal(t.read(), '{"stallMinutes": 30}');
});

test('bad values are refused and nothing is written', async () => {
  const text = '{"stallMinutes": 30}';
  for (const [which, value, said] of [
    ['stall', '-5', 'stall must be a positive whole number of minutes, or off'],
    ['stall', '2.5', 'stall must be a positive whole number of minutes, or off'],
    ['stall', 'abc', 'stall must be a positive whole number of minutes, or off'],
    ['cost', 'abc', 'cost must be a positive number of US dollars, in whole cents, or off'],
    ['stall', '99999999999999999999', 'stall must be a positive whole number of minutes, or off'],
    ['cost', '1e3', 'cost must be a positive number of US dollars, in whole cents, or off'],
    ['cost', '0.001', 'cost must be a positive number of US dollars, in whole cents, or off'],
    ['cost', '1000000000', 'cost must be a positive number of US dollars, in whole cents, or off'],
    ['cost', `1${'0'.repeat(400)}`, 'cost must be a positive number of US dollars, in whole cents, or off'],
    ['cost', '-1', 'cost must be a positive number of US dollars, in whole cents, or off'],
  ]) {
    const t = vm({ settings: text });
    assert.equal(await t.limits(which, value), 1, `${which} ${value}`);
    assert.match(t.stderr(), new RegExp(said));
    assert.equal(t.read(), text);
  }
});

test('a wrong shape is a usage error', async () => {
  for (const args of [['stall'], ['stall', '30', 'extra'], ['context'], ['speed', '3']]) {
    const t = vm();
    assert.equal(await t.limits(...args), 2, args.join(' '));
    assert.match(t.stderr(), new RegExp(USAGE.replace(/[|<>]/g, '\\$&')));
  }
});

test('an unreadable or linked watch.json changes nothing', async () => {
  const bad = vm({ settings: '{ nope' });
  assert.equal(await bad.limits('stall', '30'), 1);
  assert.match(bad.stderr(), /watch\.json/);
  assert.match(bad.stderr(), /Nothing was changed\./);
  assert.equal(bad.read(), '{ nope');

  const linked = vm({ settings: null });
  mkdirSync(join(linked.home, '.config', 'temper'), { recursive: true });
  const target = join(linked.home, 'elsewhere.json');
  writeFileSync(target, '{}');
  symlinkSync(target, linked.file);
  assert.equal(await linked.limits('stall', '30'), 1);
  assert.match(linked.stderr(), /~\/\.config\/temper\/watch\.json is a link; nothing was changed\./);
  assert.equal(readFileSync(target, 'utf8'), '{}');
});

test('every key limits writes to watch.json is one temper knows', async () => {
  const t = vm();
  const assertKnown = () => {
    const unknown = Object.keys(JSON.parse(t.read())).filter((key) => !KNOWN_SETTINGS.includes(key));
    assert.deepEqual(unknown, []);
    assert.doesNotThrow(() => readWatchSettings({ home: t.home }));
  };
  assert.equal(await t.limits('stall', '30'), 0, t.output());
  assert.equal(await t.limits('cost', '5'), 0, t.output());
  assert.equal(await t.limits('context', '150000'), 0, t.output());
  assertKnown();
  assert.equal(await t.limits('stall', 'off'), 0, t.output());
  assertKnown();
});
