import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { noteText } from '../lib/team/core/note.ts';
import { startMessage } from '../lib/team/core/start-message.ts';
import type { Role } from '../lib/team/core/types.ts';
import { readEvalCase, type EvalCase } from './eval-case.ts';

type CaseLimits = { maxTurns: number; timeoutSeconds: number };

export const EVALS_DIR = fileURLToPath(new URL('../evals/', import.meta.url));
const BRIEFS_DIR = fileURLToPath(new URL('../lib/team/briefs/', import.meta.url));
const CASE_MARKERS = ['invocation.json', 'prompt.md', 'case.yaml'];
const PROMPT = 'prompt.md';
const NOTE = 'note.md';
const RUNS = 3;
const TOOLS = ['Read', 'Glob', 'Grep', 'Skill', 'Write', 'Edit', 'Bash'];
const RESEARCH_TOOLS = ['WebFetch', 'WebSearch'];
const NO_BOARD =
  'This is an eval, and temper-board is not reachable. The card is card.md in the working directory, with its comments. ' +
  'Read card.md wherever your rules say to run temper-board, and never call temper-board.';
const NOTE_NO_BOARD = 'temper-board is not reachable in this eval: the card is card.md in the working directory.';

const LIMITS: Record<Role, CaseLimits> = {
  researcher: { maxTurns: 60, timeoutSeconds: 900 },
  architect: { maxTurns: 40, timeoutSeconds: 900 },
  'tech-lead': { maxTurns: 40, timeoutSeconds: 600 },
  engineer: { maxTurns: 60, timeoutSeconds: 900 },
  reviewer: { maxTurns: 40, timeoutSeconds: 600 },
  'tech-writer': { maxTurns: 40, timeoutSeconds: 600 },
  qa: { maxTurns: 50, timeoutSeconds: 900 },
  check: { maxTurns: 60, timeoutSeconds: 1200 },
  investigator: { maxTurns: 50, timeoutSeconds: 900 },
};

export function caseDirs(evalsDir: string): string[] {
  return readdirSync(evalsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(evalsDir, entry.name))
    .filter((dir) => CASE_MARKERS.some((file) => existsSync(join(dir, file))))
    .sort();
}

export function staleFiles(evalsDir: string): string[] {
  return caseDirs(evalsDir).flatMap((dir) =>
    Object.entries(generatedFiles(dir))
      .map(([file, expected]) => ({ path: join(dir, file), expected }))
      .filter(({ path, expected }) => currentText(path) !== expected)
      .map(({ path }) => path),
  );
}

export function writeCaseFiles(evalsDir: string): void {
  for (const dir of caseDirs(evalsDir)) {
    for (const [file, text] of Object.entries(generatedFiles(dir))) {
      const path = join(dir, file);
      if (text === null) rmSync(path, { force: true });
      else writeFileSync(path, text);
    }
  }
}

function currentText(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

function generatedFiles(dir: string): Record<string, string | null> {
  const evalCase = readEvalCase(join(dir, 'invocation.json'));
  const name = dir.slice(dir.lastIndexOf('/') + 1);
  const { note } = evalCase.invocation;
  return {
    [PROMPT]: promptFile(name, evalCase),
    [NOTE]: note === null ? null : `${noteText(note)}\n\n${NOTE_NO_BOARD}\n`,
  };
}

function promptFile(name: string, { invocation, model }: EvalCase): string {
  const { role } = invocation;
  const tools = role === 'researcher' ? [...TOOLS, ...RESEARCH_TOOLS] : TOOLS;
  const frontmatter = [
    `name: ${name}`,
    `tags: [${role}]`,
    `runs: ${RUNS}`,
    `max_turns: ${LIMITS[role].maxTurns}`,
    `timeout_seconds: ${LIMITS[role].timeoutSeconds}`,
    `allowed_tools: [${tools.join(', ')}]`,
    `model: ${model}`,
    `append_system_prompt: '${NO_BOARD}'`,
  ];
  const message = startMessage({ shared: brief('shared'), role: brief(role) }, invocation);
  return ['---', ...frontmatter, '---', '', message.trimEnd(), ''].join('\n');
}

function brief(name: string): string {
  return readFileSync(join(BRIEFS_DIR, `${name}.md`), 'utf8');
}
