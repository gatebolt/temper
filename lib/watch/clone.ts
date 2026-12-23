import type { LinkedBoard } from '../board.ts';
import { MirrorRefusal } from '../githost/github.ts';
import type { GitHost } from '../githost/github.ts';
import { cloneDir } from '../paths.ts';
import { cloneRefusal, cloneProblem, distrustedConfig, safeGit, worktreesDirProblem } from '../safe-git.ts';
import { shellWord } from '../shell-words.ts';
import { firstLine } from './text.ts';
import type { Options } from './types.ts';

export type Cloned = { host: GitHost; clone: string; main: string };
type Opened = { problem: string; passes?: boolean; fix?: string } | (Cloned & { problem?: undefined });

function hasOwnCommits(clone: string, main: string) {
  try {
    return safeGit(clone, ['rev-list', '--count', `refs/remotes/origin/${main}..refs/heads/${main}`]) !== '0';
  } catch {
    return false;
  }
}

// The board's clone, checked, fetched and fast-forwarded: { host, clone, main }, or why not. GitHub is fetched
// into the host's mirror, and the clone from the mirror once its config is checked: a card session may have put a
// command there.
export function openClone(o: Options, project: LinkedBoard): Opened {
  let clone: string;
  let host: GitHost;
  try {
    clone = cloneDir(o.home, project.github);
    host = o.hostFor(project.github);
  } catch (err) {
    return { problem: firstLine(err), fix: "correct the GitHub: line in the project's description in Kaneo" };
  }
  let main: string;
  try {
    host.fetch();
    main = host.defaultBranch();
  } catch (err) {
    if (err instanceof MirrorRefusal) return { problem: err.message };
    return { problem: `could not fetch: ${firstLine(err)}`, passes: true };
  }
  try {
    host.ensureClone(clone, main);
    const risky = distrustedConfig(clone, host.remote) ?? worktreesDirProblem(clone);
    if (risky) return { problem: cloneRefusal(risky) };
    host.fetchInto(clone);
  } catch (err) {
    return { problem: firstLine(err) };
  }
  const inClone = `git -C ${shellWord(clone)}`;
  const why = cloneProblem(clone, main);
  if (why) {
    const fix =
      why === 'has uncommitted changes'
        ? `${inClone} status shows them: move them elsewhere, or undo them`
        : `${inClone} switch ${main}`;
    return { problem: `clone ${why}`, fix };
  }
  try {
    safeGit(clone, ['merge', '-q', '--ff-only', `refs/remotes/origin/${main}`]);
  } catch (err) {
    const problem = `clone's ${main} does not fast-forward to origin/${main}: ${firstLine(err)}`;
    // A lock that a killed git left fails the merge too, and nothing is to be thrown away for that.
    if (!hasOwnCommits(clone, main)) return { problem };
    return {
      problem,
      fix:
        `${inClone} log origin/${main}..${main} shows what only it has: save that elsewhere, then ` +
        `${inClone} reset --hard origin/${main}`,
    };
  }
  return { host, clone, main };
}
