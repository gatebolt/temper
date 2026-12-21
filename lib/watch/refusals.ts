import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';
import { PLATFORM_REFUSAL } from '../preflight.cjs';
import { SANDBOX_TYPES_TEXT, checksFor, isSandboxType, runProgram, unhandled } from '../sandbox.ts';
import { readVersion, versionText } from '../version.ts';
import { readPause } from '../vm/pause.ts';
import { type Options, type Memo } from './options.ts';
import { writeStatus } from './status.ts';

// The bot login can't be used: the watcher says why, waits, and stops rather than act as anyone else.
export class WatchRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WatchRefused';
  }
}

// Without claude no card can run, so the watcher stops instead of Blocking every card in turn.
export class ClaudeMissing extends Error {
  declare detail: string;
  constructor(detail: string) {
    super('claude not found');
    this.name = 'ClaudeMissing';
    this.detail = detail;
  }
}

export class VersionChanged extends Error {
  declare from: string;
  declare to: string;
  constructor(from: string, to: string) {
    super(`installed version changed from ${from} to ${to}`);
    this.name = 'VersionChanged';
    this.from = from;
    this.to = to;
  }
}

const executable = (file: string) => {
  try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
};

// An executable file, never a shell alias: the session is spawned without a shell.
export function resolveClaude(given?: string, env: NodeJS.ProcessEnv = process.env) {
  if (given !== undefined) {
    if (!path.isAbsolute(given) || !executable(given)) throw new ClaudeMissing(`${given} is not an executable file`);
    return given;
  }
  for (const dir of (env.PATH ?? '').split(':').filter(Boolean)) {
    const file = path.join(dir, 'claude');
    if (path.isAbsolute(file) && executable(file)) return file;
  }
  throw new ClaudeMissing('no claude on PATH');
}

// Whether no card session is left. One whose clean-up failed stays in `session` and `current` until its processes are
// shown to be gone: until then no pause is acknowledged and no other session starts.
export function sessionGone(m: Memo) {
  if (!m.session) return true;
  if (m.session.running()) return false;
  m.session = null;
  m.current = null;
  return true;
}

// The version on disk, when it isn't the one this watcher started with. One that can't be read (npm may be halfway
// through replacing it) is no change.
export function newVersion(o: Options, m: Memo) {
  const onDisk = readVersion(o.pluginDir);
  return onDisk === m.version ? null : onDisk;
}

export function stopIfUpdated(o: Options, m: Memo) {
  const to = newVersion(o, m);
  if (!to) return;
  const changed = new VersionChanged(versionText(m.version), to);
  o.post(`watch: ${changed.message}, restarting`);
  throw changed;
}

// Whether the user or a command has paused the watcher. A waiting command takes `watcherPaused` as the word that no
// card session runs or will start, so it is written only here, and this is called only between card sessions.
export function pausedNow(o: Options, m: Memo) {
  const pause = readPause(o.home);
  if (pause && pause.since !== m.watcherPaused?.since) {
    o.post(`watch: paused — by ${pause.by} since ${pause.since}; no card session starts`);
  }
  if (!pause && m.watcherPaused) o.post('watch: pause ended');
  m.watcherPaused = pause && { since: pause.since, idle: true };
  writeStatus(o, m);
  return !!pause;
}

// Sleeps a back-off a poll at a time, so a pause or a new version is seen about as soon as when Kaneo answers.
export async function backOff(o: Options, m: Memo, ms: number) {
  for (let left = ms; left > 0 && !o.signal?.aborted;) {
    if (sessionGone(m)) {
      stopIfUpdated(o, m);
      pausedNow(o, m);
    }
    const nap = Math.min(left, o.pollMs());
    await o.sleep(nap);
    left -= nap;
  }
}

export const UNSANDBOXED_WARNING = 'watch: warning — cards run unsandboxed: run the watcher only on a dedicated VM';
export const SANDBOX_NOT_BUILT =
  "the sandbox is set to incus, but the network wall and login proxy (TEMPER-1 step 3) aren't built yet: run temper sandbox off to run cards on the VM";
export const SANDBOX_UNFINISHED_WARNING = 'watch: warning — TEMPER_SANDBOX_UNFINISHED is set: cards run in containers '
  + 'with no network wall and no login proxy; for the step-2 live check only';
// An operator switch for the step-2 live check, past the refusal until the wall and proxy exist.
export const containersOn = (o: Options) => o.sandbox === 'incus' && o.env.TEMPER_SANDBOX_UNFINISHED === '1';
// In container mode the claude that runs is the container's own.
export const claudeFor = (o: Options, given?: string) => (containersOn(o) ? given : resolveClaude(given, o.env));
export class MacosRefused extends Error {
  constructor() { super(PLATFORM_REFUSAL); this.name = 'MacosRefused'; }
}

export async function incusNotReady(o: Options) {
  const broken = (await checksFor('incus', runProgram(o.env), o.env)).filter((c) => c.result === 'broken');
  return broken.length
    ? `the sandbox is set to incus but isn't ready: ${broken.map((c) => c.found).join('; ')}. temper status says how to fix it`
    : null;
}

// Why no card may run with the sandbox set as it is, or null for "off". Strict: a value given past watch.json's own check
// is refused too, never taken for "off".
export async function sandboxRefusal(o: Options): Promise<string | null> {
  const type: unknown = o.sandbox;
  if (!isSandboxType(type)) return `the sandbox is set to ${JSON.stringify(type)}, which isn't one of ${SANDBOX_TYPES_TEXT}`;
  switch (type) {
    case 'off':
      return null;
    case 'incus':
      return (await incusNotReady(o)) ?? (containersOn(o) ? null : SANDBOX_NOT_BUILT);
    default:
      return unhandled(type);
  }
}

// Waits before stopping, so systemd's restarts don't hammer Kaneo's sign-in.
export async function refuse(o: Options, m: Memo, err: WatchRefused): Promise<void> {
  o.post(`watch: refused — ${err.message}`);
  await backOff(o, m, o.limits.refusalWaitMs);
  if (!o.signal?.aborted) stopFor(o, m, err);
}

// The last word on a pause written or cleared since the last cycle that got this far.
export function stopFor(o: Options, m: Memo, err: Error): never {
  if (sessionGone(m)) pausedNow(o, m);
  throw err;
}
