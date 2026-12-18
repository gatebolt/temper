// What a card's review must cover, decided from git and .claude/temper.md rather than by the card's judgement:
// the fixed point the diff is taken from, the panel tier, and whether a quality seat is worth its cost.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { riskyGlobs, riskyPathsValue } from './temper-md.ts';
import { isolatedGitEnv, runGit } from './safe-git.ts';

export const PANEL_LINE_LIMIT = 150;

const escape = (c: string) => c.replace(/[.+^${}()|[\]\\]/g, '\\$&');

// `**` crosses `/` (and may match no segment at all); `*` and `?` do not. A glob with no `/` matches the basename
// at any depth, one with a `/` is anchored at the repo root. A glob ending in `/` is a folder: everything under it.
export function matchesGlob(file: string, glob: string) {
  if (glob.endsWith('/')) glob += '**';
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += escape(c);
  }
  return new RegExp(`^${re}$`).test(glob.includes('/') ? file : file.slice(file.lastIndexOf('/') + 1));
}

const anyGlob = (file: string, globs: string[]) => globs.some((g) => matchesGlob(file, g));
const inDir = (file: string, dirs: string[]) => file.split('/').slice(0, -1).some((s) => dirs.includes(s));
const isTest = (f: string) => inDir(f, ['test', 'tests', '__tests__', 'spec', 'e2e']) || anyGlob(f, ['*.test.*', '*.spec.*', '*_test.*']);
const isLock = (f: string) => anyGlob(f, ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'Cargo.lock', 'poetry.lock',
  'uv.lock', 'go.sum', 'Gemfile.lock', 'composer.lock']);
// Build output sits at the root; a nested build/ or dist/ (src/build/) is as likely hand-written code.
const isGenerated = (f: string) => /^(dist|build)\//.test(f) || inDir(f, ['vendor', 'node_modules'])
  || anyGlob(f, ['*.min.*', '*.map', '*.snap']);
const isConfig = (f: string) => f.slice(f.lastIndexOf('/') + 1).startsWith('.') || anyGlob(f, ['Dockerfile*', 'compose*.yml', 'compose*.yaml',
  'docker-compose*.yml', 'docker-compose*.yaml', '*.json', '*.yml', '*.yaml', '*.toml', '*.ini', '*.cfg', '.*rc']);
const isDocs = (f: string) => anyGlob(f, ['*.md', '*.txt', 'LICENSE*']);

// A card's own spec and plan live under .scratch/ until check removes them; they are not part of the change.
const isScratch = (f: string) => f.split('/')[0] === '.scratch';

export function reviewPlan({ cwd, reviewed = null, wholeBranchReviewed = false, main = null }: {
  cwd: string; reviewed?: string | null; wholeBranchReviewed?: boolean; main?: string | null;
}) {
  const git = (...args: string[]) => runGit(['-C', cwd, ...args], { env: isolatedGitEnv() }).trim();
  const ok = (...args: string[]) => { try { git(...args); return true; } catch { return false; } };
  if (!main) {
    try { main = git('symbolic-ref', '--short', 'refs/remotes/origin/HEAD').replace(/^origin\//, ''); } catch { main = 'main'; }
  }
  const base = ['refs/remotes/origin/' + main, 'refs/heads/' + main].find((ref) => ok('rev-parse', '--verify', '--quiet', `${ref}^{commit}`));
  if (!base) throw new Error(`neither origin/${main} nor ${main} exists`);
  const mergeBase = git('merge-base', base, 'HEAD');

  let fixedPoint = mergeBase;
  let fixedFrom = 'merge-base';
  let fixedReason = `from the merge-base with ${base.replace(/^refs\/(remotes|heads)\//, '')}`;
  if (reviewed) {
    if (!ok('rev-parse', '--verify', '--quiet', `${reviewed}^{commit}`)) fixedReason = `Reviewed: ${reviewed} is not a commit; ${fixedReason}`;
    else if (!ok('merge-base', '--is-ancestor', reviewed, 'HEAD')) fixedReason = `Reviewed: ${reviewed} is not an ancestor of HEAD; ${fixedReason}`;
    else {
      fixedPoint = git('rev-parse', `${reviewed}^{commit}`);
      fixedFrom = 'reviewed';
      fixedReason = `from Reviewed: ${reviewed}`;
    }
  }

  const rows = git('diff', '--numstat', '--no-renames', '-z', fixedPoint, 'HEAD').split('\0').filter(Boolean)
    .map((r) => r.split('\t'));
  const changed = rows.map((r) => r[2]);
  const addedLines = rows.filter(([a, , f]) => a !== '-' && !isScratch(f) && !isTest(f) && !isLock(f) && !isGenerated(f))
    .reduce((n, [a]) => n + Number(a), 0);

  // The merge-base's Risky paths count too, so a branch cannot unmark its own risky files by editing the line.
  const globsIn = (read: () => string) => { try { return riskyGlobs(riskyPathsValue(read()) ?? ''); } catch { return []; } };
  const globs = [...new Set([
    ...globsIn(() => git('show', `${mergeBase}:.claude/temper.md`)),
    ...globsIn(() => readFileSync(join(cwd, '.claude', 'temper.md'), 'utf8')),
  ])];
  const risky = changed.filter((f) => anyGlob(f, globs));

  let panel = 'light';
  let panelReason = `${addedLines} hand-written lines outside tests (${PANEL_LINE_LIMIT} or fewer)`;
  if (risky.length) { panel = 'full'; panelReason = `touches ${risky.join(', ')} (risky)`; }
  else if (addedLines > PANEL_LINE_LIMIT) { panel = 'full'; panelReason = `${addedLines} hand-written lines outside tests (over ${PANEL_LINE_LIMIT})`; }

  const code = changed.some((f) => !isScratch(f) && !isTest(f) && !isConfig(f) && !isDocs(f) && !isLock(f) && !isGenerated(f));
  const quality = !wholeBranchReviewed && code;
  const qualityReason = wholeBranchReviewed ? 'a whole-branch review already ran'
    : code ? 'the diff changes code' : 'the diff has only tests, config, docs, lockfiles or generated files';

  const real = changed.filter((f) => !isScratch(f));
  // A markdown file inside a dot-folder (.claude/temper.md) is configuration, not documentation.
  const nonDocs = real.find((f) => !isDocs(f) || f.split('/').slice(0, -1).some((s) => s.startsWith('.')));
  const docsOnly = real.length > 0 && nonDocs === undefined;
  const docsOnlyReason = docsOnly ? 'every change is docs' : real.length ? `the diff changes ${nonDocs}` : 'nothing outside .scratch changed';

  return { fixedPoint, fixedFrom, fixedReason, panel, panelReason, quality, qualityReason, addedLines, risky, docsOnly, docsOnlyReason };
}
