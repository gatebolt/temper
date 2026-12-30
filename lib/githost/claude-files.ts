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

// The first file that `head` changes on `base` and that Claude Code loads and runs, or null. Both are branches as the
// host's mirror last fetched them from GitHub: never the clone's refs, which a card can write.
export function changesClaudeLoads({ mirror }: Pick<GitHost, 'mirror'>, base: string, head: string): string | null {
  const [from, to] = [base, head].map((branch) => `refs/remotes/origin/${branch}`);
  const diff = ['-c', 'core.quotePath=false', 'diff', '--raw', '-z', '--no-renames', from, to, '--', ...CLAUDE_PATHS];
  const { out, cut } = gitHead(mirror, diff, isolatedGitEnv());
  const changes = out.split('\0');
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const [, mode] = changes[i].split(' ');
    if (isLoaded(changes[i + 1], mode)) return changes[i + 1];
  }
  return cut ? '.claude' : null;
}
