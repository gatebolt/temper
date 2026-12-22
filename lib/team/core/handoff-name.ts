import { fileName } from './line-parts.ts';
import { ROLES, type HandoffName, type Refusal } from './types.ts';

const NAME = /^(card|[1-9]\d*)\.([^.]+)\.r([1-9]\d*)\.([^.]+)\.md$/;

export function handoffName({ task, role, round, sessionId }: HandoffName): string {
  return `${task}.${role}.r${round}.${sessionId}.md`;
}

export function parseHandoffName(file: string): HandoffName | Refusal {
  const name = fileName(file);
  const match = NAME.exec(name);
  if (!match) {
    return { refused: `${name}: a handoff is named <task>.<role>.r<round>.<session>.md, task a number or card` };
  }
  const [, task, roleName, round, sessionId] = match;
  const role = ROLES.find((known) => known === roleName);
  if (!role) return { refused: `${name}: unknown role "${roleName}", expected one of ${ROLES.join(', ')}` };
  return { task: task === 'card' ? task : Number(task), role, round: Number(round), sessionId };
}
