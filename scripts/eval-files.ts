import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMessage } from '../lib/team/core/start-message.ts';
import type { Model, Role } from '../lib/team/core/types.ts';
import { readEvalCase, type EvalCase } from './eval-case.ts';
import { scaffoldScript } from './eval-scaffold.ts';

type RoleRun = { model: Lowercase<Model>; maxTurns: number; timeoutSeconds: number };

export const EVALS_DIR = fileURLToPath(new URL('../evals/', import.meta.url));
const BRIEFS_DIR = fileURLToPath(new URL('../lib/team/briefs/', import.meta.url));
const CASE_FILE = 'invocation.json';
const CASE_MARKERS = [CASE_FILE, 'prompt.md', 'case.yaml'];
const RUNS = 3;
const TOOLS = ['Read', 'Glob', 'Grep', 'Skill', 'Write', 'Edit', 'Bash'];
const RESEARCH_TOOLS = ['WebFetch', 'WebSearch'];
const NO_BOARD =
  'This is an eval, and temper-board is not reachable. The card is card.md in the working directory, with its comments. ' +
  'Read card.md wherever your rules say to run temper-board, and never call temper-board.';

const ROLE_RUNS: Record<Role, RoleRun> = {
  researcher: { model: 'sonnet', maxTurns: 60, timeoutSeconds: 900 },
  architect: { model: 'opus', maxTurns: 40, timeoutSeconds: 900 },
  'tech-lead': { model: 'opus', maxTurns: 40, timeoutSeconds: 600 },
  engineer: { model: 'sonnet', maxTurns: 60, timeoutSeconds: 900 },
  reviewer: { model: 'sonnet', maxTurns: 40, timeoutSeconds: 600 },
  'tech-writer': { model: 'sonnet', maxTurns: 40, timeoutSeconds: 600 },
  qa: { model: 'sonnet', maxTurns: 50, timeoutSeconds: 900 },
  check: { model: 'sonnet', maxTurns: 60, timeoutSeconds: 1200 },
  investigator: { model: 'sonnet', maxTurns: 50, timeoutSeconds: 900 },
};

export function caseDirs(evalsDir: string): string[] {
  return readdirSync(evalsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(evalsDir, entry.name))
    .filter((dir) => CASE_MARKERS.some((file) => existsSync(join(dir, file))))
    .sort();
}

export function readCases(evalsDir: string): EvalCase[] {
  return caseDirs(evalsDir).map((dir) => readEvalCase(join(dir, CASE_FILE)));
}

export function staleFiles(evalsDir: string): string[] {
  return caseDirs(evalsDir).flatMap((dir) =>
    Object.entries(generatedFiles(evalsDir, dir))
      .map(([file, expected]) => ({ path: join(dir, file), expected }))
      .filter(({ path, expected }) => !existsSync(path) || readFileSync(path, 'utf8') !== expected)
      .map(({ path }) => path),
  );
}

export function writeCaseFiles(evalsDir: string): void {
  for (const dir of caseDirs(evalsDir)) {
    for (const [file, text] of Object.entries(generatedFiles(evalsDir, dir))) writeFileSync(join(dir, file), text);
  }
}

function generatedFiles(evalsDir: string, dir: string): Record<string, string> {
  const { invocation } = readEvalCase(join(dir, CASE_FILE));
  return {
    'case.yaml': caseFile(basename(dir)),
    'prompt.md': promptOf(dir),
    'scaffold.sh': scaffoldScript(evalsDir, dir, invocation),
  };
}

function caseFile(name: string): string {
  return ["schema_version: '1.1'", `name: ${name}`, 'context:', '  scaffold_script: scaffold.sh', ''].join('\n');
}

export function promptOf(dir: string): string {
  const { invocation } = readEvalCase(join(dir, CASE_FILE));
  const { role } = invocation;
  const { model, maxTurns, timeoutSeconds } = ROLE_RUNS[role];
  const tools = role === 'researcher' ? [...TOOLS, ...RESEARCH_TOOLS] : TOOLS;
  const frontmatter = [
    `name: ${basename(dir)}`,
    `tags: [${role}]`,
    `runs: ${RUNS}`,
    `max_turns: ${maxTurns}`,
    `timeout_seconds: ${timeoutSeconds}`,
    `allowed_tools: [${tools.join(', ')}]`,
    `model: ${model}`,
    `append_system_prompt: ${JSON.stringify(NO_BOARD)}`,
  ];
  const message = startMessage({ shared: brief('shared'), role: brief(role) }, invocation);
  return ['---', ...frontmatter, '---', '', message.trimEnd(), ''].join('\n');
}

function brief(name: string): string {
  return readFileSync(join(BRIEFS_DIR, `${name}.md`), 'utf8');
}
