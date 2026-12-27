import { LIST_MARKER, sectionsUnder } from './markdown.ts';
import { DASH, repoPath } from './line-format.ts';
import type { Refusal } from './types.ts';

export type DesignFile = { path: string; change: 'new' | 'change'; job: string };

const FILE_LINE = new RegExp(`^([^\\s\`*|]+) +${DASH} +(new|change) +${DASH} +(\\S.*)$`);
const TABLE_ROW = /^\s*\|/;
export const DESIGN_FILES_HEADING = '## Files';
export const DESIGN_FILE_LINE = '<path> — new|change — <job>';
const SHAPE = `a file line is "${DESIGN_FILE_LINE}"`;
const WRITE_ONE = `write one that lists each file as "- ${DESIGN_FILE_LINE}"`;

export function readDesign(markdown: string, existingFiles: ReadonlySet<string>): DesignFile[] | Refusal {
  const files = readFileList(markdown);
  if ('refused' in files) return files;
  const problem = files.map((file) => existenceProblem(file, existingFiles)).find((found) => found !== null);
  return problem === undefined ? files : { refused: problem };
}

// The design was accepted before, so its files are not checked against the repo again.
export function designFilesIn(markdown: string): string[] | Refusal {
  const files = readFileList(markdown);
  return 'refused' in files ? files : files.map(({ path }) => path);
}

function readFileList(markdown: string): DesignFile[] | Refusal {
  const files = new Map<string, DesignFile>();
  const section = filesSection(markdown);
  if ('refused' in section) return section;
  for (const line of section) {
    const file = readFileLine(line.replace(LIST_MARKER, '').trim());
    if ('refused' in file && isPlainText(line)) continue;
    if ('refused' in file) return file;
    if (files.has(file.path)) return { refused: `${file.path} is listed twice` };
    files.set(file.path, file);
  }
  return files.size === 0 ? { refused: `the design lists no file; ${SHAPE}` } : [...files.values()];
}

export function fileOutsideDesign(files: readonly string[], designFiles: readonly string[] | null): string | undefined {
  if (designFiles === null) return undefined;
  const designed = new Set(designFiles.map(repoPath));
  return files.find((file) => !designed.has(file));
}

function filesSection(markdown: string): string[] | Refusal {
  const sections = sectionsUnder(DESIGN_FILES_HEADING, markdown);
  if ('refused' in sections) return sections;
  if (sections.length === 0) return { refused: `the design has no "${DESIGN_FILES_HEADING}" section; ${WRITE_ONE}` };
  if (sections.length > 1)
    return { refused: `the design has more than one "${DESIGN_FILES_HEADING}" section; ${WRITE_ONE}` };
  return sections[0];
}

function isPlainText(line: string): boolean {
  return !LIST_MARKER.test(line) && !TABLE_ROW.test(line);
}

function readFileLine(line: string): DesignFile | Refusal {
  const match = FILE_LINE.exec(line);
  if (!match) return { refused: `${SHAPE}: ${line}` };
  const [, path, change, job] = match;
  return { path: repoPath(path), change: change === 'new' ? 'new' : 'change', job };
}

function existenceProblem({ path, change }: DesignFile, existingFiles: ReadonlySet<string>): string | null {
  const exists = existingFiles.has(path);
  if (change === 'change' && !exists) return `${path} is marked change, but the repo had no such file before this card`;
  if (change === 'new' && exists) return `${path} is marked new, but the repo already has it`;
  return null;
}
