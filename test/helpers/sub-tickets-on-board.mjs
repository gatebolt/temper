import { fake } from './watch-setup.mjs';

const firstLine = (n, parent) => `Piece ${n} of ${parent}, made by temper (split 0c4f).`;

// A sub-ticket of the card KAN-1, or of another one, as temper leaves it. The bot made it, and it is linked while its parent is there.
export function addSubTicket(t, key, column, { n = 1, labels = ['sub-ticket', 'type:story'], parent = 'KAN-1' } = {}) {
  const { id: projectId } = t.kan.project;
  const description = `${firstLine(n, parent)}\n\n## Acceptance criteria\n\n- [ ] C${n}: a header row`;
  t.tasks[key] = fake.state.addTask({ projectId, title: `Piece ${key}`, column, labels, description, userId: 'u_bot' });
  if (parent === 'KAN-1' && t.tasks.s !== undefined) fake.state.addRelation(t.tasks.s.id, t.tasks[key].id, 'subtask');
}

export const columnsNow = (t, keys) => Object.fromEntries(keys.map((key) => [key, t.columnNow(key)]));
