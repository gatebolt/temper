const CONFLICTED = 1;

export type Sides = { mine: string; newest: string };

// Changes no branch and no worktree. In a file that conflicts, the tree has both sides between markers.
export function mergedTree(
  git: (...args: string[]) => string,
  { mine, newest }: Sides,
  ...options: string[]
): { tree: string; conflicts: string[] } {
  // The .gitattributes of the base on GitHub say how a file merges: a role could say its own always merge.
  const mergeTree = [`--attr-source=${newest}`, 'merge-tree', '--write-tree', '-z', '--name-only', ...options];
  try {
    const [tree] = git(...mergeTree, mine, newest).split('\0');
    return { tree, conflicts: [] };
  } catch (err) {
    const { status, stdout } = err as { status: unknown; stdout: unknown };
    if (status !== CONFLICTED) throw err;
    const [tree] = String(stdout).split('\0');
    return { tree, conflicts: conflictsIn(String(stdout)) };
  }
}

// The tree and the conflicted files, an empty field, then the messages. A folder that was split conflicts in no file.
function conflictsIn(output: string): string[] {
  const filesEnd = output.indexOf('\0\0');
  const [, ...files] = output.slice(0, filesEnd).split('\0');
  return files.length > 0 ? files : [conflictMessages(output.slice(filesEnd)).join('; ')];
}

// Each message follows its type, and ends in a newline.
function conflictMessages(output: string): string[] {
  const fields = output.split('\0');
  const isMessage = (field: string, i: number) => field.endsWith('\n') && fields[i - 1].startsWith('CONFLICT');
  return fields.filter(isMessage).map((message) => message.trim());
}
