import { deny } from './deny.mjs';

// The one gh call card sessions may make: `start`'s default-branch query.
const GH_ALLOWED = ['repo', 'view', '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name'];
export const ghAllowed = (args) => args.length === GH_ALLOWED.length && args.every((a, i) => a === GH_ALLOWED[i]);

export function checkGh(args) {
  if (!ghAllowed(args)) deny('gh is not available in plain-git mode; only the default-branch query is answered');
}
