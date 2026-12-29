import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { memoOf, resolveOptions } from '../lib/watch/options.ts';
import { readWatchSettings } from '../lib/watch/settings.ts';
import { tempDir } from './helpers/temp-dir.ts';
import { SETTINGS_LIST } from './helpers/watch-setup.mjs';

test('watch.json: stallMinutes and cardCostLimitUsd are read, null is off, bad values are refused', () => {
  const base = tempDir('temper-watch-settings-');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  const write = (text) => writeFileSync(join(base, '.config', 'temper', 'watch.json'), text);
  write('{"stallMinutes": 30, "cardCostLimitUsd": 40}');
  const read = readWatchSettings({ home: base });
  assert.equal(read.stallMinutes, 30);
  assert.equal(read.cardCostLimitUsd, 40);
  write('{"stallMinutes": null, "cardCostLimitUsd": null}');
  assert.equal(readWatchSettings({ home: base }).stallMinutes, null);
  assert.equal(readWatchSettings({ home: base }).cardCostLimitUsd, null);
  for (const bad of ['0', '-5', '2.5', '"30"', '1e20']) {
    write(`{"stallMinutes": ${bad}}`);
    assert.throws(() => readWatchSettings({ home: base }), /stallMinutes must be a positive whole number of minutes/, bad);
  }
  for (const bad of ['0', '-1', '"abc"', '1e999']) {
    write(`{"cardCostLimitUsd": ${bad}}`);
    assert.throws(() => readWatchSettings({ home: base }), /cardCostLimitUsd must be a positive number of US dollars/, bad);
  }
});

function watchJsonReader(text) {
  const base = tempDir('temper-watch-settings-');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), text);
  return () => readWatchSettings({ home: base });
}

test('watch.json: contextTokens is read, and null means the default', () => {
  assert.equal(watchJsonReader('{"contextTokens": 150000}')().contextTokens, 150_000);
  assert.equal(watchJsonReader('{"contextTokens": 100000}')().contextTokens, 100_000);
  assert.equal(watchJsonReader('{"contextTokens": null}')().contextTokens, null);
});

test('watch.json: a contextTokens that Claude Code would not use is refused by name', () => {
  for (const bad of ['5', '99999', '150000.5', '"150000"', '1e20']) {
    assert.throws(watchJsonReader(`{"contextTokens": ${bad}}`), {
      message: '~/.config/temper/watch.json: contextTokens must be a whole number of tokens, 100,000 or more',
    }, bad);
  }
});

test('a new contextTokens counts from the next options, and a build keeps the limit it began with', () => {
  const home = tempDir('temper-watch-settings-');
  const file = join(home, '.config', 'temper', 'watch.json');
  mkdirSync(join(home, '.config', 'temper'), { recursive: true });
  writeFileSync(file, '{}');
  const opts = { home, env: {} };
  const memo = memoOf(opts);
  const before = resolveOptions(opts, memo);
  assert.equal(before.limits.contextTokens, 200_000);
  writeFileSync(file, '{"contextTokens": 150000}');
  assert.equal(resolveOptions(opts, memo).limits.contextTokens, 150_000);
  assert.equal(before.limits.contextTokens, 200_000);
});

test('watch.json: a key temper does not know is refused, naming it and the file', () => {
  for (const key of ['sandbox', 'stallMinute']) {
    assert.throws(watchJsonReader(`{ "${key}": "off" }`),
      { message: `~/.config/temper/watch.json: ${key} isn't a setting temper knows; remove it ${SETTINGS_LIST}` });
  }
});

test('watch.json: several unknown keys are named together, in file order', () => {
  assert.throws(watchJsonReader('{ "sandbox": "incus", "stallMinutes": 5, "sandboxLimits": {} }'),
    { message: `~/.config/temper/watch.json: sandbox, sandboxLimits aren't settings temper knows; remove them ${SETTINGS_LIST}` });
});

test('watch.json: an unknown key is reported before a bad value', () => {
  assert.throws(watchJsonReader('{ "stallMinutes": "abc", "sandbox": "off" }'), /: sandbox isn't a setting temper knows/);
});

test('watch.json: every known key together loads', () => {
  const given = { cardCostLimitUsd: 12.5, stallMinutes: 30, contextTokens: 150_000, uploadLimitBytes: 1000,
    watch: ['o/app'], autoUpdate: 'off' };
  assert.deepEqual(watchJsonReader(JSON.stringify(given))(), given);
});

test('watch.json: missing gives the defaults, bad values a clear error', async () => {
  const base = tempDir('temper-watch-settings-');
  assert.deepEqual(readWatchSettings({ home: base }), { cardCostLimitUsd: null, stallMinutes: null, contextTokens: null,
    uploadLimitBytes: 10 * 1024 * 1024, watch: null, autoUpdate: 'on' });
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "cardCostLimitUsd": 3 }');
  assert.deepEqual(readWatchSettings({ home: base }), { cardCostLimitUsd: 3, stallMinutes: null, contextTokens: null,
    uploadLimitBytes: 10 * 1024 * 1024, watch: null, autoUpdate: 'on' });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "watch": ["GateBolt/*"] }');
  assert.deepEqual(readWatchSettings({ home: base }).watch, ['GateBolt/*']);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "watch": [] }');
  assert.throws(() => readWatchSettings({ home: base }), /watch must list at least one entry/);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ nope');
  assert.throws(() => readWatchSettings({ home: base }), /~\/\.config\/temper\/watch\.json is not valid JSON/);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "cardCostLimitUsd": -1 }');
  assert.throws(() => readWatchSettings({ home: base }), /cardCostLimitUsd must be a positive number/);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "uploadLimitBytes": 0 }');
  assert.throws(() => readWatchSettings({ home: base }), /uploadLimitBytes must be a positive number/);
  for (const notObject of ['[]', '[1]', 'null', '1', '"x"']) {
    writeFileSync(join(base, '.config', 'temper', 'watch.json'), notObject);
    assert.throws(() => readWatchSettings({ home: base }),
      { message: '~/.config/temper/watch.json must hold a JSON object' }, notObject);
  }
});

test('readWatchSettings reads autoUpdate: on unless set off, and takes only on or off', () => {
  const base = tempDir('temper-watch-autoupdate-');
  const file = join(base, '.config', 'temper', 'watch.json');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  assert.equal(readWatchSettings({ home: base }).autoUpdate, 'on');
  writeFileSync(file, '{}');
  assert.equal(readWatchSettings({ home: base }).autoUpdate, 'on');
  writeFileSync(file, '{"autoUpdate":"off"}');
  assert.equal(readWatchSettings({ home: base }).autoUpdate, 'off');
  for (const bad of ['"yes"', 'true', '1']) {
    writeFileSync(file, `{ "autoUpdate": ${bad} }`);
    assert.throws(() => readWatchSettings({ home: base }),
      { message: '~/.config/temper/watch.json: autoUpdate must be on or off' }, bad);
  }
});
