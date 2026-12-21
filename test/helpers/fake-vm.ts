import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { statePaths } from '../../lib/paths.ts';
import { hiding, runner, spawner } from '../../lib/vm/context.ts';
import type { Vm } from '../../lib/vm/context.ts';
import { Cancelled, NoTerminal } from '../../lib/vm/terminal.ts';
import { tempDir } from './temp-dir.ts';

export const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
export const NOON = Date.UTC(2026, 11, 17, 12);

type Service = {
  enabled: boolean;
  active: string;
  fail: string;
  exit: string;
  comes: string;
  timer: 'enabled' | 'disabled';
  watchdog: 'enabled' | 'disabled';
  next: string;
};
// An Error is thrown in place of an answer, as `new Cancelled()` is for Ctrl-C.
type Answer = string | Error;
type Options = Partial<Pick<Vm, 'platform' | 'uid' | 'user' | 'pluginDir' | 'fetch'>> & {
  tty?: boolean;
  // Whether stdout is a terminal, which a live view redraws. clear() records the line <clear>.
  screen?: boolean;
  cwd?: string;
  answers?: Answer[];
  env?: NodeJS.ProcessEnv;
  now?: number;
  // Shell for a program's own behaviour, in place of the one below. Each call is recorded either way.
  // GONE is a program that isn't installed.
  programs?: Record<string, string>;
  // Keeps temper's own limits on how long a program may take. On a busy machine even a fake one can take longer.
  limits?: boolean;
};

// Its state is the shell file `systemctl.state`, so it outlives a call. What isn't faked fails loudly.
const SYSTEMCTL = `
here="\${0%/*}"
. "$here/systemctl.state"
save() { printf "enabled=%s\\nactive=%s\\nfail='%s'\\nexit=%s\\ncomes=%s\\ntimer=%s\\nwatchdog=%s\\nnext='%s'\\n" "$enabled" "$active" "$fail" "$exit" "$comes" "$timer" "$watchdog" "$next" > "$here/systemctl.state"; }
[ -z "$fail" ] || { echo "$fail" >&2; exit 1; }
# A file watchdog.fail beside it makes switching the watchdog on fail with its text.
case "$*" in '--user enable temper-watchdog'|'--user enable --now temper-watchdog'|'--user restart temper-watchdog')
  [ ! -e "$here/watchdog.fail" ] || { /bin/cat "$here/watchdog.fail" >&2; exit 1; } ;; esac
unit() { [ -e "$HOME/.config/systemd/user/temper-watch.service" ] || { echo "Unit file temper-watch.service does not exist." >&2; exit 1; }; }
timerfile() { [ -e "$HOME/.config/systemd/user/temper-update.timer" ] || { echo "Unit file temper-update.timer does not exist." >&2; exit 1; }; }
case "$*" in
  '--user is-active temper-watch') echo "$active"; [ "$active" = active ] || exit 3 ;;
  '--user is-enabled temper-watch') unit; [ "$enabled" = true ] && echo enabled || { echo disabled; exit 1; } ;;
  '--user enable --now temper-watch') unit; enabled=true; active=active; save ;;
  '--user disable --now temper-watch') unit; enabled=false; active=inactive; save ;;
  '--user start temper-watch') unit; [ "$active" = active ] || active=$comes; save ;;
  '--user restart temper-watch') unit; active=$comes; save ;;
  # A service that runs goes on when its file is deleted.
  '--user stop temper-watch') [ "$active" = active ] || unit; active=inactive; save ;;
  '--user daemon-reload') ;;
  # The user's own systemd, whose groups the watcher's service has. A test gives a ps to say what they are.
  'show user@'*'.service -p MainPID --value') echo 4242 ;;
  '--user show-environment') /bin/cat "$HOME/manager-env" 2>/dev/null || true ;;
  '--user show temper-watch -p ActiveEnterTimestamp --value')
    [ "$TZ" = UTC ] || { echo "fake systemctl: show needs TZ=UTC" >&2; exit 64; }
    [ "$active" != active ] || echo 'Thu 2026-12-17 09:12:00 UTC' ;;
  '--user show temper-watch -p ExecMainStatus --value') echo "$exit" ;;
  '--user enable --now temper-watchdog') [ -e "$HOME/.config/systemd/user/temper-watchdog.service" ] || { echo "Unit file temper-watchdog.service does not exist." >&2; exit 1; }; watchdog=enabled; save ;;
  '--user enable temper-watchdog') [ -e "$HOME/.config/systemd/user/temper-watchdog.service" ] || { echo "Unit file temper-watchdog.service does not exist." >&2; exit 1; }; watchdog=enabled; save ;;
  '--user restart temper-watchdog') [ -e "$HOME/.config/systemd/user/temper-watchdog.service" ] || { echo "Unit file temper-watchdog.service does not exist." >&2; exit 1; }; echo restarted >> "$here/watchdog.restarts" ;;
  '--user disable --now temper-watchdog') watchdog=disabled; save ;;
  '--user is-active temper-watchdog') [ "$watchdog" = enabled ] && echo active || { echo inactive; exit 3; } ;;
  '--user is-enabled temper-watchdog') echo "$watchdog"; [ "$watchdog" = enabled ] || exit 1 ;;
  '--user enable --now temper-update.timer') timerfile; timer=enabled; save ;;
  '--user disable --now temper-update.timer') timer=disabled; save ;;
  '--user is-enabled temper-update.timer') echo "$timer"; [ "$timer" = enabled ] || exit 1 ;;
  '--user show temper-update.timer -p NextElapseUSecRealtime --value')
    [ "$TZ" = UTC ] || { echo "fake systemctl: show needs TZ=UTC" >&2; exit 64; }
    [ "$timer" != enabled ] || echo "$next" ;;
  *) echo "fake systemctl: $*" >&2; exit 64 ;;
esac`;

const only = (args: string, prints: string) => `
[ "$*" = '${args}' ] || { echo "fake \${0##*/}: $*" >&2; exit 64; }
echo '${prints}'`;

// Each call this program knows, as a shell pattern, and what it runs.
export const knows = (calls: Record<string, string>) => `
case "$*" in
${Object.entries(calls)
  .map(([args, runs]) => `  '${args}') ${runs} ;;`)
  .join('\n')}
  *) echo "fake \${0##*/}: $*" >&2; exit 64 ;;
esac`;

export const GIT = {
  '--version': "echo 'git version 2.43.0'",
  'config --global user.name': "echo 'Test Watcher'",
  'config --global user.email': "echo 'watcher@example.com'",
};
// As the real one: a token in the environment comes before the stored one.
export const STORED_TOKEN = 'github_pat_stored';
export const GH = {
  '--version': "echo 'gh version 2.107.0 (2026-11-30)'",
  'auth status --hostname github.com': `echo 'github.com
  ✓ Logged in to github.com account watcher (/home/watcher/.config/gh/hosts.yml)
  - Active account: true'`,
  'auth token --hostname github.com': `echo "\${GH_TOKEN:-\${GITHUB_TOKEN:-${STORED_TOKEN}}}"`,
};
// A gh whose active account is in the system's keyring, beside another one in its file. It says so on stderr and fails, as
// an older one does when the token of either doesn't work.
export const IN_KEYRING = `echo 'github.com
  ✓ Logged in to github.com account other (/home/watcher/.config/gh/hosts.yml)
  - Active account: false

  ✓ Logged in to github.com account watcher (keyring)
  - Active account: true' >&2; exit 1`;
const plugin = (name: string) => ({
  id: `${name}@claude-plugins-official`,
  version: '1.0.0',
  scope: 'user',
  enabled: true,
  installPath: `/plugins/${name}`,
});
export const PLUGINS = [plugin('superpowers'), plugin('mattpocock-skills')];
export const CLAUDE = {
  '--version': "echo '2.1.351 (Claude Code)'",
  'auth status': "echo '{}'",
  'plugin list --json': `echo '${JSON.stringify(PLUGINS)}'`,
};
// Without these settings the real one writes a log file, whatever it is asked.
const QUIET = '[ "$npm_config_logs_max" = 0 ] && [ "$npm_config_update_notifier" = false ] || exit 65; ';
export const NPM = { '--version': `${QUIET}echo '11.6.1'`, 'prefix -g': `${QUIET}echo "$HOME/.npm-global"` };

// As `incus query` answers on a VM ready for sandboxing. A failure prints `Error: <text>` and exits 1, as the real one does.
export const INCUS = {
  'query /1.0': `echo '${JSON.stringify({
    api_version: '1.0',
    auth: 'trusted',
    environment: { server_version: '7.7', kernel_version: '7.0.0-48-generic', storage: 'zfs' },
  })}'`,
  'query /1.0/storage-pools/temper-cards': `echo '${JSON.stringify({
    name: 'temper-cards',
    driver: 'zfs',
    config: { size: '90GiB', 'volume.zfs.use_refquota': 'true', 'zfs.pool_name': 'temper-cards' },
    status: 'Created',
  })}'`,
  'query /1.0/images/aliases/temper-card': `echo '${JSON.stringify({
    name: 'temper-card',
    target: 'a'.repeat(64),
    type: 'container',
  })}'`,
};

export const GONE = 'gone';
const PROGRAMS: Record<string, string> = {
  systemctl: SYSTEMCTL,
  loginctl: only('show-user watcher -p Linger', 'Linger=yes'),
  journalctl: `
case "$*" in
  --version) echo 'systemd 255 (255.4-1ubuntu8.11)' ;;
  '--user -u temper-watch --since @'*) printf '%s\\n' '-- No entries --' 'temper: Kaneo rejected the key' ;;
  *) echo "fake journalctl: $*" >&2; exit 64 ;;
esac`,
  npm: knows(NPM),
  git: knows(GIT),
  gh: knows(GH),
  claude: knows(CLAUDE),
  docker: only('--version', 'Docker version 29.1.0, build 0000000'),
  incus: knows(INCUS),
};

// Records a call before the program's own part runs: each argument, ended by a null byte, and the standard input.
const RECORD = `
n=0
/bin/mkdir -p "$0.calls"
until /bin/mkdir "$0.calls/$n" 2>/dev/null; do n=$((n+1)); done
[ $# = 0 ] || printf '%s\\0' "$@" > "$0.calls/$n/args"
/bin/cat > "$0.calls/$n/input"
printf '%s\\n' "\${0##*/} $*" >> "\${0%/*}/order"
exec < "$0.calls/$n/input"`;

// macOS takes a tenth of a second to check a file it runs for the first time, so VMs share theirs, through links.
// Read-only: a test that wrote to its own would change everyone's.
const shared = tempDir('temper-programs-');
const scripts = new Map<string, string>();
function scriptFile(body: string) {
  const known = scripts.get(body);
  if (known) return known;
  const file = join(shared, String(scripts.size));
  writeFileSync(file, `#!/bin/sh${RECORD}\n${body}\n`, { mode: 0o555 });
  scripts.set(body, file);
  return file;
}

// Puts fake programs in a folder: the usual ones, with `changes` made.
export function putPrograms(folder: string, changes: Record<string, string> = {}) {
  mkdirSync(folder, { recursive: true });
  for (const [name, body] of Object.entries({ ...PROGRAMS, ...changes })) {
    if (body !== GONE) symlinkSync(scriptFile(body), join(folder, name));
  }
}

type Call = { args: string[]; input: string };

// A VM in a temp home. Commands run for real, against fake programs: PATH holds nothing else.
export function fakeVm(options: Options = {}) {
  const base = tempDir('temper-vm-');
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  mkdirSync(home);
  putPrograms(bin, options.programs);
  const serviceFile = join(bin, 'systemctl.state');
  const readService = (): Service => {
    const of = (name: string) => new RegExp(`^${name}='?(.*?)'?$`, 'm').exec(readFileSync(serviceFile, 'utf8'))![1];
    return {
      enabled: of('enabled') === 'true',
      active: of('active'),
      fail: of('fail'),
      exit: of('exit'),
      comes: of('comes'),
      timer: of('timer') as Service['timer'],
      watchdog: of('watchdog') as Service['watchdog'],
      next: of('next'),
    };
  };
  const saveService = (s: Service) =>
    writeFileSync(
      serviceFile,
      `enabled=${s.enabled}\nactive=${s.active}\nfail='${s.fail}'\nexit=${s.exit}\ncomes=${s.comes}\n` +
        `timer=${s.timer}\nwatchdog=${s.watchdog}\nnext='${s.next}'\n`,
    );
  saveService({
    enabled: false,
    active: 'inactive',
    fail: '',
    exit: '0',
    comes: 'active',
    timer: 'disabled',
    watchdog: 'disabled',
    next: 'Fri 2026-12-18 03:22:00 UTC',
  });
  // The service as systemd has it. `fail` makes every systemctl call fail with that message.
  const state = {
    get enabled() {
      return readService().enabled;
    },
    set enabled(enabled) {
      saveService({ ...readService(), enabled });
    },
    get active() {
      return readService().active;
    },
    set active(active) {
      saveService({ ...readService(), active });
    },
    get fail() {
      return readService().fail;
    },
    set fail(fail) {
      saveService({ ...readService(), fail });
    },
    get exit() {
      return readService().exit;
    },
    set exit(exit) {
      saveService({ ...readService(), exit });
    },
    // What a start or restart makes of it.
    set comes(comes: string) {
      saveService({ ...readService(), comes });
    },
    // The nightly update's timer, and when it says it runs next while enabled.
    get timer() {
      return readService().timer;
    },
    set timer(timer) {
      saveService({ ...readService(), timer });
    },
    // The watchdog's own service: its file's presence is the test's to check.
    get watchdog() {
      return readService().watchdog;
    },
    set watchdog(watchdog) {
      saveService({ ...readService(), watchdog });
    },
    get next() {
      return readService().next;
    },
    set next(next) {
      saveService({ ...readService(), next });
    },
  };

  const lines: string[] = [];
  const printed = { out: [] as string[], err: [] as string[] };
  const secrets: string[] = [];
  const print = (to: 'out' | 'err') =>
    hiding(secrets, (line) => {
      lines.push(line);
      printed[to].push(line);
    });
  const answers = [...(options.answers ?? [])];
  const answer = (question: string) => {
    if (options.tty === false) throw new NoTerminal();
    lines.push(question);
    const next = answers.shift();
    if (next === undefined) throw new Error(`the test has no answer for: ${question}`);
    if (next instanceof Error) throw next;
    return next;
  };
  const controller = new AbortController();
  let clock = options.now ?? NOON;
  const env = { PATH: bin, HOME: home, USER: 'watcher', ...options.env };
  const runs = runner(env, controller.signal);
  const run: Vm['run'] = (cmd, args, opts) =>
    runs(cmd, args, options.limits ? opts : { ...opts, timeoutMs: undefined });
  const vm: Vm = {
    home,
    env,
    cwd: options.cwd ?? home,
    platform: options.platform ?? 'linux',
    uid: options.uid ?? 1000,
    user: options.user ?? 'watcher',
    pluginDir: options.pluginDir ?? ROOT,
    out: print('out'),
    err: print('err'),
    screen: {
      isTTY: options.screen ?? false,
      clear: () => {
        lines.push('<clear>');
        printed.out.push('<clear>');
      },
    },
    secrets,
    term: {
      isTTY: options.tty !== false,
      ask: async (question) => answer(question),
      confirm: async (question) => /^y(es)?$/i.test(answer(question)),
      secret: async (question, { orNone = false } = {}) => {
        for (;;) {
          const given = answer(question);
          if (given || orNone) return given;
        }
      },
      close: () => {},
    },
    run,
    spawn: spawner(run),
    fetch:
      options.fetch ??
      (async () => {
        throw new TypeError('fetch failed');
      }),
    now: () => clock,
    sleep: async (ms, { evenCancelled = false } = {}) => {
      clock += ms;
      await new Promise((resolve) => setImmediate(resolve));
      if (controller.signal.aborted && !evenCancelled) throw new Cancelled();
    },
    signal: controller.signal,
  };
  return {
    vm,
    home,
    state,
    // Those not asked for yet.
    answers,
    calls: (name: string): Call[] => {
      const dir = join(bin, `${name}.calls`);
      const read = (n: number, what: string) => {
        const file = join(dir, String(n), what);
        return existsSync(file) ? readFileSync(file, 'utf8') : '';
      };
      const count = existsSync(dir) ? readdirSync(dir).length : 0;
      return Array.from({ length: count }, (_, n) => ({
        args: read(n, 'args').split('\0').slice(0, -1),
        input: read(n, 'input'),
      }));
    },
    // Each call of every program so far, in order, as `npm view …`.
    order: () => {
      const file = join(bin, 'order');
      return existsSync(file) ? readFileSync(file, 'utf8').split('\n').slice(0, -1) : [];
    },
    output: () => lines.join('\n'),
    stdout: () => printed.out.join('\n'),
    stderr: () => printed.err.join('\n'),
    cancel: (reason?: Error) => controller.abort(reason),
    report: (status: object) => {
      const file = statePaths(home).status;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(status));
    },
  };
}

// A unit file that is there. It sets only the PATH it is given: without one, checks look in the shell's, so that no test
// finds this machine's own programs.
export function installed(home: string, folders?: string) {
  const unit = join(home, '.config', 'systemd', 'user', 'temper-watch.service');
  mkdirSync(dirname(unit), { recursive: true });
  writeFileSync(unit, folders === undefined ? '' : `[Service]\nEnvironment="PATH=${folders}"\n`);
}
