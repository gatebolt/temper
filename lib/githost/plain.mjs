// The plain-git host: the only code that sets up or pushes to the repo's origin. Shells out to git only.
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const COMMITS = 'subject line only, lowercase, at most 80 characters, saying what changed; one logical change per commit, and each commit passes its gates';
const IGNORE = '.claude/worktrees/';

// Every call names its repo with -C or --git-dir, so git's own repo-locating variables (GIT_DIR, which
// `git rebase --exec` exports in a linked worktree, and the rest) could only point it at the wrong one.
const LOCATING = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_PREFIX'];
const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !LOCATING.includes(k)));
const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: gitEnv(), ...opts }).trim();

// An undefined path would reach git as `-C undefined`, or a blank one as `-C ''`, which is the cwd:
// refuse both before any git runs.
function required(fields) {
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value !== 'string' || value.trim() === '') throw new Error(`${name} is missing`);
  }
}

// Every clone here is from a local path, and git hard-links a local clone's objects by default. A card
// session may write the loop folder's .git, and the sandbox checks writes by path, not by inode: an object
// it overwrote there would change the bare repo's too, so its main, without review. So every clone is
// --no-hardlinks, and unshareObjects breaks the links a clone made before that.

// Gives every object file of a git dir that shares its inode with another file (a hard link, from an
// older local clone) an inode of its own: copied beside itself, then renamed over. The content is the
// same; only the sharing goes. Returns how many files it unshared.
export function unshareObjects(gitDir) {
  required({ gitDir });
  const root = join(gitDir, 'objects');
  let count = 0;
  const walk = (dir) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.isFile()) continue;
      const st = statSync(p);
      if (st.nlink < 2) continue;
      const copy = `${p}.temper-unshare`;
      copyFileSync(p, copy);
      chmodSync(copy, st.mode & 0o777);
      renameSync(copy, p);
      count += 1;
    }
  };
  walk(root);
  return count;
}

// git fsck of the bare repo: every object's content matches its name, and everything main reaches is
// there. Throws with fsck's first error line when it doesn't.
export function verifyBare(barePath) {
  required({ barePath });
  try {
    git(['-c', 'core.hooksPath=/dev/null', '--git-dir', barePath, 'fsck', '--no-dangling', '--no-progress']);
  } catch (err) {
    const line = String(err.stderr || err.message).split('\n').map((l) => l.trim()).find(Boolean) ?? 'git fsck failed';
    throw new Error(`the bare repo fails git fsck: ${line}`);
  }
}

function refuseExisting(...paths) {
  for (const p of paths) if (existsSync(p)) throw new Error(`${p} already exists`);
}

function excludeWorktrees(folder) {
  const file = join(folder, '.git', 'info', 'exclude');
  mkdirSync(dirname(file), { recursive: true });
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (!text.split('\n').includes(IGNORE)) appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}${IGNORE}\n`);
}

// The fields a temper.md needs, with the defaults a new app starts from. Without a Gates: line every land
// would be Blocked.
const DEFAULT_FIELDS = [['Gates', 'none'], ['Risky paths', 'none'], ['Verify', 'none'], ['Commits', COMMITS]];

// Adds or replaces the Board and Origin lines, and adds any default field the file lacks, leaving them
// uncommitted.
function writeLines(folder, { boardLine, originPath }) {
  const file = join(folder, '.claude', 'temper.md');
  mkdirSync(dirname(file), { recursive: true });
  const kept = existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').filter((l) => !/^- (Board|Origin): /.test(l))
    : ['# temper', ''];
  while (kept.length && kept[kept.length - 1] === '') kept.pop();
  if (kept.length && !/^\s*-\s/.test(kept[kept.length - 1])) kept.push('');
  const has = (field) => kept.some((l) => new RegExp(`^\\s*(?:-\\s*)?${field}:`).test(l));
  const missing = DEFAULT_FIELDS.filter(([field]) => !has(field)).map(([field, value]) => `- ${field}: ${value}`);
  writeFileSync(file, `${[...kept, ...missing, `- Board: ${boardLine}`, `- Origin: ${originPath}`].join('\n')}\n`);
}

export function createNewApp({ name, barePath, clonePath, boardLine, gatesLine = 'none' }) {
  required({ name, barePath, clonePath, boardLine });
  refuseExisting(barePath, clonePath);
  git(['init', '--bare', '-q', '-b', 'main', barePath]);
  git(['clone', '-q', '--no-hardlinks', barePath, clonePath]);
  git(['-C', clonePath, 'checkout', '-q', '-B', 'main']);
  writeFileSync(join(clonePath, 'README.md'), `# ${name}\n`);
  writeFileSync(join(clonePath, '.gitignore'), `${IGNORE}\n`);
  mkdirSync(join(clonePath, '.claude'), { recursive: true });
  writeFileSync(join(clonePath, '.claude', 'temper.md'), [
    '# temper', '',
    `- Gates: ${gatesLine}`,
    '- Risky paths: none',
    '- Verify: none',
    `- Commits: ${COMMITS}`,
    `- Board: ${boardLine}`,
    `- Origin: ${barePath}`, '',
  ].join('\n'));
  git(['-C', clonePath, 'add', '-A']);
  git(['-C', clonePath, 'commit', '-q', '-m', `start ${name}`]);
  git(['-C', clonePath, 'push', '-q', 'origin', 'main']);
  return { loopFolder: clonePath, originPath: barePath };
}

function folderDefaultBranch(folder) {
  const exists = (ref) => { try { git(['-C', folder, 'rev-parse', '--verify', '--quiet', ref]); return true; } catch { return false; } };
  try {
    return git(['-C', folder, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).replace(/^[^/]+\//, '');
  } catch { /* no remote HEAD recorded */ }
  for (const name of ['main', 'master']) if (exists(`refs/heads/${name}`)) return name;
  throw new Error(`cannot tell the default branch of ${folder}: no origin/HEAD, and no main or master branch`);
}

// The Board: and Origin: lines are committed in the loop folder and pushed to the bare repo, so the loop
// starts from a clean checkout. In temper-remote mode the user's own folder is never written to: the
// lines reach it with `git pull temper <default>`.
export function attachExisting({ folder, barePath, loopClonePath, boardLine }) {
  required({ folder, barePath, loopClonePath, boardLine });
  const hasRemote = git(['-C', folder, 'remote']) !== '';
  refuseExisting(barePath, ...(hasRemote ? [loopClonePath] : []));
  const main = folderDefaultBranch(folder);
  if (!hasRemote) {
    const current = git(['-C', folder, 'branch', '--show-current']);
    if (current !== main) throw new Error(`${folder} is not on ${main}: switch to it first, since the loop runs there`);
  }
  git(['clone', '-q', '--no-hardlinks', '--bare', folder, barePath]);
  git(['--git-dir', barePath, 'symbolic-ref', 'HEAD', `refs/heads/${main}`]);
  let loopFolder = folder;
  let mode = 'origin';
  if (hasRemote) {
    git(['-C', folder, 'remote', 'add', 'temper', barePath]);
    git(['clone', '-q', '--no-hardlinks', barePath, loopClonePath]);
    loopFolder = loopClonePath;
    mode = 'temper-remote';
  } else {
    git(['-C', folder, 'remote', 'add', 'origin', barePath]);
    git(['-C', folder, 'fetch', '-q', 'origin']);
    git(['-C', folder, 'branch', '-q', `--set-upstream-to=origin/${main}`, main]);
  }
  excludeWorktrees(loopFolder);
  writeLines(loopFolder, { boardLine, originPath: barePath });
  git(['-C', loopFolder, 'add', '--', '.claude/temper.md']);
  git(['-C', loopFolder, 'commit', '-q', '-m', 'link the kaneo board', '--', '.claude/temper.md']);
  publish({ loopFolder, mainCommit: git(['-C', loopFolder, 'rev-parse', 'HEAD']), defaultBranch: main });
  return { loopFolder, originPath: barePath, mode };
}

export function defaultBranch(originPath) {
  required({ originPath });
  return git(['--git-dir', originPath, 'symbolic-ref', '--short', 'HEAD']);
}

// Never forces, and --atomic lands both refs or neither: a non-fast-forward makes git exit non-zero.
// With no branch, only the default branch is pushed. A card session can write the loop folder's hooks,
// so the push runs none of them.
// `env` replaces the environment the push runs with, as a land's scratch clone needs.
export function publish({ loopFolder, mainCommit, defaultBranch: main, branch, env }) {
  required({ loopFolder, mainCommit, defaultBranch: main, ...(branch === undefined ? {} : { branch }) });
  const refs = [`${mainCommit}:refs/heads/${main}`, ...(branch ? [`${branch}:refs/heads/${branch}`] : [])];
  git(['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', loopFolder, 'push', '--no-verify', '--atomic', 'origin', ...refs], env ? { env } : {});
}
