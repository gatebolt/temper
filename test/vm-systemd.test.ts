import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import {
  readUnit,
  removeTimer,
  timerFacts,
  timerPath,
  timerText,
  unitPath,
  updateUnitPath,
  updateUnitText,
  writeTimer,
  writeUnit,
} from '../lib/vm/service.ts';
import { ROOT, fakeVm } from './helpers/fake-vm.ts';
import { tempDir } from './helpers/temp-dir.ts';

const CLAUDE = '/home/watcher/.local/bin/claude';
const TIMER = [
  '[Unit]',
  'Description=temper nightly update',
  '',
  '[Timer]',
  'OnCalendar=*-*-* 03:00:00',
  'RandomizedDelaySec=1h',
  'Persistent=true',
  '',
  '[Install]',
  'WantedBy=timers.target',
  '',
].join('\n');

const line = (text: string, key: string) => new RegExp(`^${key}=.*$`, 'm').exec(text)?.[0];

describe('timer units', () => {
  test("writeTimer writes both units from the watcher's unit and enables the timer", async () => {
    const t = fakeVm();
    await writeUnit(t.vm, CLAUDE);
    await writeTimer(t.vm);
    const { node, script } = readUnit(t.home);
    const watcher = readFileSync(unitPath(t.home), 'utf8');
    const update = readFileSync(updateUnitPath(t.home), 'utf8');
    assert.equal(line(update, 'ExecStart'), `ExecStart="${node}" "${script}" "scheduled-update"`);
    assert.equal(line(update, 'Environment'), line(watcher, 'Environment'));
    assert.equal(readFileSync(timerPath(t.home), 'utf8'), TIMER);
    assert.deepEqual(
      t.order().filter((call) => call.startsWith('systemctl')),
      [
        'systemctl --user daemon-reload',
        'systemctl --user daemon-reload',
        'systemctl --user enable --now temper-update.timer',
      ],
    );
    assert.equal(t.state.timer, 'enabled');
  });

  test("writeTimer needs the watcher's unit to run the update as", async () => {
    const t = fakeVm();
    await assert.rejects(writeTimer(t.vm), { message: 'no watcher service to run the update as' });
    assert.equal(existsSync(timerPath(t.home)), false);
    assert.equal(existsSync(updateUnitPath(t.home)), false);
  });

  test('removeTimer disables and deletes both, and does nothing when they are gone', async () => {
    const t = fakeVm();
    await writeUnit(t.vm, CLAUDE);
    await writeTimer(t.vm);
    const before = t.order().length;
    await removeTimer(t.vm);
    assert.deepEqual(t.order().slice(before), [
      'systemctl --user disable --now temper-update.timer',
      'systemctl --user daemon-reload',
    ]);
    assert.equal(t.state.timer, 'disabled');
    assert.equal(existsSync(timerPath(t.home)), false);
    assert.equal(existsSync(updateUnitPath(t.home)), false);
    const after = t.order().length;
    await removeTimer(t.vm);
    assert.equal(t.order().length, after);
  });

  test('removeTimer deletes a service left without its timer, without asking systemd to disable the timer', async () => {
    const t = fakeVm();
    await writeUnit(t.vm, CLAUDE);
    await writeTimer(t.vm);
    rmSync(timerPath(t.home));
    const before = t.order().length;
    await removeTimer(t.vm);
    assert.deepEqual(t.order().slice(before), ['systemctl --user daemon-reload']);
    assert.equal(existsSync(updateUnitPath(t.home)), false);
  });

  test('timerFacts throws when systemd cannot be asked, and asks nothing without a timer file', async () => {
    const t = fakeVm();
    t.state.fail = 'Failed to connect to bus';
    assert.deepEqual(await timerFacts(t.vm), { installed: false, enabled: false, next: null });
    assert.deepEqual(t.calls('systemctl'), []);
    t.state.fail = '';
    await writeUnit(t.vm, CLAUDE);
    await writeTimer(t.vm);
    t.state.fail = 'Failed to connect to bus';
    await assert.rejects(timerFacts(t.vm), /Failed to connect to bus/);
  });

  test('timerFacts reads the next run in UTC', async () => {
    const t = fakeVm();
    assert.deepEqual(await timerFacts(t.vm), { installed: false, enabled: false, next: null });
    await writeUnit(t.vm, CLAUDE);
    await writeTimer(t.vm);
    assert.deepEqual(await timerFacts(t.vm), { installed: true, enabled: true, next: '2026-12-18T03:22:00.000Z' });
    t.state.next = 'Sat 2026-12-19 03:41:07 UTC';
    assert.equal((await timerFacts(t.vm)).next, '2026-12-19T03:41:07.000Z');
  });
});

const SYSTEMD = join(ROOT, 'test', 'systemd');

function docker(args: string[]) {
  const r = spawnSync('docker', args, { encoding: 'utf8' });
  if (r.error) throw r.error;
  return r;
}

// Builds the image once per Dockerfile; Docker keeps it after that.
function systemdImage(): string {
  const why = (() => {
    try {
      const r = docker(['info']);
      return r.status === 0 ? null : r.stderr.trim() || `docker info ended with ${r.status}`;
    } catch (err) {
      return (err as Error).message;
    }
  })();
  if (why !== null) throw new Error(`Docker is needed for the systemd check: ${why.split('\n')[0]}`);
  const sha = createHash('sha256')
    .update(readFileSync(join(SYSTEMD, 'Dockerfile'), 'utf8'))
    .digest('hex');
  const image = `temper-systemd-check:${sha}`;
  const built = docker(['build', '-q', '-t', image, SYSTEMD]);
  assert.equal(built.status, 0, built.stderr);
  return image;
}

describe('real systemd', { timeout: 5 * 60_000 }, () => {
  test('systemd takes both units and the schedule as written', () => {
    const image = systemdImage();
    const units = tempDir('temper-units-');
    writeFileSync(join(units, 'temper-update.timer'), timerText());
    writeFileSync(
      join(units, 'temper-update.service'),
      updateUnitText({ node: '/usr/bin/true', script: '/usr/bin/true', folders: '/usr/bin:/bin' }),
    );
    const run = (...args: string[]) => docker(['run', '--rm', '-v', `${units}:/units:ro`, image, ...args]);

    const verify = run('systemd-analyze', 'verify', '/units/temper-update.timer', '/units/temper-update.service');
    assert.equal(verify.status, 0, verify.stderr);
    assert.equal(verify.stderr, '');

    const calendar = run('systemd-analyze', 'calendar', '*-*-* 03:00:00');
    assert.equal(calendar.status, 0, calendar.stderr);
    assert.match(calendar.stdout, /^\s*Normalized form: \*-\*-\* 03:00:00$/m);
  });
});
