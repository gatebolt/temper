import { join } from 'node:path';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';

const HANDOFF = /`(?<path>\.scratch\/[^/`]+\/handoffs\/[^./]+\.(?<role>[^./]+)\.r\d+\.[^./]+\.md)`/;
const ABOUT = /^about: .+$/m;
const RANGE = /[0-9a-f]{40}\.\.[0-9a-f]{40}/;

// An example is about work and commits of its own: these become the session's.
export function exampleReport({ startMessage, folder, report, edits = [] }) {
  const { path, role } = HANDOFF.exec(startMessage).groups;
  const text = edits
    .reduce((edited, [from, to]) => edited.replace(from, to), ROLE_SPECS[role].examples[report].text)
    .replace(ABOUT, ABOUT.exec(startMessage)[0])
    .replace(/^diff: .*$/m, `diff: ${RANGE.exec(startMessage)}`);
  return { file: join(folder, path), text };
}
