// Write containment: a card writes inside its clone's worktrees and the temp dir, never into the rest of the
// clone, the watcher's state dir and mirrors, or Safety Net's config. Plus the one read Safety Net misses: a process's
// environment, which holds the session's own.
import os from 'node:os';
import path from 'node:path';
import { realish } from '../safe-git.ts';
import { deny } from './deny.ts';
import type { Redirect } from './shell.ts';

export type Context = {
  clone: string; projectId: string; stateDir: string; safetyNetDir: string;
  mirrorsDir: string; trashDir?: string;
  kaneoUrl?: unknown;
  protectedDirs?: string[];
  readOnlyDir?: string;
  testsRunAlone?: boolean;
};
export type Env = {
  home: string; clone: string; worktrees: string; stateDir: string; safetyNetDir: string; mirrorsDir: string;
  trashDir: string | null; protectedDirs: string[]; readOnlyDir: string | null;
  tmp: string[]; projectId: string; kaneoUrl: string; testsRunAlone: boolean; cwd: string;
};

const WRITE_ALL_OPERANDS = new Set(['touch', 'mkdir', 'rmdir', 'tee', 'truncate', 'chmod', 'chown', 'ln',
  'unlink']);
const PROC_ENVIRON = /^\/proc\/[^/]+\/environ$/;
const WRITE_LAST_OPERAND = new Set(['cp', 'mv', 'install', 'rsync', 'scp']);

export const inside = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
const strictlyInside = (p: string, dir: string) => p !== dir && inside(p, dir);
const operands = (args: string[]) => args.filter((a) => !a.startsWith('-'));

export function environment(ctx: Context, cwd: unknown): Env {
  const home = realish(process.env.HOME || os.homedir());
  const clone = realish(ctx.clone);
  const env: Omit<Env, 'cwd'> & { cwd?: string } = {
    home,
    clone,
    worktrees: path.join(clone, '.claude', 'worktrees'),
    stateDir: realish(ctx.stateDir),
    safetyNetDir: realish(ctx.safetyNetDir),
    mirrorsDir: realish(ctx.mirrorsDir),
    trashDir: typeof ctx.trashDir === 'string' ? realish(ctx.trashDir) : null,
    protectedDirs: (Array.isArray(ctx.protectedDirs) ? ctx.protectedDirs : []).map((d) => realish(d)),
    readOnlyDir: typeof ctx.readOnlyDir === 'string' ? realish(ctx.readOnlyDir) : null,
    tmp: [...new Set([realish(os.tmpdir()), realish('/tmp')])],
    projectId: ctx.projectId,
    kaneoUrl: typeof ctx.kaneoUrl === 'string' ? ctx.kaneoUrl.replace(/\/+$/, '') : '',
    testsRunAlone: ctx.testsRunAlone === true,
  };
  env.cwd = realish(typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : clone);
  return env as Env;
}

export function worktreeOf(p: string, env: Env) {
  if (!strictlyInside(p, env.worktrees)) return null;
  return path.join(env.worktrees, path.relative(env.worktrees, p).split(path.sep)[0]);
}

function expand(word: string, env: Env) {
  let w = word;
  if (w === '~' || w.startsWith('~/')) w = env.home + w.slice(1);
  w = w.replace(/\$\{?HOME\}?/g, env.home).replace(/\$\{?TMPDIR\}?/g, env.tmp[0]).replace(/\$\{?PWD\}?/g, env.cwd);
  return w.includes('$') || w.includes('`') ? null : w;
}

export function resolveWord(word: string, env: Env, cwd: string) {
  const w = expand(word, env);
  return w === null ? null : realish(path.resolve(cwd, w));
}

// The /proc/<pid>/environ read check: a path built at run time, in a script say, gets past it.
function checkReadPath(p: string | null, what: string) {
  if (p && PROC_ENVIRON.test(p)) deny(`${what}: ${p} is a process's environment`);
}

export function checkFileRead(file: string, env: Env) {
  checkReadPath(realish(path.resolve(env.cwd, file)), 'read');
}

// Every word that looks like a path, and a flag's value (`--data=@/proc/1/environ`).
export function checkReadWords(words: string[], env: Env, cwd: string) {
  for (const w of words) {
    for (const part of w.startsWith('-') && w.includes('=') ? [w.slice(w.indexOf('=') + 1)] : [w]) {
      if (part.includes('/')) checkReadPath(resolveWord(part.replace(/^@/, ''), env, cwd), 'read');
    }
  }
}

// The worktree of the role that an Investigator looks at.
export function readOnlyReason(p: string, env: Env) {
  if (!env.readOnlyDir || !inside(p, env.readOnlyDir)) return null;
  return `${p} is in the worktree of the role that you look at: read it, and change nothing there`;
}

function protectedWriteReason(p: string, env: Env) {
  if (inside(p, env.safetyNetDir)) return `${p} is Safety Net's config`;
  if (inside(p, env.stateDir)) return `${p} is in the watcher's state dir`;
  if (inside(p, env.mirrorsDir)) return `${p} is in the watcher's mirrors, which its GitHub git runs in`;
  if (env.trashDir && inside(p, env.trashDir)) return `${p} is where temper prune puts things back from`;
  if (env.protectedDirs.some((d) => inside(p, d))) return `${p} is a script git or the card's tools run as the watcher's own`;
  if (inside(p, env.clone) && !strictlyInside(p, env.worktrees)) {
    return `${p} is in the clone outside .claude/worktrees/`;
  }
  return readOnlyReason(p, env);
}

// A file tool's write: protected paths first, then only the worktrees and the temp dir.
export function checkFileWrite(file: string, env: Env, verb: string) {
  const p = realish(path.resolve(env.cwd, file));
  const reason = protectedWriteReason(p, env);
  if (reason) deny(`${verb}: ${reason}`);
  if (!strictlyInside(p, env.worktrees) && !env.tmp.some((t) => strictlyInside(p, t))) {
    deny(`${verb}: ${p} is outside .claude/worktrees/ and the temp dir`);
  }
}

function checkWriteWord(word: string, env: Env, cwd: string, program: string) {
  const p = resolveWord(word, env, cwd);
  const reason = p && protectedWriteReason(p, env);
  if (reason) deny(`${program}: ${reason}`);
}

export function checkRedirects(redirects: Redirect[], env: Env, cwd: string) {
  for (const r of redirects) {
    if (r.op.startsWith('<')) checkReadPath(resolveWord(r.target, env, cwd), 'read');
    else if (r.target !== '/dev/null' && !r.target.startsWith('/dev/std')) {
      checkWriteWord(r.target, env, cwd, 'redirect');
    }
  }
}

// rm only inside the card's own worktree (never the worktree itself) or the temp dir.
function checkRm(args: string[], env: Env, cwd: string) {
  const own = worktreeOf(cwd, env);
  let endOfOptions = false;
  for (const a of args) {
    if (!endOfOptions && a === '--') { endOfOptions = true; continue; }
    if (!endOfOptions && a.startsWith('-')) continue;
    const p = resolveWord(a, env, cwd);
    if (!p) deny(`rm target ${a} can't be resolved before it runs`);
    const reason = protectedWriteReason(p, env);
    if (reason) deny(`rm: ${reason}`);
    // The clone's own rule wins where the clone sits in the temp dir.
    const inTmp = !inside(p, env.clone) && env.tmp.some((t) => strictlyInside(p, t));
    const inWorktree = own ? inside(p, own) && p !== own : worktreeOf(p, env) !== null;
    if (!inTmp && !inWorktree) deny(`rm: ${p} is outside the card's worktree`);
  }
}

export function checkWriteCommand(program: string, args: string[], env: Env, cwd: string) {
  if (program === 'rm') checkRm(args, env, cwd);
  else if (WRITE_ALL_OPERANDS.has(program)) operands(args).forEach((a) => checkWriteWord(a, env, cwd, program));
  else if (WRITE_LAST_OPERAND.has(program)) {
    const t = args.findIndex((a) => a === '-t' || a === '--target-directory');
    const ops = operands(args);
    const dest = t >= 0 ? args[t + 1] : ops[ops.length - 1];
    if (dest !== undefined) checkWriteWord(dest, env, cwd, program);
    if (program === 'mv') ops.slice(0, -1).forEach((a) => checkWriteWord(a, env, cwd, program));
  } else if (program === 'dd') {
    for (const a of args) if (a.startsWith('of=')) checkWriteWord(a.slice(3), env, cwd, program);
  } else if (program === 'sed' && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) {
    operands(args).slice(1).forEach((a) => checkWriteWord(a, env, cwd, program));
  }
}
