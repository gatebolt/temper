import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SANDBOX_DOCS, runProgram, writableBy } from '../lib/sandbox.ts';
import { main } from '../lib/vm/main.ts';
import { enable, unitPath, writeUnit } from '../lib/vm/service.ts';
import { GONE, INCUS, fakeVm, installed, knows } from './helpers/fake-vm.ts';
import { saveBot, web } from './helpers/fake-web.ts';
import { tempDir } from './helpers/temp-dir.ts';

process.env.TZ = 'UTC';

const OFF = "✓ sandbox — off: cards run on the VM as the watcher's user";
const ASKS_ON_ROOT = { skip: process.getuid?.() === 0 };

// The admin socket, as a file its mode makes writable or not.
function socket(mode = 0o600) {
  const file = join(tempDir('temper-incus-'), 'unix.socket');
  writeFileSync(file, '');
  chmodSync(file, mode);
  return file;
}

const incus = (changes: Record<string, string>) => knows({ ...INCUS, ...changes });
const fails = (text: string) => `echo 'Error: ${text}' >&2; exit 1`;
const answers = (body: object) => `echo '${JSON.stringify(body)}'`;
const server = (environment: object) =>
  answers({
    api_version: '1.0',
    auth: 'trusted',
    environment: { server_version: '7.7', kernel_version: '7.0.0-48-generic', storage: 'zfs', ...environment },
  });
const pool = (changes: object) =>
  answers({
    name: 'temper-cards',
    driver: 'zfs',
    config: { size: '90GiB', 'volume.zfs.use_refquota': 'true', 'zfs.pool_name': 'temper-cards' },
    status: 'Created',
    ...changes,
  });

type Options = { sandbox?: unknown; mode?: number; socketFile?: string; programs?: Record<string, string> };

async function ready({ sandbox = 'incus', mode = 0o600, socketFile = socket(mode), programs = {} }: Options = {}) {
  const net = web();
  const t = fakeVm({
    fetch: net.fetch,
    env: { INCUS_SOCKET: socketFile },
    // Missing, as a shell says it: install also looks in /usr/bin, where a CI runner has a real docker.
    programs: { docker: 'echo "docker: not found" >&2; exit 127', ...programs },
  });
  await writeUnit(t.vm, join(t.vm.env.PATH!, 'claude'));
  await enable(t.vm);
  installed(t.home);
  saveBot(t.home);
  const settings = join(t.home, '.config', 'temper');
  mkdirSync(settings, { recursive: true });
  writeFileSync(join(settings, 'watch.json'), JSON.stringify({ sandbox }));
  return t;
}

async function status(t: Awaited<ReturnType<typeof ready>>) {
  const code = await main(['status'], t.vm);
  return { code, checks: t.output().split('\n\n')[1] };
}

const shows = (checks: string, found: string, fix?: string) =>
  assert.ok(checks.includes(fix ? `  ✗ ${found}\n      Fix: ${fix}` : `  ✗ ${found}`), checks);

test('sandbox off: status shows the off line and runs no incus', async () => {
  const t = await ready({ sandbox: 'off' });
  const { checks } = await status(t);
  assert.ok(checks.includes(OFF), checks);
  assert.deepEqual(t.calls('incus'), []);
});

test('sandbox incus and ready: one ok line', async () => {
  const { code, checks } = await status(await ready());
  assert.ok(
    checks.includes(
      '✓ Sandbox incus: kernel 7.0, Incus 7.7, admin access, pool temper-cards, image temper-card, no Docker on the VM',
    ),
    checks,
  );
  assert.ok(!checks.includes('✗'), checks);
  assert.equal(code, 0);
});

test('an old kernel is broken', async () => {
  const t = await ready({
    programs: { incus: incus({ 'query /1.0': server({ kernel_version: '6.8.0-90-generic' }) }) },
  });
  const { code, checks } = await status(t);
  shows(checks, "The VM's kernel is 6.8, and Incus needs 6.12 or later", `${SANDBOX_DOCS}#the-vm`);
  assert.equal(code, 1);
});

test('incus missing, old, or not answering', async (t) => {
  const cases = [
    { incus: GONE, found: "Incus isn't installed", fix: `${SANDBOX_DOCS}#incus` },
    {
      incus: incus({ 'query /1.0': server({ server_version: '6.0.5' }) }),
      found: 'Incus is 6.0, and temper needs 7.7 or later',
      fix: `${SANDBOX_DOCS}#incus`,
    },
    {
      incus: incus({
        'query /1.0': fails(
          'Get "http://unix.socket/1.0": dial unix /var/lib/incus/unix.socket: connect: connection refused',
        ),
      }),
      found:
        'Incus doesn\'t answer: Error: Get "http://unix.socket/1.0": dial unix /var/lib/incus/unix.socket: connect: connection refused',
      fix: 'sudo systemctl start incus',
    },
    {
      incus: incus({ 'query /1.0': 'exit 1' }),
      found: "Incus doesn't answer: it ended with 1",
      fix: 'sudo systemctl start incus',
    },
  ];
  for (const c of cases) {
    await t.test(c.found, async () => {
      const { code, checks } = await status(await ready({ programs: { incus: c.incus } }));
      shows(checks, c.found, c.fix);
      assert.doesNotMatch(checks, /pool|image|Sandbox on/);
      assert.equal(code, 1);
    });
  }
});

test('restricted access is broken', async (t) => {
  const found = "The watcher's user has only restricted Incus access, not incus-admin";
  const fix = `${SANDBOX_DOCS}#the-watchers-incus-access`;
  await t.test('the admin socket is not writable', ASKS_ON_ROOT, async () => {
    const { code, checks } = await status(await ready({ mode: 0o400 }));
    shows(checks, found, fix);
    assert.doesNotMatch(checks, /pool|image/);
    assert.equal(code, 1);
  });
  await t.test("the pool's config is hidden", async () => {
    const { code, checks } = await status(
      await ready({ programs: { incus: incus({ 'query /1.0/storage-pools/temper-cards': pool({ config: null }) }) } }),
    );
    shows(checks, found, fix);
    assert.doesNotMatch(checks, /pool|image/);
    assert.equal(code, 1);
  });
  await t.test('incus itself is refused', async () => {
    const denied = fails(
      'Get "http://unix.socket/1.0": dial unix /var/lib/incus/unix.socket: connect: permission denied',
    );
    const { code, checks } = await status(await ready({ programs: { incus: incus({ 'query /1.0': denied }) } }));
    shows(checks, "The watcher's user can't use Incus", fix);
    assert.doesNotMatch(checks, /pool|image/);
    assert.equal(code, 1);
  });
});

test("access is judged by the groups of the watcher's service, not this shell's", ASKS_ON_ROOT, async (t) => {
  // `ps` tells the groups of the user's systemd, which the service has. This process owns the socket file.
  const withGroups = async (mode: number, groups: (gid: number) => string) => {
    const file = socket(mode);
    const { gid } = statSync(file);
    const ps = knows({ '-o egid=,supgid= -p 4242': `echo '${groups(gid)}'` });
    return status(await ready({ socketFile: file, programs: { ps } }));
  };
  await t.test('an owner gets only the owner bits, even with the group', async () => {
    const { code, checks } = await withGroups(0o060, (gid) => ` ${gid + 1} ${gid + 2},${gid}`);
    shows(checks, "The watcher's user has only restricted Incus access, not incus-admin");
    assert.equal(code, 1);
  });
  await t.test('an owner who may write has admin access, without the group', async () => {
    const { code, checks } = await withGroups(0o600, (gid) => ` ${gid + 1} ${gid + 2},${gid + 3}`);
    assert.ok(checks.includes(', admin access, '), checks);
    assert.equal(code, 0);
  });
});

// A socket owned by someone else can't be made in a test, so the rule is asked of directly.
test('owner, then group, then other: only the first that applies counts', () => {
  const me = 1000;
  const root = { uid: 0, gid: 990 };
  assert.equal(writableBy({ ...root, mode: 0o660 }, me, [1000, 990]), true);
  assert.equal(writableBy({ ...root, mode: 0o660 }, me, [1000]), false);
  assert.equal(writableBy({ ...root, mode: 0o602 }, me, [1000, 990]), false);
  assert.equal(writableBy({ ...root, mode: 0o602 }, me, [1000]), true);
  assert.equal(writableBy({ uid: me, gid: 990, mode: 0o066 }, me, [990]), false);
  assert.equal(writableBy({ uid: me, gid: 990, mode: 0o200 }, me, []), true);
});

test('pool missing, not ZFS, or without refquota', async (t) => {
  const path = 'query /1.0/storage-pools/temper-cards';
  const cases = [
    {
      answer: fails('Storage pool not found'),
      found: 'There is no Incus storage pool temper-cards',
      fix: `${SANDBOX_DOCS}#the-zfs-pool`,
    },
    {
      answer: pool({ driver: 'dir' }),
      found: 'The pool temper-cards uses dir, not ZFS',
      fix: `${SANDBOX_DOCS}#the-zfs-pool`,
    },
    {
      answer: pool({ config: { size: '90GiB' } }),
      found: "The pool temper-cards doesn't have volume.zfs.use_refquota=true",
      fix: 'incus storage set temper-cards volume.zfs.use_refquota=true',
    },
    {
      answer: fails('some other failure'),
      found: "Incus doesn't answer: Error: some other failure",
      fix: 'sudo systemctl start incus',
    },
  ];
  for (const c of cases) {
    await t.test(c.found, async () => {
      const { code, checks } = await status(await ready({ programs: { incus: incus({ [path]: c.answer }) } }));
      shows(checks, c.found, c.fix);
      assert.equal(code, 1);
    });
  }
});

test('image missing', async () => {
  const missing = fails('Image alias not found');
  const t = await ready({ programs: { incus: incus({ 'query /1.0/images/aliases/temper-card': missing }) } });
  const { code, checks } = await status(t);
  shows(checks, 'There is no image temper-card', `${SANDBOX_DOCS}#the-image`);
  assert.equal(code, 1);
});

test('Docker on the VM is broken only when the sandbox is incus', async () => {
  const found = 'Docker is installed on the VM, where it clashes with Incus';
  const docker = 'echo "Docker version 29.1.0, build 0000000"';
  const on = await status(await ready({ programs: { docker } }));
  shows(on.checks, found, `${SANDBOX_DOCS}#no-docker-on-the-vm`);
  assert.equal(on.code, 1);
  const off = await status(await ready({ sandbox: 'off', programs: { docker } }));
  assert.doesNotMatch(off.checks, /✗.*Docker/);
});

test('a bad watch key is fixed with temper boards', async () => {
  const t = await ready();
  writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), JSON.stringify({ watch: 'GateBolt/TEMPER' }));
  const { code, checks } = await status(t);
  shows(
    checks,
    '~/.config/temper/watch.json: watch must be a list of "<workspace>/<board>" strings',
    'correct the watch list with temper boards',
  );
  assert.equal(code, 1);
});

test('a bad watch.json is a broken check', async () => {
  const t = await ready({ sandbox: true });
  const { code, checks } = await status(t);
  shows(
    checks,
    '~/.config/temper/watch.json: sandbox must be one of "off", "incus"',
    'correct ~/.config/temper/watch.json',
  );
  assert.doesNotMatch(checks, /sandbox — off/);
  assert.deepEqual(t.calls('incus'), []);
  assert.equal(code, 1);
});

test("runProgram gives a program's output, and 127 for one that is missing", async () => {
  const bin = tempDir('temper-run-');
  const echo = join(bin, 'says');
  writeFileSync(echo, '#!/bin/sh\necho "out $*"\necho err >&2\nexit 3\n', { mode: 0o755 });
  const run = runProgram({ PATH: bin });
  assert.deepEqual(await run('says', ['a', 'b']), { status: 3, stdout: 'out a b\n', stderr: 'err\n' });
  assert.equal((await run('nothing-here', [])).status, 127);
});

test('install changes nothing while a sandbox check is broken', async () => {
  const missing = fails('Image alias not found');
  const t = await ready({ programs: { incus: incus({ 'query /1.0/images/aliases/temper-card': missing }) } });
  const unit = unitPath(t.home);
  rmSync(unit);
  const code = await main(['install'], t.vm);
  assert.equal(code, 1);
  assert.ok(t.output().includes('✗ There is no image temper-card'), t.output());
  assert.ok(t.output().includes('Nothing was changed. Fix this and run temper install again.'), t.output());
  assert.equal(existsSync(unit), false);
});

test('install with the sandbox off runs no incus', async () => {
  const t = await ready({ sandbox: 'off' });
  rmSync(unitPath(t.home));
  await main(['install'], t.vm);
  assert.deepEqual(t.calls('incus'), []);
});
