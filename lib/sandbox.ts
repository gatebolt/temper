// The checks that a VM is ready to run cards in Incus containers. Nothing from lib/vm is imported, so that lib/watch.ts,
// which lib/vm imports, can use them too.
import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import path from 'node:path';

export const SANDBOX_POOL = 'temper-cards';
export const SANDBOX_IMAGE = 'temper-card';
export const SANDBOX_DOCS = 'https://github.com/gatebolt/temper/blob/main/docs/sandbox.md';

// watch.json's `sandbox`. A new type is added here, and its checks to `checksFor`.
export const SANDBOX_TYPES = ['off', 'incus'] as const;
export type SandboxType = (typeof SANDBOX_TYPES)[number];
export const isSandboxType = (value: unknown): value is SandboxType => SANDBOX_TYPES.some((type) => type === value);
export const SANDBOX_TYPES_TEXT = SANDBOX_TYPES.map((type) => `"${type}"`).join(', ');

// For a switch over the types: a type with no case of its own doesn't compile.
export function unhandled(type: never): never {
  throw new Error(`no case for the sandbox type ${JSON.stringify(type)}`);
}

// The same shape as lib/vm/checks.ts's Check, so the two mix freely.
export type SandboxCheck = { name: string; result: 'ok' | 'broken' | 'warning'; found: string; fix?: string };
export type Run = (cmd: string, args: string[]) => Promise<{ status: number; stdout: string; stderr: string }>;

export const SANDBOX_OFF: SandboxCheck = {
  name: 'sandbox',
  result: 'ok',
  found: "sandbox — off: cards run on the VM as the watcher's user",
};

const KERNEL_MIN = [6, 12];
const INCUS_MIN = [7, 7];
const RUN_MS = 10_000;
const START_FIX = 'sudo systemctl start incus';
const POOL_FIX = `${SANDBOX_DOCS}#the-zfs-pool`;

const ok = (name: string, found: string): SandboxCheck => ({ name, result: 'ok', found });
const broken = (name: string, found: string, fix: string): SandboxCheck => ({ name, result: 'broken', found, fix });
type Answer = { status: number; stdout: string; stderr: string };
const noAnswer = (name: string, { status, stderr }: Answer) =>
  broken(name, `Incus doesn't answer: ${stderr.trim().split('\n')[0] || `it ended with ${status}`}`, START_FIX);
const restricted = broken(
  'sandbox access',
  "The watcher's user has only restricted Incus access, not incus-admin",
  `${SANDBOX_DOCS}#the-watchers-incus-access`,
);

function version(text: unknown): number[] | null {
  const match = /^(\d+)\.(\d+)/.exec(String(text ?? ''));
  return match ? [Number(match[1]), Number(match[2])] : null;
}
const below = (v: number[] | null, min: number[]) => !v || v[0] < min[0] || (v[0] === min[0] && v[1] < min[1]);
const shown = (v: number[] | null, text: unknown) => (v ? v.join('.') : String(text ?? 'unknown'));

function parsed(stdout: string): Record<string, unknown> {
  try {
    return JSON.parse(stdout) ?? {};
  } catch {
    return {};
  }
}

// Where Incus's own client looks for the admin socket. A missing one isn't writable.
function adminSocket(env: NodeJS.ProcessEnv): string | null {
  if (env.INCUS_SOCKET) return env.INCUS_SOCKET;
  if (env.INCUS_DIR) return path.join(env.INCUS_DIR, 'unix.socket');
  return ['/var/lib/incus/unix.socket', '/run/incus/unix.socket'].find((file) => existsSync(file)) ?? null;
}

// As the kernel decides: the owner gets only the owner bits, then a member of the group only the group bits, then the rest.
export function writableBy(file: { uid: number; gid: number; mode: number }, uid: number | undefined, groups: number[]) {
  if (file.uid === uid) return !!(file.mode & 0o200);
  if (groups.includes(file.gid)) return !!(file.mode & 0o020);
  return !!(file.mode & 0o002);
}

// With `groups`, as a process with those groups finds it: the watcher's service can lack a group that this shell has.
function writable(file: string | null, groups?: number[]): boolean {
  if (!file) return false;
  try {
    if (!groups) {
      accessSync(file, constants.W_OK);
      return true;
    }
    return writableBy(statSync(file), process.getuid?.(), groups);
  } catch {
    return false;
  }
}

const notFound = (r: { status: number; stderr: string }) => r.status === 1 && /not found/i.test(r.stderr);

function poolCheck(r: Answer): SandboxCheck {
  if (notFound(r)) return broken('sandbox pool', `There is no Incus storage pool ${SANDBOX_POOL}`, POOL_FIX);
  if (r.status !== 0) return noAnswer('sandbox pool', r);
  const { driver, config } = parsed(r.stdout) as { driver?: string; config?: Record<string, string> | null };
  if (driver !== 'zfs') return broken('sandbox pool', `The pool ${SANDBOX_POOL} uses ${driver}, not ZFS`, POOL_FIX);
  // Incus hides a pool's config from those who can't change it.
  if (config === null || config === undefined) return restricted;
  if (config['volume.zfs.use_refquota'] !== 'true') {
    return broken(
      'sandbox pool',
      `The pool ${SANDBOX_POOL} doesn't have volume.zfs.use_refquota=true`,
      `incus storage set ${SANDBOX_POOL} volume.zfs.use_refquota=true`,
    );
  }
  return ok('sandbox pool', `pool ${SANDBOX_POOL}`);
}

function imageCheck(r: Answer): SandboxCheck {
  if (notFound(r)) return broken('sandbox image', `There is no image ${SANDBOX_IMAGE}`, `${SANDBOX_DOCS}#the-image`);
  if (r.status !== 0) return noAnswer('sandbox image', r);
  return ok('sandbox image', `image ${SANDBOX_IMAGE}`);
}

// The checks that the type's sandbox is ready. Off has none.
export async function checksFor(
  type: SandboxType,
  run: Run,
  env: NodeJS.ProcessEnv,
  groups?: number[],
): Promise<SandboxCheck[]> {
  switch (type) {
    case 'off':
      return [];
    case 'incus':
      return sandboxChecks(run, env, groups);
    default:
      return unhandled(type);
  }
}

// One root cause is reported once: what Incus can't be asked, or is too old to ask, leaves out what comes after it.
export async function sandboxChecks(run: Run, env: NodeJS.ProcessEnv, groups?: number[]): Promise<SandboxCheck[]> {
  const [server, docker] = await Promise.all([run('incus', ['query', '/1.0']), run('docker', ['--version'])]);
  const dockerCheck =
    docker.status === 127
      ? ok('sandbox docker', 'no Docker on the VM')
      : broken(
          'sandbox docker',
          'Docker is installed on the VM, where it clashes with Incus',
          `${SANDBOX_DOCS}#no-docker-on-the-vm`,
        );
  if (server.status === 127) {
    return [broken('sandbox incus', "Incus isn't installed", `${SANDBOX_DOCS}#incus`), dockerCheck];
  }
  if (server.status === 1 && /permission denied/i.test(server.stderr)) {
    const fix = `${SANDBOX_DOCS}#the-watchers-incus-access`;
    return [broken('sandbox access', "The watcher's user can't use Incus", fix), dockerCheck];
  }
  if (server.status !== 0) return [noAnswer('sandbox incus', server), dockerCheck];

  const environment = (parsed(server.stdout).environment ?? {}) as Record<string, unknown>;
  const kernel = version(environment.kernel_version);
  const incus = version(environment.server_version);
  const kernelText = shown(kernel, environment.kernel_version);
  const incusText = shown(incus, environment.server_version);
  const kernelCheck = below(kernel, KERNEL_MIN)
    ? broken(
        'sandbox kernel',
        `The VM's kernel is ${kernelText}, and Incus needs ${KERNEL_MIN.join('.')} or later`,
        `${SANDBOX_DOCS}#the-vm`,
      )
    : ok('sandbox kernel', `kernel ${kernelText}`);
  if (below(incus, INCUS_MIN)) {
    const found = `Incus is ${incusText}, and temper needs ${INCUS_MIN.join('.')} or later`;
    return [kernelCheck, broken('sandbox incus', found, `${SANDBOX_DOCS}#incus`), dockerCheck];
  }
  const incusCheck = ok('sandbox incus', `Incus ${incusText}`);
  if (!writable(adminSocket(env), groups)) return [kernelCheck, incusCheck, restricted, dockerCheck];

  const [pool, image] = await Promise.all([
    run('incus', ['query', `/1.0/storage-pools/${SANDBOX_POOL}`]),
    run('incus', ['query', `/1.0/images/aliases/${SANDBOX_IMAGE}`]),
  ]);
  const poolResult = poolCheck(pool);
  if (poolResult.name === 'sandbox access') return [kernelCheck, incusCheck, restricted, dockerCheck];
  return [kernelCheck, incusCheck, ok('sandbox access', 'admin access'), poolResult, imageCheck(image), dockerCheck];
}

// For the watcher, which has no Vm. A missing program is status 127, as in a shell, and one cut off by the limit 124.
export function runProgram(env: NodeJS.ProcessEnv, timeoutMs = RUN_MS): Run {
  return (cmd, args) =>
    new Promise((resolve) => {
      execFile(cmd, args, { env, timeout: timeoutMs, encoding: 'utf8' }, (err, stdout, stderr) => {
        if (!err) return resolve({ status: 0, stdout, stderr });
        const failure = err as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
        if (failure.code === 'ENOENT') return resolve({ status: 127, stdout, stderr: stderr || `${cmd}: not found` });
        if (failure.killed) return resolve({ status: 124, stdout, stderr });
        resolve({ status: typeof failure.code === 'number' ? failure.code : 1, stdout, stderr });
      });
    });
}
