export const OWN_RESULT_RULE = [
  'Run each proof command in a Bash call of its own, exactly as you write it here. Code finds it in the session log and reads its exit code. Only `2>&1` may come after it. When it needs a folder, write that too: `cd <folder> && <command>`.',
  '',
  '- Counts: `npm test`',
  '- Does not count: `npm test | tail -30` and `npm test; echo $?`. Each hides the result of `npm test`, and the handoff is refused.',
].join('\n');

const ERRORS_WITH_OUTPUT = / 2>&1$/;
const LEADING_CD = /^cd [^&]+&&/;
const HIDING_CHARACTER = /[`|;&\n\r]/;
const NEGATED = /(?:^|&&\s*)!/;

function withoutRedirect(command: string): string {
  return command.trim().replace(ERRORS_WITH_OUTPUT, '');
}

function fromWorktree(command: string, worktree: string): string {
  const plain = withoutRedirect(command);
  const intoWorktree = `cd ${worktree} && `;
  if (plain.startsWith(intoWorktree)) return plain.slice(intoWorktree.length);
  const intoFolder = `cd ${worktree}/`;
  return plain.startsWith(intoFolder) ? `cd ${plain.slice(intoFolder.length)}` : plain;
}

export function showsOwnResult(written: string, logged: string, worktree: string): boolean {
  return fromWorktree(written, worktree) === fromWorktree(logged, worktree);
}

export function mentions(written: string, logged: string): boolean {
  return logged.includes(withoutRedirect(written));
}

export function hidesItsResult(written: string): boolean {
  const plain = withoutRedirect(written);
  return NEGATED.test(plain) || HIDING_CHARACTER.test(plain.replaceAll('&&', ''));
}

export function joinsCommands(written: string): boolean {
  return written.trim().replace(LEADING_CD, '').includes('&&');
}
