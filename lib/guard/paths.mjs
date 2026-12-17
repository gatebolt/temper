// Write containment: a card writes inside its clone's worktrees and the temp dir, never into the rest of the
// clone, the watcher's state dir and mirrors, or Safety Net's config. Plus the one read Safety Net misses: a process's
// environment, which holds the session's own.
import os from 'node:os';
import path from 'node:path';
import { realish } from '../safe-git.mjs';
import { deny } from './deny.mjs';

const WRITE_ALL_OPERANDS = new Set(['touch', 'mkdir', 'rmdir', 'tee', 'truncate', 'chmod', 'chown', 'ln',
  'unlink']);
const PROC_ENVIRON = /^\/proc\/[^/]+\/environ$/;
const WRITE_LAST_OPERAND = new Set(['cp', 'mv', 'install', 'rsync', 'scp']);

export const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
const strictlyInside = (p, dir) => p !== dir && inside(p, dir);
const operands = (args) => args.filter((a) => !a.startsWith('-'));

export function environment(ctx, cwd) {
  const home = realish(process.env.HOME || os.homedir());
  const clone = realish(ctx.clone);
  const env = {
    home,
    clone,
    worktrees: path.join(clone, '.claude', 'worktrees'),
    stateDir: realish(ctx.stateDir),
    safetyNetDir: realish(ctx.safetyNetDir),
    mirrorsDir: realish(ctx.mirrorsDir),
    protectedDirs: (Array.isArray(ctx.protectedDirs) ? ctx.protectedDirs : []).map((d) => realish(d)),
    tmp: [...new Set([realish(os.tmpdir()), realish('/tmp')])],
    projectId: ctx.projectId,
    kaneoUrl: typeof ctx.kaneoUrl === 'string' ? ctx.kaneoUrl.replace(/\/+$/, '') : '',
  };
  env.cwd = realish(typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : clone);
  return env;
}

export function worktreeOf(p, env) {
  if (!strictlyInside(p, env.worktrees)) return null;
  return path.join(env.worktrees, path.relative(env.worktrees, p).split(path.sep)[0]);
}

function expand(word, env) {
  let w = word;
  if (w === '~' || w.startsWith('~/')) w = env.home + w.slice(1);
  w = w.replace(/\$\{?HOME\}?/g, env.home).replace(/\$\{?TMPDIR\}?/g, env.tmp[0]).replace(/\$\{?PWD\}?/g, env.cwd);
  return w.includes('$') || w.includes('`') ? null : w;
}

export function resolveWord(word, env, cwd) {
  const w = expand(word, env);
  return w === null ? null : realish(path.resolve(cwd, w));
}

// The /proc/<pid>/environ read check: a path built at run time, in a script say, gets past it.
function checkReadPath(p, what) {
  if (p && PROC_ENVIRON.test(p)) deny(`${what}: ${p} is a process's environment`);
}

export function checkFileRead(file, env) {
  checkReadPath(realish(path.resolve(env.cwd, file)), 'read');
}

// Every word that looks like a path, and a flag's value (`--data=@/proc/1/environ`).
export function checkReadWords(words, env, cwd) {
  for (const w of words) {
    for (const part of w.startsWith('-') && w.includes('=') ? [w.slice(w.indexOf('=') + 1)] : [w]) {
      if (part.includes('/')) checkReadPath(resolveWord(part.replace(/^@/, ''), env, cwd), 'read');
    }
  }
}

function protectedWriteReason(p, env) {
  if (inside(p, env.safetyNetDir)) return `${p} is Safety Net's config`;
  if (inside(p, env.stateDir)) return `${p} is in the watcher's state dir`;
  if (inside(p, env.mirrorsDir)) return `${p} is in the watcher's mirrors, which its GitHub git runs in`;
  if (env.protectedDirs.some((d) => inside(p, d))) return `${p} is a script git or the card's tools run as the watcher's own`;
  if (inside(p, env.clone) && !strictlyInside(p, env.worktrees)) {
    return `${p} is in the clone outside .claude/worktrees/`;
  }
  return null;
}

// A file tool's write: protected paths first, then only the worktrees and the temp dir.
export function checkFileWrite(file, env, verb) {
  const p = realish(path.resolve(env.cwd, file));
  const reason = protectedWriteReason(p, env);
  if (reason) deny(`${verb}: ${reason}`);
  if (!strictlyInside(p, env.worktrees) && !env.tmp.some((t) => strictlyInside(p, t))) {
    deny(`${verb}: ${p} is outside .claude/worktrees/ and the temp dir`);
  }
}

function checkWriteWord(word, env, cwd, program) {
  const p = resolveWord(word, env, cwd);
  const reason = p && protectedWriteReason(p, env);
  if (reason) deny(`${program}: ${reason}`);
}

export function checkRedirects(redirects, env, cwd) {
  for (const r of redirects) {
    if (r.op.startsWith('<')) checkReadPath(resolveWord(r.target, env, cwd), 'read');
    else if (r.target !== '/dev/null' && !r.target.startsWith('/dev/std')) {
      checkWriteWord(r.target, env, cwd, 'redirect');
    }
  }
}

// rm only inside the card's own worktree (never the worktree itself) or the temp dir.
function checkRm(args, env, cwd) {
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

export function checkWriteCommand(program, args, env, cwd) {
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
