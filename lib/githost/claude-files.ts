import { gitHead, isolatedGitEnv } from '../safe-git.ts';
import type { GitHost } from './github.ts';

// Any of these changes how the next session behaves. Only the root .claude/temper.md may change, and not into a
// symlink.
const CLAUDE_LOADED = /(^|\/)\.claude\/|(^|\/)\.mcp\.json$/i;
const TEMPER_MD = /^\.claude\/temper\.md$/i;
const UNDER_CLAUDE = /(^|\/)\.claude(\/|$)/i;
const CLAUDE_PATHS = [':(glob,icase)**/.claude', ':(glob,icase)**/.claude/**', ':(glob,icase)**/.mcp.json'];
const SYMLINK = '120000';

function isLoaded(file: string, mode: string) {
  if (mode === SYMLINK && UNDER_CLAUDE.test(file)) return true;
  return CLAUDE_LOADED.test(file) && (mode === SYMLINK || !TEMPER_MD.test(file));
}

type LoadedFiles = { files: string[]; isCut: boolean };

// The first file that `head` changes on `base` and that Claude Code loads and runs, or null. One that is as on main, or
// gone as it is there, was the user's to merge already. All are branches as the host's mirror last fetched them from
// GitHub: never the clone's refs, which a card can write.
export function changesClaudeLoads(
  { mirror }: Pick<GitHost, 'mirror'>, base: string, head: string, main: string,
): string | null {
  const changed = loadedFilesBetween(mirror, base, head);
  const unlikeMain = loadedFilesBetween(mirror, main, head);
  const own = changed.files.filter((file) => unlikeMain.isCut || unlikeMain.files.includes(file));
  return own[0] ?? (changed.isCut ? '.claude' : null);
}

function loadedFilesBetween(mirror: string, ...branches: [from: string, to: string]): LoadedFiles {
  const [from, to] = branches.map((branch) => `refs/remotes/origin/${branch}`);
  const diff = ['-c', 'core.quotePath=false', 'diff', '--raw', '-z', '--no-renames', from, to, '--', ...CLAUDE_PATHS];
  const { out, cut } = gitHead(mirror, diff, isolatedGitEnv());
  const changes = out.split('\0');
  const files: string[] = [];
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const [, mode] = changes[i].split(' ');
    if (isLoaded(changes[i + 1], mode)) files.push(changes[i + 1]);
  }
  return { files, isCut: cut };
}
