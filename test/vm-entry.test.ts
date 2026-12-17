import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runner } from '../lib/vm/context.ts';
import { main } from '../lib/vm/main.ts';
import { ROOT, fakeVm } from './helpers/fake-vm.ts';

const helper = (name: string) => import(pathToFileURL(join(ROOT, 'test', 'helpers', name)).href);
const { startFakeKaneo } = await helper('fake-kaneo.mjs');
const { waitFor } = await helper('wait-for.mjs');

const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const TEMPER = join(ROOT, 'bin', 'temper');
const temper = (...args: string[]) => spawnSync(process.execPath, [TEMPER, ...args], { encoding: 'utf8' });

test('no arguments and --help print the help, on any platform and as any user', async () => {
  for (const [argv, options] of [
    [[], {}],
    [['--help'], { platform: 'darwin' }],
    [['-h'], { uid: 0 }],
  ] as [string[], object][]) {
    const t = fakeVm(options);
    assert.equal(await main(argv, t.vm), 0);
    assert.match(t.output(), /^Usage: temper <command>/);
    assert.doesNotMatch(t.output(), /^ +run /m);
  }
});

test('--version prints the version, on any platform and as any user', async () => {
  const t = fakeVm({ platform: 'darwin', uid: 0 });
  assert.equal(await main(['--version'], t.vm), 0);
  assert.equal(t.output(), VERSION);
});

test('an unknown command or option is wrong usage, and is named', async () => {
  for (const [given, line] of [
    ['nope', 'temper: there is no command nope. temper --help lists them.'],
    ['--nope', 'temper: there is no option --nope. temper --help lists them.'],
    ['toString', 'temper: there is no command toString. temper --help lists them.'],
  ]) {
    const t = fakeVm();
    assert.equal(await main([given], t.vm), 2);
    assert.equal(t.output(), line);
  }
});

test('bin/temper passes on the exit code and prints to the right stream', () => {
  const help = temper();
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /^Usage: temper/);
  const version = temper('--version');
  assert.deepEqual([version.status, version.stdout, version.stderr], [0, `${VERSION}\n`, '']);
  const nope = temper('nope');
  assert.deepEqual([nope.status, nope.stdout], [2, '']);
  assert.match(nope.stderr, /nope/);
});

test('a program gets its arguments, environment and input, and its failure comes back as a result', () => {
  const run = runner({ PATH: '/usr/bin:/bin', GREETING: 'hello' });
  assert.deepEqual(run('sh', ['-c', 'echo "$GREETING $1"; cat; echo oops >&2; exit 3', 'sh', 'a b'], { input: 'in' }), {
    status: 3,
    stdout: 'hello a b\nin',
    stderr: 'oops\n',
  });
  assert.equal(run('no-such-program', []).status, 127);
  const slow = run('sleep', ['5'], { timeoutMs: 50 });
  assert.equal(slow.status, 124);
  assert.match(slow.stderr, /sleep gave no answer/);
  assert.equal(run('sh', ['-c', 'kill -TERM $$']).status, 143);
});

// A copy of the plugin, whose version can change, on what looks like Linux and polls without the wait.
async function copyOf(platform = 'linux') {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'temper-entry-')));
  const plugin = join(base, 'plugin');
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  for (const dir of ['bin', 'lib', '.claude-plugin']) cpSync(join(ROOT, dir), join(plugin, dir), { recursive: true });
  // Makes the copy's own .ts files modules, as package.json does here.
  writeFileSync(join(plugin, 'package.json'), '{"type": "module"}');
  const manifest = join(plugin, '.claude-plugin', 'plugin.json');
  writeFileSync(manifest, '{"version": "0.17.0"}');
  mkdirSync(bin);
  for (const [name, body] of [
    ['gh', 'echo "gh version 2.50.0 (2024-05-29)"'],
    ['claude', 'exit 0'],
  ]) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const kaneo = await startFakeKaneo({ token: 'tok' });
  const config = join(home, '.config', 'temper');
  mkdirSync(config, { recursive: true });
  const saveKey = (key: string) =>
    writeFileSync(join(config, 'kaneo'), `url=${kaneo.url}\nkey=${key}\n`, { mode: 0o600 });
  saveKey('tok');
  const preload = join(base, 'preload.mjs');
  writeFileSync(
    preload,
    `Object.defineProperty(process, 'platform', { value: '${platform}' });
const wait = globalThis.setTimeout;
globalThis.setTimeout = (run, ms, ...args) => wait(run, Math.min(ms, 100), ...args);
`,
  );
  const log = join(home, '.local', 'state', 'temper-watch', 'events.log');
  const events = () => (existsSync(log) ? readFileSync(log, 'utf8') : '');

  async function run(args: string[] = [], during: (child: ReturnType<typeof spawn>) => void = () => {}) {
    const child = spawn(
      process.execPath,
      ['--import', pathToFileURL(preload).href, join(plugin, 'bin', 'temper'), 'run', ...args],
      { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home }, stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    const exited = new Promise((resolve) => child.on('exit', resolve));
    try {
      await waitFor(() => events().includes('watch: started') || child.exitCode !== null, 'the watcher to start');
      during(child);
      await waitFor(() => child.exitCode !== null, 'the watcher to exit');
      return { code: await exited, stderr, events: events() };
    } finally {
      child.kill('SIGKILL');
      await kaneo.close();
    }
  }
  return { plugin, manifest, bin, saveKey, run };
}

test('temper run exits 0 when it is told to stop', async () => {
  const t = await copyOf();
  const r = await t.run(['--claude', join(t.bin, 'claude')], (child) => child.kill('SIGTERM'));
  assert.equal(r.code, 0, r.stderr + r.events);
  assert.doesNotMatch(r.events, /watch: stopped/);
});

test('temper run exits 75 on a new version, so systemd starts it again', async () => {
  const t = await copyOf();
  const r = await t.run([], () => writeFileSync(t.manifest, '{"version": "0.18.0"}'));
  assert.equal(r.code, 75, r.stderr + r.events);
  assert.match(r.events, /watch: installed version changed from 0\.17\.0 to 0\.18\.0, restarting\n$/);
});

test('temper run exits 1 and logs why when Kaneo refuses the key', async () => {
  const t = await copyOf();
  t.saveKey('SECRET-KEY');
  const r = await t.run();
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^temper: Kaneo rejected the token$/m);
  assert.match(r.events, /watch: stopped — Kaneo rejected the token\n$/);
  assert.doesNotMatch(r.stderr + r.events, /SECRET-KEY/);
});

test('temper run and temper-watch run read the version before any other module is loaded', async () => {
  for (const command of ['temper', 'temper-watch']) {
    const t = await copyOf();
    cpSync(join(ROOT, 'bin', command), join(t.plugin, 'bin', 'temper'));
    // Loading any of them now replaces the version, as an update at that moment would.
    for (const file of readdirSync(join(t.plugin, 'lib'), { recursive: true }).map(String)) {
      if (!file.endsWith('.ts') || ['version.ts', join('bin', `${command}.ts`)].includes(file)) continue;
      appendFileSync(
        join(t.plugin, 'lib', file),
        `\n(await import('node:fs')).writeFileSync(${JSON.stringify(t.manifest)}, '{"version": "0.18.0"}');\n`,
      );
    }
    const r = await t.run();
    assert.equal(r.code, 75, r.stderr + r.events);
    assert.match(r.events, /watch: started — temper 0\.17\.0\n/);
  }
});

test('temper run refuses macOS, and flags it does not know', async () => {
  const mac = await (await copyOf('darwin')).run();
  assert.equal(mac.code, 1);
  assert.match(mac.stderr, /macOS is refused/);
  assert.equal(mac.events, '');
  const flag = await (await copyOf()).run(['--clod', 'x']);
  assert.equal(flag.code, 2);
  assert.match(flag.stderr, /--clod/);
});

test('the help lists the commands in order, each with what it does', async () => {
  const t = fakeVm();
  await main([], t.vm);
  const listed = `
  pause      Finish the current card, then start no new ones. Open PRs are still followed.
  resume     Undo pause: start taking cards again.
  stop       Switch the watcher off now. A card being built is cut off and picked up again after start.
  start      Undo stop: switch the watcher back on.
`;
  assert.ok(t.output().includes(listed), t.output());
});

test("a command's own help works on any platform and does nothing", async () => {
  for (const name of ['pause', 'resume', 'stop', 'start']) {
    const t = fakeVm({ platform: 'darwin', uid: 0 });
    assert.equal(await main([name, '--help'], t.vm), 0);
    assert.match(t.output(), new RegExp(`^Usage: temper ${name}\n`));
    assert.deepEqual(t.calls('systemctl'), []);
    assert.equal(existsSync(join(t.home, '.local')), false);
  }
});

test('a command is refused on macOS, on any other platform but Linux, and as root, and does nothing', async () => {
  for (const [options, said] of [
    [{ platform: 'darwin' }, /^temper-watch runs cards .* macOS is refused\.$/],
    [{ platform: 'freebsd' }, /freebsd has none$/],
    [{ uid: 0 }, /root.*run it as the watcher's user$/],
  ] as [object, RegExp][]) {
    const t = fakeVm(options);
    assert.equal(await main(['pause'], t.vm), 1);
    assert.match(t.output(), said);
    assert.equal(existsSync(join(t.home, '.local')), false);
  }
});

test('an argument a command does not take is wrong usage', async () => {
  for (const extra of ['--now', 'LINK-20']) {
    const t = fakeVm();
    assert.equal(await main(['pause', extra], t.vm), 2);
    assert.ok(t.output().includes(extra), t.output());
    assert.match(t.output(), /temper pause --help says how to use it\.$/);
    assert.equal(existsSync(join(t.home, '.local')), false);
  }
});

test('an unexpected error prints one line and no stack', async () => {
  const t = fakeVm();
  const now = () => {
    throw new TypeError('it broke\nand here is more');
  };
  assert.equal(await main(['pause'], { ...t.vm, now }), 1);
  assert.equal(t.output(), 'temper: it broke');
});
