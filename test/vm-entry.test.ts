import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { OutputClosed, runner } from '../lib/vm/context.ts';
import { main } from '../lib/vm/main.ts';
import { ROOT, fakeVm, installed } from './helpers/fake-vm.ts';
import { killAfter, stopAfter } from './helpers/stop-after.ts';
import { tempDir } from './helpers/temp-dir.ts';

const helper = (name: string) => import(pathToFileURL(join(ROOT, 'test', 'helpers', name)).href);
const { startFakeKaneo } = await helper('fake-kaneo.mjs');
const { waitFor } = await helper('wait-for.mjs');
const { alive } = await helper('alive.mjs');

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
    ['sandbox', 'temper: there is no command sandbox. temper --help lists them.'],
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

const ENV = { PATH: '/usr/bin:/bin', GREETING: 'hello' };
const never = new AbortController().signal;
const STUBBORN = 'trap "" TERM INT; echo so far; echo $$ >&2; while :; do sleep 0.1; done';

test('a program gets its arguments, environment and input, and its failure comes back as a result', async () => {
  const run = runner(ENV, never);
  const script = 'echo "$GREETING $1"; cat; echo oops >&2; exit 3';
  assert.deepEqual(await run('sh', ['-c', script, 'sh', 'a b'], { input: 'in' }), {
    status: 3,
    stdout: 'hello a b\nin',
    stderr: 'oops\n',
  });
  assert.equal((await run('no-such-program', [])).status, 127);
  assert.equal((await run('sh', ['-c', 'kill -TERM $$'])).status, 143);
  // More input than a pipe holds, to a program that reads none of it.
  assert.equal((await run('true', [], { input: 'x'.repeat(1_000_000) })).status, 0);
});

test('a program that ignores being told to end is killed at its timeout, and what it printed is kept', async () => {
  const r = await runner(ENV, never)('sh', ['-c', STUBBORN], { timeoutMs: 300 });
  assert.equal(r.status, 124);
  assert.equal(r.stdout, 'so far\n');
  const [why, pid] = r.stderr.split('\n');
  assert.equal(why, 'sh gave no answer in 0.3 s');
  assert.match(pid, /^\d+$/);
  assert.equal(alive(Number(pid)), false);
});

test('a program whose own child keeps its output open does not hold up the answer', async () => {
  const started = Date.now();
  const r = await runner(ENV, never)('sh', ['-c', 'echo so far; sleep 20; true'], { timeoutMs: 300 });
  assert.deepEqual([r.status, r.stdout], [124, 'so far\n']);
  assert.ok(Date.now() - started < 5000);
});

// A program that prints, leaves a process in a session of its own holding its output, and ends.
function leaves(ctx: TestContext, daemon: string) {
  const file = join(tempDir('temper-daemon-'), 'pid');
  killAfter(ctx, () => -Number(readFileSync(file, 'utf8')));
  return [
    '-e',
    `const child = require('node:child_process').spawn('sh', ['-c', ${JSON.stringify(daemon)}], { detached: true, stdio: 'inherit' });
child.unref();
require('node:fs').writeFileSync(${JSON.stringify(file)}, String(child.pid));
console.log('printed');`,
  ];
}
const SILENT = 'sleep 12';
const CHATTY = 'i=0; while [ $i -lt 240 ]; do echo more; i=$((i+1)); sleep 0.05; done';

test('a program that has ended is not waited for longer because something it left holds its output', async (ctx) => {
  for (const [daemon, limitMs] of [
    [SILENT, 1500],
    [CHATTY, 4000],
  ] as [string, number][]) {
    const started = Date.now();
    const r = await runner(ENV, never)(process.execPath, leaves(ctx, daemon));
    assert.ok(Date.now() - started < limitMs, `${daemon}: ${Date.now() - started} ms`);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^printed$/m);
  }
});

test('the timeout and Ctrl-C end the wait for what a program left behind', async (ctx) => {
  for (const daemon of [SILENT, CHATTY]) {
    const started = Date.now();
    const controller = new AbortController();
    const abort = setTimeout(() => controller.abort(), 500);
    const [timed, cancelled] = await Promise.all([
      runner(ENV, never)(process.execPath, leaves(ctx, daemon), { timeoutMs: 500 }),
      runner(ENV, controller.signal)(process.execPath, leaves(ctx, daemon)),
    ]);
    clearTimeout(abort);
    assert.ok(Date.now() - started < 1500, `${daemon}: ${Date.now() - started} ms`);
    for (const r of [timed, cancelled]) assert.match(r.stdout, /^printed$/m);
  }
});

test('what a program printed last is all there, however slowly it is read', async (ctx) => {
  let pid = 0;
  killAfter(ctx, () => -pid);
  // Longer than the wait for the last output, each time round.
  const busy = setInterval(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300), 0);
  try {
    const script = `head -c 100000 /dev/zero | tr '\\0' x; (trap '' HUP; exec sleep 12) &`;
    const r = await runner(ENV, never)('sh', ['-c', script], { onStart: (its) => (pid = its) });
    assert.deepEqual([r.status, r.stdout.length], [0, 100_000]);
  } finally {
    clearInterval(busy);
  }
});

test('an argument with a null byte is refused without being repeated', async () => {
  const r = await runner(ENV, never)('echo', ['SECRET\0x']);
  assert.deepEqual(r, { status: 126, stdout: '', stderr: 'an argument holds a null byte' });
});

test('Ctrl-C stops the program that runs, and no other starts unless it has to', async () => {
  const controller = new AbortController();
  const run = runner(ENV, controller.signal);
  const running = run('sh', ['-c', STUBBORN]);
  await run('sleep', ['0.3']);
  controller.abort();
  const r = await running;
  assert.equal(r.status, 130);
  const pid = r.stderr.split('\n')[1];
  assert.match(pid, /^\d+$/);
  assert.equal(alive(Number(pid)), false);
  assert.deepEqual(await run('echo', ['hi']), { status: 130, stdout: '', stderr: 'echo was cancelled' });
  assert.equal((await run('echo', ['hi'], { evenCancelled: true })).stdout, 'hi\n');
});

test('a reader that has gone away ends the command quietly', async (ctx) => {
  const file = join(tempDir('temper-talk-'), 'answers');
  const child = spawn(process.execPath, [join(ROOT, 'test', 'helpers', 'ask.ts'), 'talk', file]);
  stopAfter(ctx, child);
  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d;
  });
  await once(child.stdout, 'data');
  child.stdout.destroy();
  const [code] = await once(child, 'close');
  assert.deepEqual([code, stderr], [130, '']);

  const t = fakeVm({ programs: { systemctl: '/bin/sleep 20' } });
  installed(t.home);
  const ended = main(['start'], t.vm);
  await waitFor(() => t.calls('systemctl').length === 1, 'systemctl to run');
  t.cancel(new OutputClosed());
  assert.equal(await ended, 130);
  assert.equal(t.output(), '');
});

test('temper run --help prints help on any platform', () => {
  const r = temper('run', '--help');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Usage: temper run /);
});

// A copy of the plugin, whose version can change, on what looks like Linux under a user of its own, and polls without the wait.
async function copyOf(platform = 'linux') {
  const base = tempDir('temper-entry-');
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
  const saveBot = (password: string, mode = 0o600) => {
    writeFileSync(join(config, 'kaneo-bot'), `url=${kaneo.url}\nemail=ai-snr-dev@gatebolt.com\npassword=${password}\n`);
    chmodSync(join(config, 'kaneo-bot'), mode);
  };
  saveBot('bot-pass-SECRET');
  const preload = join(base, 'preload.mjs');
  writeFileSync(
    preload,
    `Object.defineProperty(process, 'platform', { value: '${platform}' });
process.getuid = () => 1000;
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
  return { plugin, manifest, bin, config, saveBot, run };
}

test('a temper that fails to load, or ends without an answer, never ends with 0', () => {
  const base = tempDir('temper-entry-');
  for (const file of ['bin/temper', 'bin/package.json', 'lib/preflight.cjs']) {
    cpSync(join(ROOT, file), join(base, file), { recursive: true });
  }
  mkdirSync(join(base, 'lib', 'bin'));
  writeFileSync(join(base, 'package.json'), '{"type": "module"}');
  for (const [body, status] of [
    ["throw new Error('broken build')", 1],
    ['await new Promise(() => {})', 13],
  ] as const) {
    writeFileSync(join(base, 'lib', 'bin', 'temper.ts'), body);
    assert.equal(spawnSync(process.execPath, [join(base, 'bin', 'temper'), 'run']).status, status, body);
  }
});

test('temper run exits 0 when it is told to stop', async () => {
  const t = await copyOf();
  const r = await t.run(['--claude', join(t.bin, 'claude')], (child) => child.kill('SIGTERM'));
  assert.equal(r.code, 0, r.stderr + r.events);
  assert.doesNotMatch(r.events, /watch: stopped/);
});

test('temper run warns that cards run unsandboxed, whatever watch.json says', async () => {
  const none = await copyOf();
  assert.match((await none.run([], (child) => child.kill('SIGTERM'))).stderr, /cards run unsandboxed/);
  const unreadable = await copyOf();
  writeFileSync(join(unreadable.config, 'watch.json'), '{ "sandbox": "off" }');
  const refused = await unreadable.run([], (child) => child.kill('SIGTERM'));
  assert.match(refused.stderr, /cards run unsandboxed/);
  assert.match(
    refused.events,
    /watch: stopped — ~\/\.config\/temper\/watch\.json: sandbox isn't a setting temper knows/,
  );
});

test('temper run exits 75 on a new version, so systemd starts it again', async () => {
  const t = await copyOf();
  const r = await t.run([], () => writeFileSync(t.manifest, '{"version": "0.18.0"}'));
  assert.equal(r.code, 75, r.stderr + r.events);
  assert.match(r.events, /watch: installed version changed from 0\.17\.0 to 0\.18\.0, restarting\n/);
});

test('temper run exits 1 and logs why when Kaneo refuses the sign-in', async () => {
  const t = await copyOf();
  t.saveBot('WRONG-SECRET');
  const r = await t.run();
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^temper: could not sign in as ai-snr-dev@gatebolt\.com: .*Check the email and password/m);
  assert.match(r.events, /watch: stopped — could not sign in as ai-snr-dev@gatebolt\.com: .*\n$/);
  assert.doesNotMatch(r.stderr + r.events, /WRONG-SECRET/);
});

test('temper run reads the version before any other module is loaded', async () => {
  const t = await copyOf();
  // Loading any of them now replaces the version, as an update at that moment would.
  for (const file of readdirSync(join(t.plugin, 'lib'), { recursive: true }).map(String)) {
    if (!file.endsWith('.ts') || ['version.ts', join('bin', 'temper.ts')].includes(file)) continue;
    appendFileSync(
      join(t.plugin, 'lib', file),
      `\n(await import('node:fs')).writeFileSync(${JSON.stringify(t.manifest)}, '{"version": "0.18.0"}');\n`,
    );
  }
  const r = await t.run();
  assert.equal(r.code, 75, r.stderr + r.events);
  assert.match(r.events, /watch: started — temper 0\.17\.0\n/);
});

test('temper run refuses a gh older than 2.50.0, saying how to upgrade, and a bot login file others can read', async () => {
  const old = await copyOf();
  writeFileSync(join(old.bin, 'gh'), '#!/bin/sh\necho "gh version 2.45.0 (2024-01-01)"\n');
  const r = await old.run();
  assert.equal(r.code, 1);
  assert.match(r.stderr, /needs gh 2\.50\.0 or newer; found 2\.45\.0\. .*install_linux\.md/);
  const open = await copyOf();
  open.saveBot('SECRET-PASS', 0o644);
  const refused = await open.run();
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /chmod 600/);
  assert.doesNotMatch(refused.stderr + refused.events, /SECRET-PASS/);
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
  install      Set up this VM, or check and repair that setup. Safe to run twice.
  status       Show whether everything is OK, and how to fix what isn't.
  pause        Finish the current card, then start no new ones. Open PRs are still followed.
  resume       Undo pause: start taking cards again.
  stop         Switch the watcher off now. A card being built is cut off and goes to Blocked.
  start        Undo stop: switch the watcher back on.
  update       Install the newest temper, and its plugins with it, after the current card.
  rotate       Replace the GitHub token or AI Snr Dev's Kaneo password.
  boards       Set which boards the watcher builds from, or show them.
  auto-update  Switch the nightly self-update on or off, or say which is set.
  limits       Show or set the stall time, the cost limit per card and the context limit.
  logs         Follow what the watcher is doing.
  tree         Show a build's agents as a live tree.
  session      Show a build's readable record, live.
  prune        Delete what finished cards and unlinked repos left on this VM.
  uninstall    Remove the watcher from this VM, and its files if you want.
`;
  assert.ok(t.output().includes(listed), t.output());
});

test("a command's own help works on any platform and does nothing", async () => {
  for (const name of [
    'install',
    'status',
    'pause',
    'resume',
    'stop',
    'start',
    'update',
    'rotate',
    'boards',
    'logs',
    'session',
    'prune',
    'uninstall',
  ]) {
    const t = fakeVm({ platform: 'darwin', uid: 0 });
    assert.equal(await main([name, '--help'], t.vm), 0);
    assert.match(t.output(), new RegExp(`^Usage: temper ${name}[ \n]`));
    assert.deepEqual(t.calls('systemctl'), []);
    assert.equal(existsSync(join(t.home, '.local')), false);
  }
});

test('the help that tells of a card being cut off says that it waits for the user', async () => {
  for (const name of ['install', 'stop', 'update', 'rotate']) {
    const t = fakeVm();
    assert.equal(await main([name, '--help'], t.vm), 0);
    const help = t.output().replace(/\s+/g, ' ');
    assert.match(help, /cut off and goes to Blocked, and is not built again until you act on its NEEDS YOU comment\./);
    assert.match(help, /A pull request being opened is opened after (temper|the next) start\./);
    assert.doesNotMatch(help, /built again later|picked up again/);
  }
});

test('the help of install says that a watcher that is switched off stays off', async () => {
  const t = fakeVm();
  assert.equal(await main(['install', '--help'], t.vm), 0);
  assert.match(t.output().replace(/\s+/g, ' '), / A watcher that temper stop switched off stays off\. /);
});

test('a command is refused on macOS, on any other platform but Linux, and as root, and does nothing', async () => {
  for (const [options, said] of [
    [{ platform: 'darwin' }, /^temper runs cards .* macOS is refused\.$/],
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
  assert.equal(t.stdout(), '');
});

test('no control character but tabs and newlines is printed, and none hides a secret', () => {
  const t = fakeVm();
  t.vm.secrets.push('SECRET');
  for (const print of [t.vm.out, t.vm.err]) print('a\x1b[2J\x07b\rc\x9b1m\x85\x7f\x00\td\ne SEC\x1bRET');
  assert.equal(t.stdout(), 'a[2Jbc1m\td\ne ***');
  assert.equal(t.stderr(), t.stdout());

  const odd = fakeVm();
  odd.vm.secrets.push('PASTED\x1bKEY', '\x07');
  odd.vm.out('sent PASTED\x1bKEY, or PASTEDKEY');
  assert.equal(odd.output(), 'sent ***, or ***');
});

test('a secret a command has in hand is in nothing it prints, an unexpected error included', async () => {
  const t = fakeVm();
  t.vm.secrets.push('SECRET');
  const now = () => {
    throw new TypeError('refused SECRET');
  };
  assert.equal(await main(['pause'], { ...t.vm, now }), 1);
  t.vm.out('kept SECRET');
  assert.equal(t.output(), 'temper: refused ***\nkept ***');

  const overlapping = fakeVm();
  overlapping.vm.secrets.push('abc', 'abcdef', 'two\nlines');
  overlapping.vm.out('abcdef abc');
  const fails = () => {
    throw new Error('refused two\nlines here');
  };
  await main(['pause'], { ...overlapping.vm, now: fails });
  assert.equal(overlapping.output(), '*** ***\ntemper: refused *** here');
});

test('the terminal is given back however a command ends', async () => {
  for (const argv of [[], ['nope'], ['resume'], ['start'], ['pause', '--nope']]) {
    const t = fakeVm();
    let closed = 0;
    await main(argv, { ...t.vm, term: { ...t.vm.term, close: () => closed++ } });
    assert.equal(closed, 1, argv.join(' '));
  }
});

test('a command cut short by Ctrl-C ends as cancelled', async () => {
  const t = fakeVm({ programs: { systemctl: 'while :; do /bin/sleep 0.1; done' } });
  installed(t.home);
  const code = main(['start'], t.vm);
  await waitFor(() => t.calls('systemctl').length === 1, 'systemctl to run');
  t.cancel();
  assert.equal(await code, 130);
  assert.equal(t.output(), 'Cancelled.');
});
