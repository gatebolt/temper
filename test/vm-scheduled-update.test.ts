import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { lockHolder } from '../lib/vm/lock.ts';
import { main } from '../lib/vm/main.ts';
import { readPause } from '../lib/vm/pause.ts';
import { readOutcome } from '../lib/vm/update-outcome.ts';
import { CARD, INSTALL, SWITCH, leavePause, onSleep, running } from './helpers/update-rig.ts';
import type { Options, Running } from './helpers/update-rig.ts';
import { holdLock, temperProcess } from './helpers/temper-process.ts';

process.env.TZ = 'UTC';

const scheduled = (t: Running) => main(['scheduled-update'], t.vm);
const events = (t: Running) => {
  try {
    return readFileSync(statePaths(t.home).events, 'utf8');
  } catch {
    return '';
  }
};
const settings = (t: Running, text: string) => {
  const file = `${t.home}/.config/temper/watch.json`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const nightly = async (options?: Options) => {
  const t = await running(options);
  return t;
};
const installs = (t: Running) => t.all().filter((c) => c.startsWith('npm install'));

describe('temper scheduled-update', { concurrency: 4 }, () => {
  test('a newer version with the same first number is installed and recorded as updated', async () => {
    const t = await nightly();
    assert.equal(await scheduled(t), 0, t.output());
    assert.equal(t.version(), '0.18.0');
    assert.deepEqual(readOutcome(t.home), {
      at: '2026-12-17T12:00:00.000Z',
      result: 'updated',
      from: '0.17.0',
      to: '0.18.0',
    });
    assert.match(events(t), /\n\S+ auto-update: updated — 0\.17\.0 → 0\.18\.0\n$/);
    assert.doesNotMatch(events(t), / update: updated/);
  });

  test('with nothing newer it records newest', async () => {
    const t = await nightly({ latest: 'echo 0.17.0' });
    assert.equal(await scheduled(t), 0, t.output());
    assert.equal(readOutcome(t.home)?.result, 'newest');
    assert.equal(readOutcome(t.home)?.to, '0.17.0');
    assert.match(events(t), /auto-update: nothing to do — 0\.17\.0 is the newest\n$/);
  });

  test('a new first number is skipped and recorded, and npm install never runs', async () => {
    const t = await nightly({ latest: 'echo 1.0.0' });
    assert.equal(await scheduled(t), 0, t.output());
    assert.equal(readOutcome(t.home)?.result, 'skipped');
    assert.equal(readOutcome(t.home)?.to, '1.0.0');
    assert.match(events(t), /auto-update: skipped — 1\.0\.0 is out; run temper update to install it\n$/);
    assert.deepEqual(installs(t), []);
    assert.equal(t.version(), '0.17.0');
  });

  test("an unreadable installed version records failed and doesn't update", async () => {
    const t = await nightly();
    rmSync(`${t.vm.pluginDir}/.claude-plugin/plugin.json`);
    assert.equal(await scheduled(t), 1);
    assert.equal(readOutcome(t.home)?.result, 'failed');
    assert.equal(readOutcome(t.home)?.why, "the installed version can't be read");
    assert.match(events(t), /auto-update: failed — the installed version can't be read\n$/);
    assert.deepEqual(installs(t), []);
  });

  test('a failed npm view records failed and changes nothing', async () => {
    const t = await nightly({ latest: "echo 'npm error code ENETDOWN' >&2; exit 1" });
    assert.equal(await scheduled(t), 1);
    assert.equal(readOutcome(t.home)?.result, 'failed');
    assert.match(events(t), /auto-update: failed — .*ENETDOWN[^\n]*\n$/);
    assert.deepEqual(installs(t), []);
    assert.equal(t.version(), '0.17.0');
  });

  test('a failed npm install records failed, and the old version runs again', async () => {
    const t = await nightly({ install: "echo 'npm error code ENOSPC' >&2; exit 1" });
    assert.equal(await scheduled(t), 1);
    assert.equal(readOutcome(t.home)?.result, 'failed');
    assert.equal(readOutcome(t.home)?.why, 'npm error code ENOSPC');
    assert.match(events(t), /\n\S+ auto-update: failed — npm error code ENOSPC\n$/);
    assert.equal(t.version(), '0.17.0');
    assert.deepEqual([t.state.enabled, t.state.active], [true, 'active']);
  });

  test('with the setting off it does nothing and records nothing', async () => {
    const t = await nightly();
    settings(t, '{"autoUpdate": "off"}');
    assert.equal(await scheduled(t), 0);
    assert.equal(t.output(), 'Auto-update is off: nothing done.');
    assert.equal(readOutcome(t.home), null);
    assert.equal(events(t), '');
    assert.deepEqual(t.did(), []);
  });

  test('a saved outcome with an unknown result is not read', async () => {
    const t = await nightly();
    const file = statePaths(t.home).autoUpdate;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ at: '2026-12-17T03:41:00.000Z', result: 'exploded' }));
    assert.equal(readOutcome(t.home), null);
  });

  test('an unreadable watch.json records failed and updates nothing', async () => {
    const t = await nightly();
    settings(t, '{nope');
    assert.equal(await scheduled(t), 1);
    assert.equal(readOutcome(t.home)?.result, 'failed');
    assert.match(readOutcome(t.home)?.why ?? '', /watch\.json is not valid JSON/);
    assert.match(events(t), /auto-update: failed — ~\/\.config\/temper\/watch\.json is not valid JSON/);
    assert.deepEqual(installs(t), []);
    assert.equal(t.version(), '0.17.0');
  });

  test('a secret in what npm said is hidden in the log and the saved outcome', async () => {
    const t = await nightly({ latest: "echo 'npm error token SECRETX rejected' >&2; exit 1" });
    t.vm.secrets.push('SECRETX');
    assert.equal(await scheduled(t), 1);
    assert.equal(readOutcome(t.home)?.result, 'failed');
    assert.match(readOutcome(t.home)?.why ?? '', /token .* rejected/);
    for (const seen of [events(t), JSON.stringify(readOutcome(t.home))]) {
      assert.doesNotMatch(seen, /SECRETX/);
    }
  });

  test('another command at work records failed: another command is at work', async (ctx) => {
    const other = await temperProcess(ctx, 'update');
    try {
      const t = await nightly();
      holdLock(t.home, 'update', other.pid);
      assert.equal(await scheduled(t), 1);
      assert.equal(readOutcome(t.home)?.why, 'another command is at work');
      assert.match(events(t), /auto-update: failed — another command is at work\n$/);
      assert.deepEqual(installs(t), []);
    } finally {
      await other.end();
    }
  });

  test('it waits for the card, logs the wait once, then updates', async () => {
    const t = await nightly();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    onSleep(t, [() => {}, () => t.seen()]);
    assert.equal(await scheduled(t), 0, t.output());
    const waits = events(t).match(/auto-update: waiting — LINK-20 is being built/g) ?? [];
    assert.equal(waits.length, 1);
    assert.match(events(t), /auto-update: updated — 0\.17\.0 → 0\.18\.0\n$/);
    assert.equal(t.version(), '0.18.0');
  });

  describe('the card being built waits for the usage limit to reset', () => {
    const waitsFor = { what: 'limit', until: '2026-12-23T12:00:00.000Z', ticket: 'LINK-20' };
    const why = 'LINK-20 waits for your usage limit to reset, and the next nightly run tries again';

    test('it gives up at once, ends its pause and the lock, and says so', async () => {
      const t = await nightly();
      t.report({ version: '0.17.0', current: CARD, watcherPaused: null, waitsFor });
      assert.equal(await scheduled(t), 1);
      assert.deepEqual([readPause(t.home), lockHolder(t.home)], [null, null]);
      assert.deepEqual([t.did(), t.version(), t.state.active], [[], '0.17.0', 'active']);
      assert.equal(readOutcome(t.home)?.why, why);
      assert.ok(events(t).endsWith(` auto-update: failed — ${why}\n`), events(t));
      t.seen();
      assert.equal(await scheduled(t), 0, t.output());
      assert.equal(t.version(), '0.18.0');
    });

    test('it gives up when the limit comes while it waits', async () => {
      const t = await nightly();
      t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
      onSleep(t, [() => t.report({ version: '0.17.0', current: CARD, watcherPaused: null, waitsFor })]);
      assert.equal(await scheduled(t), 1);
      assert.equal(readPause(t.home), null);
      assert.equal(readOutcome(t.home)?.why, why);
    });

    test('it gives up too when a quiet role cannot be looked at before the reset', async () => {
      const t = await nightly();
      const atLook = { ...waitsFor, what: 'limit-at-look' };
      t.report({ version: '0.17.0', current: CARD, watcherPaused: null, waitsFor: atLook });
      assert.equal(await scheduled(t), 1);
      assert.deepEqual([readPause(t.home), lockHolder(t.home)], [null, null]);
      assert.equal(
        readOutcome(t.home)?.why,
        "the role at work on LINK-20 is quiet and can't be looked at before your usage limit resets, and the next nightly run tries again",
      );
    });

    test("the user's pause stays", async () => {
      const t = await nightly();
      t.report({ version: '0.17.0', current: CARD, watcherPaused: null, waitsFor });
      leavePause(t, 0, 'user');
      assert.equal(await scheduled(t), 1);
      assert.equal(readPause(t.home)?.by, 'user');
      assert.equal(readOutcome(t.home)?.why, why);
    });

    for (const what of ['outage', 'outage-at-look'])
      test(`for an outage of Claude, which is short, it waits: ${what}`, async () => {
        const t = await nightly();
        const outage = { ...waitsFor, what };
        t.report({ version: '0.17.0', current: CARD, watcherPaused: null, waitsFor: outage });
        onSleep(t, [() => t.seen()]);
        assert.equal(await scheduled(t), 0, t.output());
        assert.equal(t.version(), '0.18.0');
      });

    test('temper update, typed by the user, waits', async () => {
      const t = await nightly();
      t.report({ version: '0.17.0', current: CARD, watcherPaused: null, waitsFor });
      onSleep(t, [() => {}, () => t.seen()]);
      assert.equal(await main(['update'], t.vm), 0, t.output());
      assert.match(t.output(), /Waiting for LINK-20 to finish\./);
      assert.equal(t.version(), '0.18.0');
    });
  });

  test('it never cuts the card off', async () => {
    const t = await nightly();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    let ended = -1;
    onSleep(t, [
      () => {
        ended = t.all().length;
        t.seen();
      },
    ]);
    assert.equal(await scheduled(t), 0, t.output());
    assert.ok(ended >= 0);
    assert.ok(t.all().indexOf(SWITCH('stop')) >= ended);
    assert.ok(t.all().indexOf(INSTALL) > t.all().indexOf(SWITCH('stop')));
  });

  test('scheduled-update is not listed in temper --help', async () => {
    const t = await nightly();
    assert.equal(await main(['--help'], t.vm), 0);
    assert.doesNotMatch(t.output(), /scheduled-update/);
  });
});
