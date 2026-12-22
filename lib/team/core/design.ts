import { LIST_MARKER, withoutFencedBlocksOrComments } from './markdown.ts';
import { DASH, repoPath } from './line-format.ts';
import type { Refusal } from './types.ts';

export type DesignFile = { path: string; change: 'new' | 'change'; job: string };

const FILE_LINE = new RegExp(`^([^\\s\`*|]+) +${DASH} +(new|change) +${DASH} +(\\S.*)$`);
const LIST_OR_TABLE_MARKER = /^(?:(?:[-*]|\d+\.)\s+|\|\s*)/;
const FIRST_TOKEN = new RegExp(`^(?:(?!${DASH})[^\\s:,])*`);
const LOOKS_LIKE_PATH = /\/|\.[A-Za-z]\w*[`*]*$/;
const SEPARATOR = `(?:${DASH}|[:,|()]|(?<=\\s)-{1,2}(?=\\s))`;
const CHANGE_BETWEEN_SEPARATORS = new RegExp(`${SEPARATOR}\\s*(?:new|change)\\s*${SEPARATOR}`, 'i');
const STARTS_WITH_SEPARATOR = new RegExp(`^\\s*${SEPARATOR}`);
const STARTS_WITH_CHANGE_WORD = /^\W*(?:new|change)\b/i;
export const DESIGN_FILE_LINE = '<path> — new|change — <job>';
const SHAPE = `a file line is "${DESIGN_FILE_LINE}"`;

export function readDesign(markdown: string, existingFiles: ReadonlySet<string>): DesignFile[] | Refusal {
  const files = new Map<string, DesignFile>();
  const lines = withoutFencedBlocksOrComments(markdown.split('\n'));
  if ('refused' in lines) return lines;
  for (const line of lines.map((raw) => raw.replace(LIST_MARKER, '').trim())) {
    if (!isMeantAsFileLine(line)) continue;
    const file = readFileLine(line);
    if ('refused' in file) return file;
    if (files.has(file.path)) return { refused: `${file.path} is listed twice` };
    const problem = existenceProblem(file, existingFiles);
    if (problem !== null) return { refused: problem };
    files.set(file.path, file);
  }
  return files.size === 0 ? { refused: `the design lists no file; ${SHAPE}` } : [...files.values()];
}

export function fileOutsideDesign(files: readonly string[], designFiles: readonly string[] | null): string | undefined {
  if (designFiles === null) return undefined;
  const designed = new Set(designFiles.map(repoPath));
  return files.find((file) => !designed.has(file));
}

// Wider than FILE_LINE, so that a mistyped file line is refused and not read as prose.
function isMeantAsFileLine(line: string): boolean {
  const unmarked = line.replace(LIST_OR_TABLE_MARKER, '');
  const [firstToken] = FIRST_TOKEN.exec(unmarked) ?? [''];
  const afterPath = unmarked.slice(firstToken.length);
  const startsLikeFileLine =
    LOOKS_LIKE_PATH.test(firstToken) &&
    (STARTS_WITH_SEPARATOR.test(afterPath) || STARTS_WITH_CHANGE_WORD.test(afterPath));
  return startsLikeFileLine || CHANGE_BETWEEN_SEPARATORS.test(line);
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
