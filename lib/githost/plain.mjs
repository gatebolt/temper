// The plain-git host: the only code that sets up or pushes to origin.
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isolatedGitEnv, runGit } from '../safe-git.mjs';

const COMMITS = 'subject line only, lowercase, at most 80 characters, saying what changed; one logical change per commit, and each commit passes its gates';
const IGNORE = '.claude/worktrees/';

const git = (args, opts) => runGit(args, opts).trim();

// An undefined path would reach git as `-C undefined`, or a blank one as `-C ''`, which is the cwd:
// refuse both before any git runs.
function required(fields) {
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value !== 'string' || value.trim() === '') throw new Error(`${name} is missing`);
  }
}

// Local clones hard-link objects, so a card overwriting one in the loop folder would change the bare repo's.
// Clone with --no-hardlinks; unshareObjects repairs older clones.

// Gives every hard-linked object file its own inode. Returns the count.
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

// Throws with fsck's first error line.
export function verifyBare(barePath) {
  required({ barePath });
  try {
    git(['--git-dir', barePath, 'fsck', '--no-dangling', '--no-progress']);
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

// The fields a temper.md needs, with new-app defaults. Without a Gates: line every land would be Blocked.
const DEFAULT_FIELDS = [['Gates', 'none'], ['Risky paths', 'none'], ['Verify', 'none'], ['Commits', COMMITS]];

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

// Committed in the loop folder and pushed so the loop starts clean; in temper-remote mode the user's folder is
// never written to.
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

// Never forces the default branch; --atomic lands both refs or neither. With no branch, only the default branch is
// pushed. `branchLease` (the branch's expected sha on origin, '' for none) lets the branch alone be replaced.
// `env` replaces the push's environment, as a land's scratch clone needs. The receive-pack gets its own hooksPath because
// git doesn't pass -c on to it, and card sessions can write hooks.
const RECEIVE_PACK = 'git -c core.hooksPath=/dev/null receive-pack';
export function publish({ loopFolder, mainCommit, defaultBranch: main, branch, env, branchLease }) {
  required({ loopFolder, mainCommit, defaultBranch: main, ...(branch === undefined ? {} : { branch }) });
  const refs = [`${mainCommit}:refs/heads/${main}`, ...(branch ? [`${branch}:refs/heads/${branch}`] : [])];
  const lease = branch && typeof branchLease === 'string' ? [`--force-with-lease=refs/heads/${branch}:${branchLease}`] : [];
  git(['-C', loopFolder, 'push', '--no-verify', '--atomic', ...lease,
    `--receive-pack=${RECEIVE_PACK}`, 'origin', ...refs], { env });
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// What a land and the loop need from the host, for a bare repo on this disk. Another host (GitHub, say) is another
// factory with these methods.
export function plainHost(originPath) {
  required({ originPath });
  const bare = (args) => git(['--git-dir', originPath, ...args]);
  return {
    // A clone's remote.origin.url names this, and the loop folder fetches from it.
    origin: originPath,
    defaultBranch: () => defaultBranch(originPath),
    mainSha: (main) => bare(['rev-parse', main]),
    branchSha: (branch) => {
      try { return bare(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]); } catch { return null; }
    },
    // Read from the host itself, never from the loop folder's refs, which a card can write. Null when missing.
    readOnMain: (main, file) => {
      try { return runGit(['--git-dir', originPath, 'cat-file', 'blob', `${main}:${file}`]); } catch { return null; }
    },
    // The newest `max` commits on main with the trailer `key: value`, each as [sha, tree, ...the `keys` trailers].
    findMerged: (main, { key, value, keys, max }) => {
      const trailer = (k) => `%x00%(trailers:key=${k},valueonly,separator=%x1f)`;
      const out = bare(['log', '-n', String(max), '-E', `--grep=^${key}: ${escapeRegex(value)}$`, `--format=%x1e%H%x00%T${keys.map(trailer).join('')}`, main]);
      return out.split('\x1e').filter(Boolean).map((r) => r.split('\0').map((f) => f.trim()));
    },
    // No global config, so none of the user's filters run on card content.
    cloneScratch: (dir) => { runGit(['clone', '-q', '--no-hardlinks', originPath, dir], { env: isolatedGitEnv() }); },
    fetchInto: (folder, refspec) => { git(['-C', folder, 'fetch', '-q', '--no-tags', originPath, refspec]); },
    publish,
    // Gives the host's objects their own inodes; returns how many were shared.
    unshare: () => unshareObjects(originPath),
    // Throws with fsck's first error line.
    verify: () => verifyBare(originPath),
  };
}
