import { columnName, createBoard, githubOf, listProjects, sameColumn, type Column, type Project } from './board.ts';
import type { Client } from './kaneo.ts';
import { COLUMN, COLUMNS } from './workflow.ts';

type Write = { method: string; path: string; body?: unknown };

// Lets reads through and records column writes instead of sending them, so check can run arrangeColumns itself.
function dryClient(client: Client): Client & { writes: Write[] } {
  const writes: Write[] = [];
  let made = 0;
  return {
    writes,
    recentRequests: () => client.recentRequests(),
    async request(method, path, body) {
      if (method === 'GET') return client.request(method, path);
      if (!path.startsWith('/column/') || !['POST', 'PUT'].includes(method)) throw new Error(`a check never sends ${method} ${path}`);
      writes.push({ method, path, body });
      return method === 'POST' ? { id: `new-${made += 1}`, ...(body as object) } : {};
    },
  };
}

// Whether the columns as read match the same ones in standard order, judged only on the columns the board has.
function isInOrder(read: Column[], renamesTodo: boolean) {
  const standIn = (name: string) => (name === COLUMN.backlog && renamesTodo ? 'To Do' : name);
  const ours = COLUMNS.map((name) => read.find((c) => sameColumn(c.name, standIn(name)))).filter((c) => c !== undefined);
  const others = read.filter((c) => !ours.includes(c)).sort((a, b) => a.position - b.position);
  const standard = [...ours, ...others].map((c) => c.id);
  return read.toSorted((a, b) => a.position - b.position).every((c, i) => c.id === standard[i]);
}

export async function checkBoard(client: Client, project: Project) {
  const dry = dryClient(client);
  const ids = { projectId: project.id, workspaceId: project.workspaceId };
  const read = await createBoard({ client, ...ids }).columns();
  const arranged = await createBoard({ client: dry, ...ids }).arrangeColumns();
  const renamesTodo = arranged.renamedColumns.length > 0;
  const renameTodo = renamesTodo
    ? { cards: (await createBoard({ client, ...ids }).listCards()).filter((card) => sameColumn(card.column, 'To Do')).length }
    : null;
  const nameOf = (id: string) => {
    const column = read.find((c) => c.id === id) as Column;
    return renamesTodo && sameColumn(column.name, 'To Do') ? COLUMN.backlog : columnName(column.name);
  };
  const wrongFinal = dry.writes
    .filter((w) => w.method === 'PUT' && w.body && 'isFinal' in (w.body as object))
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

// An error on one board becomes that board's entry, so the others still run.
async function perBoard<T>(project: Project, work: () => Promise<T>) {
  try {
    return await work();
  } catch (err) {
    return { id: project.id, name: project.name, github: githubOf(project.description), error: (err as Error).message };
  }
}

export async function checkBoards(client: Client, workspaceId: string) {
  const entries = [];
  for (const project of await listProjects(client, workspaceId)) {
    entries.push(await perBoard(project, () => checkBoard(client, project)));
  }
  return entries;
}

export async function fixBoards(client: Client, workspaceId: string, projectIds: string[]) {
  const projects: Project[] = await listProjects(client, workspaceId);
  const ids = [...new Set(projectIds)];
  const outside = ids.filter((id) => !projects.some((p) => p.id === id));
  if (outside.length) throw new Error(`not boards of workspace ${workspaceId}: ${outside.join(', ')}`);
  const results = [];
  for (const id of ids) {
    const project = projects.find((p) => p.id === id) as Project;
    results.push(await perBoard(project, async () => {
      const entry = await checkBoard(client, project);
      if (entry.needsFix) await createBoard({ client, projectId: project.id, workspaceId: project.workspaceId }).arrangeColumns();
      return { ...entry, changed: entry.needsFix };
    }));
  }
  return results;
}
