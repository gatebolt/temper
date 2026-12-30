import { runGit } from '../safe-git.ts';
import type { CardWorktree } from './card-types.ts';
import { designPath, handoffPathFor, planPath, scratchDir } from './core/card-files.ts';
import type { BranchReports } from './core/decisions/branch-texts.ts';
import { parseHandoffName } from './core/handoff-name.ts';
import type { HandoffName } from './core/types.ts';
import { ownChanges } from './own-changes.ts';

type WrittenReport = ReturnType<BranchReports['all']>[number];

const COMMIT_LINE = 'commit ';

// What the branch's whole history holds, as each Check takes .scratch/ out of the branch.
export function branchReports(worktree: CardWorktree, slug: string): BranchReports {
  const tip = worktree.head();
  const base = worktree.baseInBranch(tip);
  const git = (...args: string[]) => runGit(['-C', worktree.path, ...args], { maxBuffer: Infinity });
  const commits = git('rev-list', tip).split('\n').filter(Boolean);
  const pathOf = (name: HandoffName) => handoffPathFor({ slug, ...name });

  return {
    base,
    tip,
    fullCommit: (short) => commits.find((commit) => commit.startsWith(short)) ?? null,
    report: (name, at) => worktree.lastText(pathOf(name), at),
    plan: (at) => worktree.lastText(planPath(slug), at),
    design: (at) => worktree.lastText(designPath(slug), at),
    all() {
      const added = ['--diff-filter=A', '--no-renames', '--name-only', `--format=${COMMIT_LINE}%H`];
      const range = [tip, `^${base}`, '--', `${scratchDir(slug)}handoffs/`];
      return firstOfEach(git('log', '--topo-order', '--reverse', ...added, ...range).split('\n'), pathOf);
    },
    filesSince(commit) {
      const inBranch = { atStart: worktree.baseInBranch(commit), now: base };
      return ownChanges(worktree.path, { from: commit, to: tip }, inBranch).map(({ file }) => file);
    },
  };
}

function firstOfEach(lines: readonly string[], pathOf: (name: HandoffName) => string): WrittenReport[] {
  const found = new Map<string, WrittenReport>();
  let commit = '';
  for (const line of lines) {
    if (line.startsWith(COMMIT_LINE)) commit = line.slice(COMMIT_LINE.length);
    const name = parseHandoffName(line);
    if ('refused' in name || pathOf(name) !== line || found.has(line)) continue;
    found.set(line, { name, commit });
  }
  return [...found.values()];
}
