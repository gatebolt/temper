import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkGh } from './preflight.cjs';
import { statePaths } from './paths.mjs';
import { MacosRefused, resolveClaude } from './watch.mjs';

const UNIT = 'temper-watch';
const unitPath = (home) => path.join(home, '.config', 'systemd', 'user', `${UNIT}.service`);

// systemd unit quoting: double quotes, a backslash before \ and ", % doubled (specifiers), and in
// ExecStart $ doubled too (variable expansion). Environment= does no $ expansion.
const quoteValue = (s) => String(s).replace(/[\\"]/g, '\\$&').replace(/%/g, '%%');
const quoteEnv = (s) => `"${quoteValue(s)}"`;
const quoteArg = (s) => `"${quoteValue(s).replace(/\$/g, '$$$$')}"`;

// node's own folder goes first: with nvm, fnm or volta it is the only place npm, and so every gate, lives.
export function unitText({ node, plugin, claude }) {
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

const defaultRun = (env) => (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
const PLUGIN = realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));

// The gh the watcher calls is new enough, or an Error saying how to get one.
export function requireGh(run) {
  let printed = '';
  try { printed = run('gh', ['--version']); } catch { /* no gh on PATH */ }
  const gh = checkGh(printed);
  if (!gh.ok) throw new Error(gh.message);
}

// Lingering keeps the user's services running after they log out. Turning it on needs root, so it is only checked.
function requireLinger(run, user) {
  let printed = '';
  try { printed = run('loginctl', ['show-user', user, '-p', 'Linger']); } catch { /* no session yet: treat as off */ }
  if (printed.trim() !== 'Linger=yes') {
    throw new Error(`lingering is off for ${user}, so the watcher would stop when you log out. `
      + `Run \`sudo loginctl enable-linger ${user}\`, then \`temper-watch install\` again.`);
  }
}

export function install({ home = os.homedir(), platform = process.platform, env = process.env, run = defaultRun(env) } = {}) {
  if (platform === 'darwin') throw new MacosRefused();
  if (platform !== 'linux') throw new Error(`the watcher runs as a systemd user service, and ${platform} has none`);
  const claude = resolveClaude(undefined, env);
  requireGh(run);
  requireLinger(run, os.userInfo().username);
  const file = unitPath(home);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, unitText({ node: process.execPath, plugin: PLUGIN, claude, home }));
  run('systemctl', ['--user', 'daemon-reload']);
  run('systemctl', ['--user', 'enable', UNIT]);
  // restart, not `enable --now`: a watcher already running would otherwise keep the old version.
  run('systemctl', ['--user', 'restart', UNIT]);
  return file;
}

export function uninstall({ home = os.homedir(), env = process.env, run = defaultRun(env) } = {}) {
  run('systemctl', ['--user', 'disable', '--now', UNIT]);
  rmSync(unitPath(home), { force: true });
  run('systemctl', ['--user', 'daemon-reload']);
}

const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

export function status({ home = os.homedir(), env = process.env, run = defaultRun(env) } = {}) {
  let active;
  try { active = run('systemctl', ['--user', 'is-active', UNIT]); } catch (err) { active = err.stdout || 'unknown'; }
  const paths = statePaths(home);
  const s = readJson(paths.status);
  const lines = [`service: ${String(active).trim()}`];
  if (!s) {
    lines.push('status: none yet');
  } else {
    const list = (items) => (items?.length ? items.join(', ') : 'none');
    const acting = s.actingAs ? `${s.actingAs.name} (${s.actingAs.email})` : 'not signed in';
    lines.push(
      `acting as: ${acting}`,
      `skipped: ${(s.skipped ?? []).map((b) => `${b.name}: ${b.reason}`).join('; ') || 'none'}`,
      `current: ${s.current ? `${s.current.ticket} (${s.current.phase ?? 'building'})` : 'idle'}`,
      `queue: ${list(s.queue)}`,
      `open PRs: ${list((s.prs ?? []).map((p) => `${p.ticket ?? '?'} ${p.phase} ${p.url}`))}`,
      `Blocked: ${list(s.blocked)}`,
      `Paused: ${list(s.paused)}`,
      `Kaneo requests in the last minute: ${s.kaneoRequestsLastMinute ?? 0}`,
    );
  }
  let events = [];
  try { events = readFileSync(paths.events, 'utf8').split('\n').filter(Boolean).slice(-20); } catch { /* none yet */ }
  lines.push('last events:', ...events);
  return lines.join('\n');
}
