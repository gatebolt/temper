import { columnName, createBoard, githubOf, listProjects, sameColumn } from './board.mjs';
import { COLUMN, COLUMNS } from './workflow.mjs';

// Lets reads through and records column writes instead of sending them, so check can run arrangeColumns itself.
function dryClient(client) {
  const writes = [];
  let made = 0;
  return {
    writes,
    async request(method, path, body) {
      if (method === 'GET') return client.request(method, path);
      if (!path.startsWith('/column/') || !['POST', 'PUT'].includes(method)) throw new Error(`a check never sends ${method} ${path}`);
      writes.push({ method, path, body });
      return method === 'POST' ? { id: `new-${made += 1}`, ...body } : {};
    },
  };
}

// Whether the columns as read match the same ones in standard order, judged only on the columns the board has.
function isInOrder(read, renamesTodo) {
  const standIn = (name) => (name === COLUMN.backlog && renamesTodo ? 'To Do' : name);
  const ours = COLUMNS.map((name) => read.find((c) => sameColumn(c.name, standIn(name)))).filter(Boolean);
  const others = read.filter((c) => !ours.includes(c)).sort((a, b) => a.position - b.position);
  const standard = [...ours, ...others].map((c) => c.id);
  return read.toSorted((a, b) => a.position - b.position).every((c, i) => c.id === standard[i]);
}

export async function checkBoard(client, project) {
  const dry = dryClient(client);
  const ids = { projectId: project.id, workspaceId: project.workspaceId };
  const read = await createBoard({ client, ...ids }).columns();
  const arranged = await createBoard({ client: dry, ...ids }).arrangeColumns();
  const renamesTodo = arranged.renamedColumns.length > 0;
  const renameTodo = renamesTodo
    ? { cards: (await createBoard({ client, ...ids }).listCards()).filter((card) => sameColumn(card.column, 'To Do')).length }
    : null;
  const nameOf = (id) => {
    const column = read.find((c) => c.id === id);
    return renamesTodo && sameColumn(column.name, 'To Do') ? COLUMN.backlog : columnName(column.name);
  };
  const wrongFinal = dry.writes
    .filter((w) => w.method === 'PUT' && w.body && 'isFinal' in w.body)
    .map((w) => nameOf(w.path.slice('/column/'.length)));
  const missing = arranged.addedColumns;
  const wrongOrder = !isInOrder(read, renamesTodo);
  const todo = arranged.todo ? { cards: arranged.todo.tasks } : null;
  const needsFix = Boolean(renameTodo || missing.length || wrongOrder || wrongFinal.length);
  return {
    id: project.id, name: project.name, github: githubOf(project.description),
    renameTodo, missing, wrongOrder, wrongFinal, todo, ownFinal: arranged.otherFinalColumns,
    needsFix, ok: !needsFix && !(todo && todo.cards === 0),
  };
}

export async function checkBoards(client, workspaceId) {
  const entries = [];
  for (const project of await listProjects(client, workspaceId)) {
    try {
      entries.push(await checkBoard(client, project));
    } catch (err) {
      entries.push({ id: project.id, name: project.name, github: githubOf(project.description), error: err.message });
    }
  }
  return entries;
}
