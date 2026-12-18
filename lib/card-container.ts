import { rmSync } from 'node:fs';
import path from 'node:path';
import { SANDBOX_IMAGE, SANDBOX_POOL, type Run } from './sandbox.ts';
import { runGit } from './safe-git.ts';

export type SandboxLimits = { memory: string; cpus: number; disk: string; processes: number };

export const DEFAULT_SANDBOX_LIMITS: SandboxLimits = { memory: '8GiB', cpus: 4, disk: '40GiB', processes: 2000 };

const CARD_TAG = 'user.temper.card';
const PLUGIN_IN = '/opt/temper';
const CLAUDE_PLACEHOLDER = 'temper-placeholder-login';
export const CONTAINER_RUN_MS = 300_000;

const HOME = '/home/ubuntu';
const BUNDLE_IN = '/tmp/repo.bundle';
const PATH_IN = `${HOME}/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`;
const AS_CARD_USER = ['--user', '1000', '--group', '1000'];

export const containerName = (ticket: string, runId: string) => `temper-${ticket}-${runId.slice(0, 8)}`.toLowerCase();

const repoIn = (clone: string) => `${HOME}/${path.basename(clone)}`;

async function incus(run: Run, what: string, args: string[]) {
  const r = await run('incus', args);
  if (r.status !== 0) throw new Error(`${what} failed: ${r.stderr.split('\n')[0].trim() || `exit status ${r.status}`}`);
  return r.stdout;
}

const asRoot = (run: Run, name: string, cmd: string[]) => incus(run, cmd[0], ['exec', name, '--', ...cmd]);
const asCard = (run: Run, name: string, cmd: string[]) =>
  incus(run, cmd[0], ['exec', name, ...AS_CARD_USER, '--cwd', HOME, '--env', `HOME=${HOME}`, '--', ...cmd]);

const READY_TRIES = 30;
const READY_PAUSE_MS = 1000;

async function launch(run: Run,
  o: { name: string; ticket: string; limits: SandboxLimits; pause: (ms: number) => Promise<void> }) {
  const { memory, cpus, disk, processes } = o.limits;
  await incus(run, 'launch', ['launch', SANDBOX_IMAGE, o.name, '-s', SANDBOX_POOL, '-c', 'security.nesting=true',
    '-c', `limits.memory=${memory}`, '-c', `limits.cpu=${cpus}`, '-c', `limits.processes=${processes}`,
    '-d', `root,size=${disk}`, '-c', `${CARD_TAG}=${o.ticket}`]);
  // `incus launch` returns before the container's init can take an exec.
  for (let i = 0; i < READY_TRIES; i++) {
    if (i) await o.pause(READY_PAUSE_MS);
    if ((await run('incus', ['exec', o.name, '--', 'true'])).status === 0) return;
  }
  throw new Error('launch failed: the container never became ready');
}

async function pushRepo(run: Run,
  o: { name: string; clone: string; main: string; base: string; remote: string; branch?: string; tmpDir: string }) {
  const repo = repoIn(o.clone);
  const bundle = path.join(o.tmpDir, 'repo.bundle');
  // The board clone is current only in its origin/* refs.
  const refs = [`refs/remotes/origin/${o.main}`, ...(o.base === o.main ? [] : [`refs/remotes/origin/${o.base}`]),
    ...(o.branch ? [`refs/heads/${o.branch}`] : [])];
  runGit(['-C', o.clone, 'bundle', 'create', bundle, ...refs]);
  try {
    await incus(run, 'file push', ['file', 'push', bundle, `${o.name}${BUNDLE_IN}`]);
    await asRoot(run, o.name, ['chown', '1000:1000', BUNDLE_IN]);
    await asCard(run, o.name, ['git', 'init', '-q', '-b', o.main, repo]);
    await asCard(run, o.name, ['git', '-C', repo, 'remote', 'add', 'origin', o.remote]);
    await asCard(run, o.name, ['git', '-C', repo, 'fetch', '-q', BUNDLE_IN,
      '+refs/remotes/origin/*:refs/remotes/origin/*', '+refs/heads/*:refs/remotes/origin/*']);
    // A resumed card finds its branch among the local ones.
    if (o.branch) await asCard(run, o.name, ['git', '-C', repo, 'branch', o.branch, `origin/${o.branch}`]);
    await asCard(run, o.name, ['git', '-C', repo, 'checkout', '-q', o.main]);
    await asRoot(run, o.name, ['rm', '-f', BUNDLE_IN]);
  } finally {
    rmSync(bundle, { force: true });
  }
  return repo;
}

async function pushPlugin(run: Run, o: { name: string; pluginDir: string }) {
  await incus(run, 'file push', ['file', 'push', '-r', o.pluginDir, `${o.name}/opt/`]);
  const base = path.basename(o.pluginDir);
  if (base !== 'temper') await asRoot(run, o.name, ['mv', `/opt/${base}`, PLUGIN_IN]);
  await asRoot(run, o.name, ['chown', '-R', '0:0', PLUGIN_IN]);
  await asRoot(run, o.name, ['chmod', '-R', 'a+rX,go-w', PLUGIN_IN]);
}

function sessionCommand(o: { name: string; cwd: string; ticket: string; sessionId: string; claudeArgs: string[] }) {
  return {
    command: 'incus' as const,
    args: ['exec', o.name, ...AS_CARD_USER, '--cwd', o.cwd, '--env', `HOME=${HOME}`, '--env', `PATH=${PATH_IN}`,
      '--env', `TEMPER_CARD=${o.ticket}`, '--env', `TEMPER_SESSION_ID=${o.sessionId}`,
      // The real login never enters the container.
      '--env', `CLAUDE_CODE_OAUTH_TOKEN=${CLAUDE_PLACEHOLDER}`, '--', 'claude', ...o.claudeArgs, '--plugin-dir', PLUGIN_IN],
  };
}

// Launches the card's container, fills it with the plugin and the card's repo, and returns the session to run on the
// VM. `claudeArgs` leaves out the plugin dir.
export async function prepare(run: Run, o: {
  name: string; ticket: string; limits: SandboxLimits; pause: (ms: number) => Promise<void>; pluginDir: string;
  clone: string; main: string; base: string; branch?: string; remote: string; tmpDir: string; sessionId: string;
  claudeArgs: string[];
}) {
  await launch(run, o);
  await pushPlugin(run, o);
  const cwd = await pushRepo(run, o);
  return sessionCommand({ ...o, cwd });
}

export const remove = async (run: Run, name: string) => {
  await incus(run, 'delete', ['delete', '--force', name]);
};

export async function removeLeftovers(run: Run) {
  const listed = JSON.parse(await incus(run, 'list', ['list', '--format', 'json'])) as { name: string; config?: Record<string, string> }[];
  const deleted: string[] = [];
  const failed: { name: string; why: string }[] = [];
  for (const c of listed.filter((c) => c.config?.[CARD_TAG])) {
    try {
      await remove(run, c.name);
      deleted.push(c.name);
    } catch (e) {
      failed.push({ name: c.name, why: (e as Error).message });
    }
  }
  return { deleted, failed };
}
