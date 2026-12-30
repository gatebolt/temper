import { isProjectBranch } from '../workflow.ts';
import { defaultBranchOf, type GhCalls } from './gh.ts';
import { HostError, stderrOf } from './host-error.ts';
import { prBase } from './pull-requests.ts';

// `how`: a squash forgets what the branch merged, so one that brings main in is merged with a merge commit.
export type MergeWanted = { base: string; headSha: string; title: string; body: string; how: 'squash' | 'merge' };
// 'not-now': the head or the base has moved, and the next poll looks at it again.
export type MergeAnswer = 'merged' | 'not-now' | { refused: string };

const HAS_MOVED = /\(HTTP 409\)|Base branch was modified/;

export function mergeRefusal(base: string, defaultBranch: string): string | null {
  if (base === defaultBranch) return `temper never merges into the default branch, ${base}: only into a project branch`;
  return isProjectBranch(base) ? null : `temper merges only into a project branch, not into ${base}`;
}

// The user can change the base at any time, and GitHub's merge can't be told which base to expect. So the base is asked
// last of all.
export function mergePr(gh: GhCalls, repo: string, number: number, wanted: MergeWanted): MergeAnswer {
  const defaultBranch = defaultBranchOf(gh, repo);
  const base = prBase(gh, repo, number);
  const refused = mergeRefusal(base, defaultBranch);
  if (refused !== null) return { refused };
  if (base !== wanted.base) return { refused: `the pull request goes into ${base} now, not into ${wanted.base}` };
  return merge(gh, repo, number, wanted);
}

function merge(gh: GhCalls, repo: string, number: number, { headSha, title, body, how }: MergeWanted): MergeAnswer {
  const request = { sha: headSha, commit_title: title, commit_message: body, merge_method: how };
  try {
    gh.write(['api', `repos/${repo}/pulls/${number}/merge`, '--method', 'PUT', '--silent', '--input', '-'],
      JSON.stringify(request));
    return 'merged';
  } catch (err) {
    if (err instanceof HostError && HAS_MOVED.test(stderrOf(err))) return 'not-now';
    throw err;
  }
}
