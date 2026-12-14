// Run homes and the cache folder: what a card session's commands and a gate run use in place of the user's
// own home.
//
// The rule: the runner never renames, moves, cleans or follows links in a folder a sandbox can write.
//
// So every run (one card session, one gate run) gets a fresh home of its own, made with mkdtemp in
// <data>/temper/run-homes/<project>, a folder no sandbox can write. It is seeded while still private (no
// sandbox has it yet): the user's ~/.gitconfig gives only its identity, and ~/.docker/config.json only where
// Docker's cli-plugins live, never credentials, credential helpers or token URLs. Then the run's sandbox
// policy takes it. Nothing a run writes there reaches another run, and a private registry or image can't be
// used from it. Once the run has ended, its home is removed.
//
// Caches live apart, in <data>/temper/cache/<project>, shared by every run of the project. The runner makes
// only that folder and never touches anything inside it; the tools make their own subfolders, sandboxed.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The variables that point a tool's cache or install dir somewhere of the user's choosing, in their real
// home: dropped, and the cache ones set again below, under the cache folder.
// PNPM_HOME is among them: pnpm keeps its store under it (`pnpm setup` points it into the real home), and
// the pnpm on PATH runs the same without it.
export const MOVED_DIR_VARS = ['NPM_CONFIG_CACHE', 'UV_CACHE_DIR', 'UV_PYTHON_INSTALL_DIR', 'PIP_CACHE_DIR', 'YARN_CACHE_FOLDER',
  'COREPACK_HOME', 'PLAYWRIGHT_BROWSERS_PATH', 'PUPPETEER_CACHE_DIR', 'CYPRESS_CACHE_FOLDER', 'GOMODCACHE', 'GOCACHE',
  'GRADLE_USER_HOME', 'PNPM_HOME', 'PNPM_STORE_DIR', 'BUN_INSTALL_CACHE_DIR', 'DENO_DIR'];

export const dataDir = ({ home = os.homedir(), env = process.env } = {}) =>
  (env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, '.local', 'share'));
export const runHomesDir = ({ home, env, projectId = 'default' } = {}) => path.join(dataDir({ home, env }), 'temper', 'run-homes', projectId);
export const cacheDir = ({ home, env, projectId = 'default' } = {}) => path.join(dataDir({ home, env }), 'temper', 'cache', projectId);
// Where the runner keeps its own short-lived files (a sandbox profile, Docker's empty config): never in the
// temp dir, which every sandbox can write.
export const privateDir = ({ home, env } = {}) => path.join(dataDir({ home, env }), 'temper', 'private');

// The environment a gate or a card session's commands get: the run home and the cache folder, and the
// user's own rustup, which stays read-only where it is.
export function runHomeEnv(runHome, cache, { home = os.homedir(), env = process.env } = {}) {
  const rustup = env.RUSTUP_HOME || path.join(home, '.rustup');
  const c = (p) => path.join(cache, p);
  return {
    set: {
      HOME: runHome,
      XDG_CONFIG_HOME: path.join(runHome, '.config'),
      XDG_DATA_HOME: path.join(runHome, '.local', 'share'),
      XDG_STATE_HOME: path.join(runHome, '.local', 'state'),
      DOCKER_CONFIG: path.join(runHome, '.docker'),
      XDG_CACHE_HOME: c('xdg'),
      npm_config_cache: c('npm'),
      // pnpm 9 and 10 read npm_config_store_dir; pnpm 11 reads only pnpm_config_* variables.
      npm_config_store_dir: c('pnpm-store'),
      pnpm_config_store_dir: c('pnpm-store'),
      UV_CACHE_DIR: c('uv'),
      UV_PYTHON_INSTALL_DIR: c('uv-python'),
      PIP_CACHE_DIR: c('pip'),
      CARGO_HOME: c('cargo'),
      GOPATH: c('go'),
      GOMODCACHE: c(path.join('go', 'pkg', 'mod')),
      PLAYWRIGHT_BROWSERS_PATH: c('ms-playwright'),
      COREPACK_HOME: c('corepack'),
      GRADLE_USER_HOME: c('gradle'),
      ...(existsSync(rustup) ? { RUSTUP_HOME: rustup } : {}),
    },
    unset: MOVED_DIR_VARS,
  };
}

export function applyRunHomeEnv(env, runEnv) {
  const out = { ...env };
  for (const name of runEnv.unset) delete out[name];
  return Object.assign(out, runEnv.set);
}

function gitIdentity(home, env) {
  const get = (key) => {
    try {
      return execFileSync('git', ['config', '--global', '--get', key], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
        env: { PATH: env.PATH ?? '', HOME: home, ...(env.XDG_CONFIG_HOME ? { XDG_CONFIG_HOME: env.XDG_CONFIG_HOME } : {}) },
      }).trim();
    } catch { return ''; }
  };
  const user = [['name', get('user.name')], ['email', get('user.email')]].filter(([, v]) => v);
  const branch = get('init.defaultBranch');
  const lines = [];
  if (user.length) lines.push('[user]', ...user.map(([k, v]) => `\t${k} = ${JSON.stringify(v)}`));
  if (branch) lines.push('[init]', `\tdefaultBranch = ${JSON.stringify(branch)}`);
  return lines.length ? `${lines.join('\n')}\n` : '';
}

// Where the user's Docker CLI finds its plugins: Docker Desktop's config.json names its own folder in
// cliPluginsExtraDirs, and the user's ~/.docker/cli-plugins holds any they added. Both are listed, read
// in place.
function dockerPluginDirs(home, env) {
  const real = env.DOCKER_CONFIG && path.isAbsolute(env.DOCKER_CONFIG) ? env.DOCKER_CONFIG : path.join(home, '.docker');
  let extra = [];
  try {
    const cfg = JSON.parse(readFileSync(path.join(real, 'config.json'), 'utf8'));
    if (Array.isArray(cfg.cliPluginsExtraDirs)) extra = cfg.cliPluginsExtraDirs.filter((d) => typeof d === 'string' && path.isAbsolute(d));
  } catch { /* no config, or not JSON */ }
  const own = path.join(real, 'cli-plugins');
  return [...new Set([...extra, ...(existsSync(own) ? [own] : [])])];
}

// A run home, the cache folder or a folder above them that isn't a real folder: the run is refused.
export class LinkedPath extends Error {}

// A folder of the runner's own under <data>/temper, made if missing, one level at a time: no level may be a
// link (it would send the runner elsewhere), so each is lstat-ed, never followed.
function ownParent(dir, { home, env }) {
  const data = dataDir({ home, env });
  mkdirSync(data, { recursive: true });
  const rel = path.relative(data, dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`${dir} is not under ${data}`);
  let at = data;
  for (const part of rel.split(path.sep)) {
    at = path.join(at, part);
    let st;
    try { st = lstatSync(at); } catch { mkdirSync(at); continue; }
    if (st.isSymbolicLink() || !st.isDirectory()) throw new LinkedPath(`${at} is ${st.isSymbolicLink() ? 'a symlink' : 'not a folder'}, as a sandboxed run may have left it: delete it by hand`);
  }
  return dir;
}

// A fresh, seeded home for one run. Everything here happens before any sandbox is given the folder.
export function makeRunHome({ home = os.homedir(), env = process.env, projectId = 'default' } = {}) {
  const dir = mkdtempSync(path.join(ownParent(runHomesDir({ home, env, projectId }), { home, env }), 'run-'));
  for (const d of ['.config', '.local', '.local/share', '.local/state', '.docker']) mkdirSync(path.join(dir, d));
  const identity = gitIdentity(home, env);
  if (identity) writeFileSync(path.join(dir, '.gitconfig'), identity, { flag: 'wx' });
  const plugins = dockerPluginDirs(home, env);
  writeFileSync(path.join(dir, '.docker', 'config.json'), `${JSON.stringify(plugins.length ? { cliPluginsExtraDirs: plugins } : {}, null, 2)}\n`, { flag: 'wx' });
  return dir;
}

// The project's cache folder: made if missing, and nothing inside it is ever touched.
export const prepareCache = ({ home = os.homedir(), env = process.env, projectId = 'default' } = {}) => ownParent(cacheDir({ home, env, projectId }), { home, env });

// A private short-lived folder for the runner's own files.
export const makePrivateDir = ({ home = os.homedir(), env = process.env, prefix = 'tmp-' } = {}) =>
  mkdtempSync(path.join(ownParent(privateDir({ home, env }), { home, env }), prefix));

const realDir = (p) => { try { const st = lstatSync(p); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; } };

// Removes a folder a run has finished with. The path itself is lstat-ed: a link is unlinked, never followed,
// and anything else that isn't a real folder is left. A real folder goes to rm, whose own walk never follows a
// link, even one swapped in while it runs.
export function removeTree(p) {
  let st;
  try { st = lstatSync(p); } catch { return; }
  if (st.isSymbolicLink()) { try { unlinkSync(p); } catch { /* gone */ } return; }
  if (!st.isDirectory() || !realDir(path.dirname(p))) return;
  spawnSync('/bin/rm', ['-rf', '--', p], { env: {}, stdio: 'ignore' });
}

// A run home or the cache folder as a sandbox profile names it: its parent resolved (so /tmp still becomes
// /private/tmp), its own name never, since a sandbox can swap it for a link (to the real home, say). A link
// or a non-folder there refuses the run.
export function pinnedPath(p) {
  const parent = path.dirname(path.resolve(p));
  let real;
  try { real = path.join(realpathSync(parent), path.basename(p)); } catch { real = path.resolve(p); }
  let st;
  try { st = lstatSync(p); } catch { return real; }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new LinkedPath(`${p} is ${st.isSymbolicLink() ? 'a symlink' : 'not a folder'}, as a sandboxed run may have left it: delete it by hand`);
  }
  return real;
}

// Run homes left by runs that never got to remove them, a day or more old.
export function removeOldRunHomes({ home = os.homedir(), env = process.env, projectId = 'default', now = Date.now(), maxAgeMs = 86_400_000 } = {}) {
  const parent = runHomesDir({ home, env, projectId });
  let names = [];
  try { names = readdirSync(parent); } catch { return []; }
  const removed = [];
  for (const n of names) {
    const p = path.join(parent, n);
    try { if (now - lstatSync(p).mtimeMs < maxAgeMs) continue; } catch { continue; }
    removeTree(p);
    removed.push(p);
  }
  return removed;
}
