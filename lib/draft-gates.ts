import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { refusedGateInWords, refusedGates } from './guarded-gates.ts';
import { safeGit } from './safe-git.ts';
import { readySafetyNet } from './safety-net.ts';
import { gateCommands, gatesValue, NAMES_NO_COMMAND } from './temper-md.ts';

type Where = { repo: string; home: string; env: NodeJS.ProcessEnv };

export function refusedInDraft(draft: string, { repo, home, env }: Where): string[] {
  const gates = gatesIn(draft);
  if (gates.length === 0) return [];
  const safetyNetPkg = readySafetyNet({ home });
  const clone = realpathSync(repo);
  // A gate may reach no board, so none is named.
  const board = { projectId: '', kaneoUrl: '' };
  return inWorktreeOf(clone, (worktree) => refusedGates(gates, { home, env, clone, worktree, safetyNetPkg, ...board })).map(
    refusedGateInWords,
  );
}

function gatesIn(draft: string): string[] {
  const value = gatesValue(readFileSync(draft, 'utf8'));
  if (value === null) throw new Error(`${draft} has no "- Gates:" line`);
  const gates = gateCommands(value);
  if (gates === null) throw new Error(`the "- Gates:" line in ${draft} ${NAMES_NO_COMMAND}`);
  return gates;
}

// The guards answer for a card's worktree, where they allow more than in the main checkout.
function inWorktreeOf<T>(clone: string, work: (worktree: string) => T): T {
  const worktree = path.join(clone, '.claude', 'worktrees', 'gate-check');
  // Forced twice, as git keeps one locked when it was killed while making it.
  const remove = () => {
    if (existsSync(worktree)) safeGit(clone, ['worktree', 'remove', '--force', '--force', worktree]);
  };
  remove();
  try {
    safeGit(clone, ['worktree', 'add', '-q', '--force', '--detach', worktree]);
    return work(worktree);
  } finally {
    remove();
  }
}
