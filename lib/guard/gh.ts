import { deny } from './deny.ts';

// The one gh call card sessions may make: the default-branch query.
const GH_ALLOWED = ['repo', 'view', '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name'];
const ghAllowed = (args: string[]) => args.length === GH_ALLOWED.length && args.every((a, i) => a === GH_ALLOWED[i]);

export function checkGh(args: string[]) {
  if (!ghAllowed(args)) deny('gh is not available to card sessions; only `gh repo view --json defaultBranchRef` is allowed');
}
