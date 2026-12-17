import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkGh } from './preflight.cjs';
import { statePaths } from './paths.ts';
import { MacosRefused, resolveClaude } from './watch.ts';
import type { CurrentCard, StatusFile } from './watch.ts';

const UNIT = 'temper-watch';
const unitPath = (home: string) => path.join(home, '.config', 'systemd', 'user', `${UNIT}.service`);

// systemd unit quoting: double quotes, a backslash before \ and ", % doubled (specifiers), and in
// ExecStart $ doubled too (variable expansion). Environment= does no $ expansion.
const quoteValue = (s: string) => String(s).replace(/[\\"]/g, '\\$&').replace(/%/g, '%%');
const quoteEnv = (s: string) => `"${quoteValue(s)}"`;
const quoteArg = (s: string) => `"${quoteValue(s).replace(/\$/g, '$$$$')}"`;

// node's own folder goes first: with nvm, fnm or volta it is the only place npm, and so every gate, lives.
export function unitText({ node, plugin, claude }: { node: string; plugin: string; claude: string; home?: string }) {
  const exec = [node, `${plugin}/bin/temper-watch`, 'run', '--claude', claude].map(quoteArg).join(' ');
  const PATH = [path.dirname(node), path.dirname(claude), '/usr/local/bin', '/usr/bin', '/bin'].join(':');
  return [
    '[Unit]',
    'Description=temper watcher',
    '',
    '[Service]',
    `ExecStart=${exec}`,
    'Restart=on-failure',
    'RestartSec=30',
    `Environment=${quoteEnv(`PATH=${PATH}`)}`,
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

type Run = (cmd: string, args: string[]) => string;
const defaultRun = (env: NodeJS.ProcessEnv) => (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
const PLUGIN = realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));

// The gh the watcher calls is new enough, or an Error saying how to get one.
export function requireGh(run: Run) {
  let printed = '';
  try { printed = run('gh', ['--version']); } catch { /* no gh on PATH */ }
  const gh = checkGh(printed);
  if (!gh.ok) throw new Error(gh.message);
}

// Lingering keeps the user's services running after they log out. Turning it on needs root, so it is only checked.
function requireLinger(run: Run, user: string) {
  let printed = '';
  try { printed = run('loginctl', ['show-user', user, '-p', 'Linger']); } catch { /* no session yet: treat as off */ }
  if (printed.trim() !== 'Linger=yes') {
    throw new Error(`lingering is off for ${user}, so the watcher would stop when you log out. `
      + `Run \`sudo loginctl enable-linger ${user}\`, then \`temper-watch install\` again.`);
  }
}

export function install({ home = os.homedir(), platform = process.platform, env = process.env, run = defaultRun(env) }: {
  home?: string; platform?: string; env?: NodeJS.ProcessEnv; run?: Run;
} = {}) {
  if (platform === 'darwin') throw new MacosRefused();
  if (platform !== 'linux') throw new Error(`the watcher runs as a systemd user service, and ${platform} has none`);
  const claude = resolveClaude(undefined, env);
  requireGh(run);
  requireLinger(run, os.userInfo().username);
  const file = unitPath(home);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, unitText({ node: process.execPath, plugin: PLUGIN, claude, home }));
  run('systemctl', ['--user', 'daemon-reload']);
  run('systemctl', ['--user', 'enable', '--now', UNIT]);
  return file;
}

export function uninstall({ home = os.homedir(), env = process.env, run = defaultRun(env) }: {
  home?: string; env?: NodeJS.ProcessEnv; run?: Run;
} = {}) {
  run('systemctl', ['--user', 'disable', '--now', UNIT]);
  rmSync(unitPath(home), { force: true });
  run('systemctl', ['--user', 'daemon-reload']);
}

// A watcher from before an update may have written the file, without the newer fields.
type SavedStatus = Partial<Omit<StatusFile, 'current'>> & { current?: Partial<CurrentCard> | null };
const readJson = (file: string): SavedStatus | null => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

export function status({ home = os.homedir(), env = process.env, run = defaultRun(env) }: {
  home?: string; env?: NodeJS.ProcessEnv; run?: Run;
} = {}) {
  let active;
  try { active = run('systemctl', ['--user', 'is-active', UNIT]); } catch (err) { active = (err as { stdout?: string }).stdout || 'unknown'; }
  const paths = statePaths(home);
  const s = readJson(paths.status);
  const lines = [`service: ${String(active).trim()}`];
  if (!s) {
    lines.push('status: none yet');
  } else {
    const list = (items?: string[]) => (items?.length ? items.join(', ') : 'none');
    lines.push(
      `current: ${s.current ? `${s.current.ticket} (${s.current.phase ?? 'building'})` : 'idle'}`,
      `queue: ${list(s.queue)}`,
      `open PRs: ${list((s.prs ?? []).map((p) => `${p.ticket ?? '?'} ${p.phase} ${p.url}`))}`,
      `Blocked: ${list(s.blocked)}`,
      `Paused: ${list(s.paused)}`,
      `Kaneo requests in the last minute: ${s.kaneoRequestsLastMinute ?? 0}`,
    );
  }
  let events: string[] = [];
  try { events = readFileSync(paths.events, 'utf8').split('\n').filter(Boolean).slice(-20); } catch { /* none yet */ }
  lines.push('last events:', ...events);
  return lines.join('\n');
}
