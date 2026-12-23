import { readFileSync, realpathSync } from 'node:fs';
import { parseFlags } from '../cli.ts';
import { saveSnapshot } from '../team/worktree-snapshots.ts';
import { oneLine } from '../watch/text.ts';

type Flags = { worktree: string; file: string };

try {
  const { worktree, file } = parseFlags(process.argv.slice(2), { required: ['worktree', 'file'] }) as Flags;
  const { tool_use_id: toolUseId, cwd } = JSON.parse(readFileSync(0, 'utf8')) as { tool_use_id?: unknown; cwd?: unknown };
  if (typeof toolUseId !== 'string') throw new Error('the hook input has no tool_use_id');
  if (typeof cwd !== 'string') throw new Error('the hook input has no cwd');
  saveSnapshot({ worktree, file, toolUseId, folder: realpathSync(cwd) });
} catch (err) {
  const { stderr, message } = err as Error & { stderr?: string };
  process.stderr.write(`temper-worktree-snapshot: ${oneLine(stderr || message)}\n`);
  process.exit(1);
}
