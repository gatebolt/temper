import { DASH, repoPath } from './proof.ts';
import type { Refusal } from './types.ts';

export type DesignFile = { path: string; change: 'new' | 'change'; job: string };

const FILE_LINE = new RegExp(`^([^\\s\`]+) +${DASH} +(new|change) +${DASH} +(\\S.*)$`);
// Wider than FILE_LINE, so that a mistyped file line is refused and not read as prose.
const MEANT_AS_FILE_LINE = new RegExp(`^(?:- +)?\\S+ +(?:${DASH}|- +(?:new|change)\\b)`);
const SHAPE = 'a file line is "<path> — new|change — <job>"';

export function readDesign(markdown: string, existingFiles: ReadonlySet<string>): DesignFile[] | Refusal {
  const files = new Map<string, DesignFile>();
  for (const line of markdown.split('\n').map((raw) => raw.trim())) {
    if (!MEANT_AS_FILE_LINE.test(line)) continue;
    const file = readFileLine(line);
    if ('refused' in file) return file;
    if (files.has(file.path)) return { refused: `${file.path} is listed twice` };
    const problem = existenceProblem(file, existingFiles);
    if (problem !== null) return { refused: problem };
    files.set(file.path, file);
  }
  return files.size === 0 ? { refused: `the design lists no file; ${SHAPE}` } : [...files.values()];
}

function readFileLine(line: string): DesignFile | Refusal {
  const match = FILE_LINE.exec(line);
  if (!match) return { refused: `${SHAPE}: ${line}` };
  const [, path, change, job] = match;
  return { path: repoPath(path), change: change === 'new' ? 'new' : 'change', job };
}

function existenceProblem({ path, change }: DesignFile, existingFiles: ReadonlySet<string>): string | null {
  const exists = existingFiles.has(path);
  if (change === 'change' && !exists) return `${path} is marked change, but the repo has no such file`;
  if (change === 'new' && exists) return `${path} is marked new, but the repo already has it`;
  return null;
}
