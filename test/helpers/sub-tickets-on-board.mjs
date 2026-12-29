import { fake } from './watch-setup.mjs';

const firstLine = (n) => `Piece ${n} of KAN-1, made by temper (split 0c4f).`;

// A sub-ticket of the first card, as temper leaves it. The bot made it, and it is linked while its parent is there.
export function addSubTicket(t, key, column, { n = 1, labels = ['sub-ticket', 'type:story'] } = {}) {
  const { id: projectId } = t.kan.project;
  const description = `${firstLine(n)}\n\n## Acceptance criteria\n\n- [ ] C${n}: a header row`;
  t.tasks[key] = fake.state.addTask({ projectId, title: `Piece ${key}`, column, labels, description, userId: 'u_bot' });
  if (t.tasks.s !== undefined) fake.state.addRelation(t.tasks.s.id, t.tasks[key].id, 'subtask');
}

export const columnsNow = (t, keys) => Object.fromEntries(keys.map((key) => [key, t.columnNow(key)]));
