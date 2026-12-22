import { readFileSync } from 'node:fs';
import { parseFlags } from '../cli.ts';
import { appendSnapshot, worktreeTree } from '../team/worktree-snapshots.ts';

const { worktree, file } = parseFlags(process.argv.slice(2), { required: ['worktree', 'file'] });
const { tool_use_id: toolUseId } = JSON.parse(readFileSync(0, 'utf8')) as { tool_use_id?: unknown };
if (typeof toolUseId !== 'string') throw new Error('the hook input has no tool_use_id');
appendSnapshot(String(file), { toolUseId, tree: worktreeTree(String(worktree)) });
