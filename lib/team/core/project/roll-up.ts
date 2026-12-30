import type { Card } from '../../../board.ts';
import { COLUMN, STARTED } from '../../../workflow.ts';
import { lacksQaCard } from './tree.ts';

const OPEN = new Set<string>([COLUMN.backlog, COLUMN.ready, COLUMN.inProgress, COLUMN.testing]);

export function epicRollUp(epic: Card, cards: Card[]): string | null {
  if (!OPEN.has(epic.column)) return null;
  const children = cards.filter(({ parentId }) => parentId === epic.id);
  const areAllDone = children.length > 0 && children.every(({ column }) => column === COLUMN.done);
  if (areAllDone && !lacksQaCard(epic, cards)) return COLUMN.done;
  return epic.column !== COLUMN.inProgress && firstStarted(children) !== undefined ? COLUMN.inProgress : null;
}

// A QA card in Blocked can be there for a question about its tests, before anything has started.
export function firstStarted(children: Card[]): Card | undefined {
  return children.find(({ type, column }) => STARTED.has(column) && !(type === 'qa' && column === COLUMN.blocked));
}
