// Keeps tests' git inside their own temp dirs. Every git a test runs, directly or through a bin, gets a
// target that must sit under one temp root (a dir directly inside os.tmpdir()), runs from that root, and
// gets an env with git's repo-locating variables removed and GIT_CEILING_DIRECTORIES set to the root's
// parent. Without that, `git rebase --exec` in a linked worktree exports GIT_DIR, and a test's
// `git init` or `git -C <dir>` would act on the real repo instead.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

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

// The temp root a path lives in: the dir directly under os.tmpdir() that holds it. Throws for anything
// else, os.tmpdir() itself included.
export function tempRoot(p) {
  const real = checkedPath(p, 'path');
  const rel = relative(TMP, real);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`hermetic: ${p} is not under ${TMP}`);
  return join(TMP, rel.split(sep)[0]);
}

// Throws unless p is under root (or is root). With mustExist, p must also be an existing directory.
export function assertInside(root, p, { mustExist = true, what = 'path' } = {}) {
  const realRoot = tempRoot(root);
  const real = checkedPath(p, what);
  const rel = relative(realRoot, real);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`hermetic: ${what} ${p} is outside the test's temp root ${realRoot}`);
  if (mustExist && !(existsSync(real) && statSync(real).isDirectory())) throw new Error(`hermetic: ${what} ${p} is not an existing directory`);
  return real;
}

// env minus every GIT_* variable but author and committer identity, plus a ceiling at root's parent.
export function hermeticEnv(root, env = process.env) {
  const realRoot = tempRoot(root);
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith('GIT_') && !/^GIT_(AUTHOR|COMMITTER)_/.test(k)) continue;
    out[k] = v;
  }
  out.GIT_CEILING_DIRECTORIES = dirname(realRoot);
  return out;
}

// For tests that call lib code in-process, whose git inherits process.env: strips it the same way, with
// the ceiling at os.tmpdir().
// Also gives the test process a home of its own under the temp dir: what temper writes under HOME (the
// run homes, the cache, the event log) never reaches the real one, whatever a test forgets to pass.
export function sealProcessEnv() {
  for (const k of Object.keys(process.env)) if (k.startsWith('GIT_') && !/^GIT_(AUTHOR|COMMITTER)_/.test(k)) delete process.env[k];
  process.env.GIT_CEILING_DIRECTORIES = TMP;
  for (const k of ['XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME']) delete process.env[k];
  process.env.HOME = mkdtempSync(join(TMP, 'temper-test-home-'));
}

// The dirs a git argv acts on: every -C, --git-dir and --work-tree value (must exist), and the target of
// init or clone (may not exist yet).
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

// execFileSync('git', args) that refuses to run unless it targets a dir under a single temp root.
export function hermeticGit(args, opts = {}) {
  const targets = targetsOf(args);
  if (!targets.length) throw new Error(`hermetic: git ${args.join(' ')} names no target dir (-C, --git-dir, or an init/clone path)`);
  for (const t of targets) checkedPath(t.p, t.what);
  const root = tempRoot(targets[0].p);
  for (const t of targets) assertInside(root, t.p, t);
  return execFileSync('git', args, { encoding: 'utf8', ...opts, cwd: root, env: hermeticEnv(root, opts.env ?? process.env) });
}
