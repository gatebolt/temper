import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { main } from '../lib/vm/main.ts';
import { KNOWN_SETTINGS, readWatchSettings } from '../lib/watch/settings.ts';
import { timerPath, writeTimer, writeUnit } from '../lib/vm/service.ts';
import { fakeVm } from './helpers/fake-vm.ts';
import { tempDir } from './helpers/temp-dir.ts';

process.env.TZ = 'UTC';

// `settings` is watch.json's text, null for none. A watcher unit is installed unless `watcher` is false.
async function vm({ settings = '{}', watcher = true }: { settings?: string | null; watcher?: boolean } = {}) {
  const t = fakeVm();
  if (watcher) await writeUnit(t.vm, join(t.vm.env.PATH!, 'claude'));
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
    auto: (...args: string[]) => main(['auto-update', ...args], t.vm),
  };
}

test('no argument says it is on when watch.json has no autoUpdate', async () => {
  for (const [settings, said] of [
    ['{}', 'Auto-update: on.'],
    [null, 'Auto-update: on.'],
    ['{"autoUpdate": "off"}', 'Auto-update: off.'],
  ] as const) {
    const t = await vm({ settings });
    assert.equal(await t.auto(), 0);
    assert.equal(t.output(), said);
  }
});

test('off writes the setting, keeps the other settings, removes the timer and logs it', async () => {
  const t = await vm({ settings: '{"cardCostLimitUsd": 40}' });
  await writeTimer(t.vm);
  assert.equal(await t.auto('off'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { cardCostLimitUsd: 40, autoUpdate: 'off' });
  assert.equal(existsSync(timerPath(t.home)), false);
  assert.equal(t.state.timer, 'disabled');
  assert.match(t.events(), /auto-update: off — switched off by temper auto-update off\n$/);
  assert.match(t.output(), /Auto-update switched off: run temper update to update\.$/);
});

test('on writes the setting, creates and enables the timer and logs it', async () => {
  const t = await vm({ settings: '{"autoUpdate": "off", "cardCostLimitUsd": 40}' });
  assert.equal(await t.auto('on'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { cardCostLimitUsd: 40, autoUpdate: 'on' });
  assert.equal(existsSync(timerPath(t.home)), true);
  assert.equal(t.state.timer, 'enabled');
  assert.match(t.events(), /auto-update: on — switched on by temper auto-update on\n$/);
  assert.match(t.output(), /Auto-update switched on: temper updates itself each night after 03:00\.$/);
});

test('on without a watcher writes the setting and says install sets up the timer', async () => {
  const t = await vm({ settings: '{"autoUpdate": "off"}', watcher: false });
  assert.equal(await t.auto('on'), 0, t.output());
  assert.equal(JSON.parse(t.read()).autoUpdate, 'on');
  assert.equal(existsSync(timerPath(t.home)), false);
  assert.match(t.output(), /^No watcher is installed: temper install sets up the timer\./);
});

test('already on with the timer there changes nothing', async () => {
  const t = await vm({ settings: '{"autoUpdate": "on"}' });
  await writeTimer(t.vm);
  assert.equal(await t.auto('on'), 0);
  assert.equal(t.output(), 'Auto-update is already on.');
  assert.equal(t.read(), '{"autoUpdate": "on"}');
  assert.equal(existsSync(statePaths(t.home).events), false);
});

test('on again with the timer missing puts it back', async () => {
  const t = await vm({ settings: '{"autoUpdate": "on"}' });
  assert.equal(await t.auto('on'), 0, t.output());
  assert.equal(existsSync(timerPath(t.home)), true);
  assert.equal(t.state.timer, 'enabled');
  assert.match(t.output(), /Auto-update switched on/);
});

test('a bad argument is wrong usage (exit 2)', async () => {
  for (const args of [['maybe'], ['on', 'off'], ['--later']]) {
    const t = await vm();
    assert.equal(await t.auto(...args), 2, args.join(' '));
    assert.equal(t.read(), '{}');
  }
  const t = await vm();
  await t.auto('maybe');
  assert.match(t.stderr(), /^temper: say which: temper auto-update on or temper auto-update off\n/);
});

test('an unreadable watch.json changes nothing', async () => {
  const t = await vm({ settings: '{"autoUpdate": "sometimes"}' });
  assert.equal(await t.auto('off'), 1);
  assert.match(t.stderr(), /\nNothing was changed\.$/);
  assert.equal(t.read(), '{"autoUpdate": "sometimes"}');
  assert.equal(existsSync(timerPath(t.home)), false);
});

test('a linked watch.json changes nothing', async () => {
  const t = await vm({ settings: null });
  mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
  const elsewhere = join(tempDir('temper-elsewhere-'), 'watch.json');
  writeFileSync(elsewhere, '{"autoUpdate": "off"}');
  symlinkSync(elsewhere, t.file);
  assert.equal(await t.auto('on'), 1);
  assert.equal(t.stderr(), '~/.config/temper/watch.json is a link; nothing was changed.');
  assert.equal(readFileSync(elsewhere, 'utf8'), '{"autoUpdate": "off"}');
  assert.ok(lstatSync(t.file).isSymbolicLink());
});

test('every key auto-update writes to watch.json is one temper knows', async () => {
  const t = await vm();
  assert.equal(await t.auto('off'), 0, t.output());
  const keys = Object.keys(JSON.parse(t.read()));
  assert.deepEqual(
    keys.filter((key) => !KNOWN_SETTINGS.includes(key)),
    [],
  );
  assert.doesNotThrow(() => readWatchSettings({ home: t.home }));
});
