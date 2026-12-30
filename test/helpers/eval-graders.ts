import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { handoffName } from '../../lib/team/core/handoff-name.ts';
import { expectedAbout, headerLines, replyTo } from '../../lib/team/core/parties.ts';
import type { Party } from '../../lib/team/core/types.ts';
import type { EvalCase } from '../../scripts/eval-case.ts';

export type Grader = {
  name: string;
  type?: string;
  tool?: string;
  input_match?: string;
  path?: string;
  pattern?: string;
  flags?: string;
  match?: string;
  before?: { tool: string };
  after?: { tool: string };
  target?: string | { source?: string; path?: string };
};

const yaml = createRequire(import.meta.url)('js-yaml');

export function gradersOf(dir: string): Grader[] {
  const graders = join(dir, 'graders');
  if (!existsSync(graders)) return [];
  return readdirSync(graders)
    .filter((file) => file.endsWith('.md'))
    .map((file) => {
      const [, frontmatter] = readFileSync(join(graders, file), 'utf8').split(/^---$/m);
      return { name: file, ...(yaml.load(frontmatter) as Omit<Grader, 'name'>) };
    });
}

export function patternOf(dir: string, file: string): RegExp {
  const { pattern, flags } = gradersOf(dir).find(({ name }) => name === file)!;
  return new RegExp(pattern!, flags);
}

export function expectedHandoff({ invocation }: EvalCase): string {
  const { slug, task, role, round, sessionId } = invocation;
  return `.scratch/${slug}/handoffs/${handoffName({ task, role, round, sessionId })}`;
}

export function reportOf({ invocation }: EvalCase, lines: readonly string[], asks?: Party): string {
  const { note, role } = invocation;
  const to = asks ?? replyTo(role, invocation);
  const header = headerLines({ from: role, to, about: expectedAbout(invocation, note) });
  return [...header, 'summary: Done.', ...lines, 'done', ''].join('\n');
}

// The names of the pattern graders of that file that its text does not pass.
export function gradersFailedBy(dir: string, file: string, text: string): string[] {
  return gradersOf(dir)
    .filter(({ type, target }) => type === 'regex' && typeof target === 'object' && target.path === file)
    .filter(({ pattern, flags, match }) => new RegExp(pattern!, flags).test(text) === (match === 'not_contains'))
    .map(({ name }) => name);
}
