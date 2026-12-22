import { rulesBlock } from './rules.ts';
import type { Invocation } from './types.ts';

export const RULES_MARKER = '<!-- temper:rules -->';

export function startMessage(templates: { shared: string; role: string }, invocation: Invocation): string {
  const lines = templates.role.split('\n');
  const marker = lines.findIndex((line) => line.trim() === RULES_MARKER);
  if (marker === -1) throw new Error(`the ${invocation.role} template has no rules marker`);
  lines[marker] = rulesBlock(invocation);
  return `${templates.shared.trimEnd()}\n\n${lines.join('\n')}`;
}
