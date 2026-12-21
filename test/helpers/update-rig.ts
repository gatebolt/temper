import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { statePaths } from '../../lib/paths.ts';
import { readPause } from '../../lib/vm/pause.ts';
import { enable, writeUnit } from '../../lib/vm/service.ts';
import { CLAUDE, NPM, ROOT, fakeVm, knows } from './fake-vm.ts';

export const SINCE = '2026-12-17T12:00:00.000Z';
export const CARD = { ticket: 'LINK-20', phase: 'tests', startedAt: '2026-12-17T11:48:00.000Z' };
export const VIEW = 'npm view @gatebolt/temper version';
export const INSTALL = 'npm install -g @gatebolt/temper@0.18.0';
export const BACK = 'To go back to 0.17.0: npm install -g @gatebolt/temper@0.17.0';
export const SWITCH = (how: string) => `systemctl --user ${how} temper-watch`;
export const MARKETPLACE = 'claude plugin marketplace update claude-plugins-official';
export const PLUGIN = (name: string) => `claude plugin update ${name}@claude-plugins-official --scope user`;

export const manifest = (dist: string) => join(dist, '.claude-plugin', 'plugin.json');
export const setVersion = (dist: string, version: string) => writeFileSync(manifest(dist), JSON.stringify({ version }));

// npm's copy of temper: its version, and the real code as its bin/temper, on a pretended Linux where time flies.
export function putPackage(dist: string, version: string) {
  mkdirSync(join(dist, '.claude-plugin'), { recursive: true });
  mkdirSync(join(dist, 'bin'), { recursive: true });
  setVersion(dist, version);
  const lib = (name: string) => JSON.stringify(join(ROOT, 'lib', 'vm', name));
  writeFileSync(
    join(dist, 'bin', 'temper'),
    `(async () => {
  const { main } = await import(${lib('main.ts')});
  const { realVm } = await import(${lib('context.ts')});
  const vm = { ...realVm(), platform: 'linux', uid: 1000, pluginDir: ${JSON.stringify(dist)}, sleep: async () => {} };
  process.exit(await main(process.argv.slice(2), vm));
})();`,
  );
}

// As npm replaces a package: the old one goes aside, the new one is unpacked in its place, and the old one is deleted.
// One killed on the way leaves what is there, and a package that can't go aside is an error.
export const AWAY = `if [ -e "$P" ]; then
  [ ! -e "$O" ] || { echo 'npm error code ENOTEMPTY' >&2; exit 1; }
  /bin/mv "$P" "$O"
fi`;
export const PUT = `/bin/mkdir -p "$D/.claude-plugin"; /bin/cp -R "$O/dist/bin" "$D/bin"
echo "{\\"version\\":\\"$V\\"}" > "$D/.claude-plugin/plugin.json"`;
export const CLEAR = '/bin/rm -rf "$O"';
export const INSTALLS = [AWAY, PUT, CLEAR].join('\n');
// Holds npm up until the test lets it go on, or for 10 s.
export const WAITS = 'n=0; until [ -e "$HOME/go" ] || [ $n = 200 ]; do /bin/sleep 0.05; n=$((n+1)); done';
export const npm = (latest: string, install: string) =>
  `P="$HOME/.npm-global/lib/node_modules/@gatebolt/temper"; D="$P/dist"; O="$P/../.temper-Epl2zf0J"; V="\${3##*@}"
${knows({
  ...NPM,
  'view @gatebolt/temper version': latest,
  'install -g @gatebolt/temper@0.18.0': install,
  'install -g @gatebolt/temper@0.17.0': install,
})}`;
export const claude = (update = 'true') =>
  knows({
    ...CLAUDE,
    'plugin marketplace update claude-plugins-official': 'true',
    'plugin update superpowers@claude-plugins-official --scope user': update,
    'plugin update mattpocock-skills@claude-plugins-official --scope user': 'true',
  });

export type Options = Parameters<typeof fakeVm>[0] & {
  latest?: string;
  install?: string;
  version?: string;
  silent?: boolean;
};

// The watcher is idle as soon as it is asked to pause.
export async function running({
  latest = 'echo 0.18.0',
  install = INSTALLS,
  version = '0.17.0',
  // Whether a watcher that starts writes no report.
  silent = false,
  programs,
  ...options
}: Options = {}) {
  const t = fakeVm({ programs: { npm: npm(latest, install), claude: claude(), ...programs }, ...options });
  const dist = join(t.home, '.npm-global', 'lib', 'node_modules', '@gatebolt', 'temper', 'dist');
  mkdirSync(join(t.home, '.npm-global', 'bin'), { recursive: true });
  putPackage(dist, version);
  t.vm.pluginDir = dist;
  await writeUnit(t.vm, join(t.vm.env.PATH!, 'claude'));
  await enable(t.vm);
  const seen = () =>
    t.report({ version, current: null, watcherPaused: { since: readPause(t.home)?.since ?? SINCE, idle: true } });
  seen();
  // Between cards the watcher sees each pause at its next round.
  const { sleep } = t.vm;
  let naps = 0;
  t.vm.sleep = (ms, options) => {
    if ((naps += 1) > 200) throw new Error('waited for ever');
    const report = JSON.parse(readFileSync(statePaths(t.home).status, 'utf8'));
    if (report.version && !report.current) t.report({ ...report, watcherPaused: readPause(t.home) });
    return sleep(ms, options);
  };
  const onDisk = () => JSON.parse(readFileSync(manifest(dist), 'utf8')).version;
  const { run } = t.vm;
  t.vm.run = async (cmd, args, options) => {
    const r = await run(cmd, args, options);
    const starts = args.includes('finish-update') || ['start', 'restart'].includes(args[1]);
    if (starts && t.state.active === 'active' && !silent) {
      t.report({ version: onDisk(), current: null, watcherPaused: readPause(t.home) });
    }
    return r;
  };
  const start = t.order().length;
  return {
    ...t,
    dist,
    seen,
    version: onDisk,
    did: () =>
      t
        .order()
        .slice(start)
        // The watchdog's own switching goes with the watcher's, and has its tests of its own.
        .filter(
          (c) =>
            !/^(journalctl|systemctl --user (is-|show)|npm (prefix|view)|claude .*--(version|json))/.test(c) &&
            !c.endsWith(' temper-watchdog'),
        ),
    all: () => t.order().slice(start),
  };
}
export type Running = Awaited<ReturnType<typeof running>>;

export const repair = (t: Running) => `rm -rf '${dirname(dirname(t.dist))}/.temper-'*; ${INSTALL} && temper update`;
export const FINISHED = [
  MARKETPLACE,
  PLUGIN('superpowers'),
  PLUGIN('mattpocock-skills'),
  'systemctl --user daemon-reload',
  'systemctl --user daemon-reload',
  'systemctl --user enable --now temper-update.timer',
];

// Runs `then` before the nth sleep from now.
export function onSleep(t: Running, steps: (() => void)[]) {
  const { sleep } = t.vm;
  let n = 0;
  t.vm.sleep = (ms, options) => {
    steps[n++]?.();
    return sleep(ms, options);
  };
}

// After the nth call of this program from now has ended.
export function after(t: Running, call: string, then: () => void) {
  const { run } = t.vm;
  t.vm.run = async (cmd, args, options) => {
    const r = await run(cmd, args, options);
    if ([cmd, ...args].join(' ') === call) then();
    return r;
  };
}

export function leavePause(t: Running, pid = 0, by = 'update') {
  writeFileSync(statePaths(t.home).pause, JSON.stringify({ since: SINCE, by, pid }));
}
