import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';

const HANDOFF = /`(?<path>\.scratch\/[^/`]+\/handoffs\/[^./]+\.(?<role>[^./]+)\.r\d+\.(?<sessionId>[^./]+)\.md)`/;
const ABOUT = /^about: .+$/m;
const RANGE = /[0-9a-f]{40}\.\.[0-9a-f]{40}/;

// An example is about work, commits and a QA level of its own: these become the session's.
export function exampleReport({ startMessage, folder, report, edits = [] }) {
  const { path, role, sessionId } = HANDOFF.exec(startMessage).groups;
  const [note] = globSync(`.scratch/*/notes/*.${sessionId}.md`, { cwd: folder });
  const level = note && /^QA level: (\d)/m.exec(readFileSync(join(folder, note), 'utf8'))?.[1];
  const text = edits
    .reduce((edited, [from, to]) => edited.replace(from, to), ROLE_SPECS[role].examples[report].text)
    .replace(ABOUT, ABOUT.exec(startMessage)[0])
    .replace(/^diff: .*$/m, `diff: ${RANGE.exec(startMessage)}`)
    .replace(/^level: .*$/m, `level: ${level}`);
  return { file: join(folder, path), text };
}
