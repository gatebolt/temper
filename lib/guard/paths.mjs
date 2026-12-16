// Write containment: a card writes inside its clone's worktrees and the temp dir, never into the rest of the
// clone, the watcher's state dir or Safety Net's config.
import os from 'node:os';
import path from 'node:path';
import { realish } from '../safe-git.mjs';
import { deny } from './deny.mjs';

const WRITE_ALL_OPERANDS = new Set(['touch', 'mkdir', 'rmdir', 'rm', 'tee', 'truncate', 'chmod', 'chown', 'ln',
  'unlink']);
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

function protectedWriteReason(p, env) {
  if (inside(p, env.safetyNetDir)) return `${p} is Safety Net's config`;
  if (inside(p, env.stateDir)) return `${p} is in the watcher's state dir`;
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
    if (r.op.startsWith('<') || r.target === '/dev/null' || r.target.startsWith('/dev/std')) continue;
    checkWriteWord(r.target, env, cwd, 'redirect');
  }
}

export function checkWriteCommand(program, args, env, cwd) {
  if (WRITE_ALL_OPERANDS.has(program)) operands(args).forEach((a) => checkWriteWord(a, env, cwd, program));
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
