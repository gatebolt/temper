// Every git a test runs must target a dir under one temp root, with GIT_* repo variables stripped: `git rebase
// --exec` exports GIT_DIR and would otherwise hit the real repo.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { tempDir } from './temp-dir.ts';

const TMP = realpathSync(tmpdir());

function realOfNearest(p) {
  let cur = p;
  while (!existsSync(cur)) {
    const up = dirname(cur);
    if (up === cur) throw new Error(`hermetic: nothing of ${p} exists`);
    cur = up;
  }
  return join(realpathSync(cur), relative(cur, p));
}

function checkedPath(p, what) {
  if (typeof p !== 'string' || p === '' || p === 'undefined' || p === 'null') throw new Error(`hermetic: ${what} is ${JSON.stringify(p)}`);
  if (!isAbsolute(p)) throw new Error(`hermetic: ${what} ${p} is not absolute`);
  return realOfNearest(p);
}

export function tempRoot(p) {
  const real = checkedPath(p, 'path');
  const rel = relative(TMP, real);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`hermetic: ${p} is not under ${TMP}`);
  return join(TMP, rel.split(sep)[0]);
}

export function assertInside(root, p, { mustExist = true, what = 'path' } = {}) {
  const realRoot = tempRoot(root);
  const real = checkedPath(p, what);
  const rel = relative(realRoot, real);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`hermetic: ${what} ${p} is outside the test's temp root ${realRoot}`);
  if (mustExist && !(existsSync(real) && statSync(real).isDirectory())) throw new Error(`hermetic: ${what} ${p} is not an existing directory`);
  return real;
}

// Newer git runs maintenance in the background after a commit or fetch, and its worktree prune can fire after a
// test has planted something in .git/worktrees: a fixture's git must not start it.
const NO_AUTO_MAINTENANCE = {
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false',
  GIT_CONFIG_KEY_1: 'gc.auto', GIT_CONFIG_VALUE_1: '0',
};

export function hermeticEnv(root, env = process.env) {
  const realRoot = tempRoot(root);
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith('GIT_') && !/^GIT_(AUTHOR|COMMITTER)_/.test(k)) continue;
    out[k] = v;
  }
  out.GIT_CEILING_DIRECTORIES = dirname(realRoot);
  return { ...out, ...NO_AUTO_MAINTENANCE };
}

// In-process variant; also gives the test its own HOME.
export function sealProcessEnv() {
  for (const k of Object.keys(process.env)) if (k.startsWith('GIT_') && !/^GIT_(AUTHOR|COMMITTER)_/.test(k)) delete process.env[k];
  process.env.GIT_CEILING_DIRECTORIES = TMP;
  Object.assign(process.env, NO_AUTO_MAINTENANCE);
  for (const k of ['XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME']) delete process.env[k];
  process.env.HOME = tempDir('temper-test-home-');
}

function targetsOf(args) {
  const targets = [];
  let sub = null;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (typeof a !== 'string') throw new Error(`hermetic: git argument ${i} is ${JSON.stringify(a)}`);
    if (sub === null) {
      if (a === '-C' || a === '--git-dir' || a === '--work-tree') { targets.push({ p: args[++i], mustExist: true, what: a }); continue; }
      const eq = /^--(git-dir|work-tree)=(.*)$/.exec(a);
      if (eq) { targets.push({ p: eq[2], mustExist: true, what: `--${eq[1]}` }); continue; }
      if (a === '-c') { i++; continue; }
      if (a.startsWith('-')) continue;
      sub = a;
      continue;
    }
    if (!a.startsWith('-')) positional.push(a);
  }
  if ((sub === 'init' || sub === 'clone') && positional.length) targets.push({ p: positional[positional.length - 1], mustExist: false, what: `${sub} target` });
  return targets;
}

export function hermeticGit(args, opts = {}) {
  const targets = targetsOf(args);
  if (!targets.length) throw new Error(`hermetic: git ${args.join(' ')} names no target dir (-C, --git-dir, or an init/clone path)`);
  for (const t of targets) checkedPath(t.p, t.what);
  const root = tempRoot(targets[0].p);
  for (const t of targets) assertInside(root, t.p, t);
  return execFileSync('git', args, { encoding: 'utf8', ...opts, cwd: root, env: hermeticEnv(root, opts.env ?? process.env) });
}
