import { KaneoError, type Client } from './kaneo.ts';
import { BOT_RIGHTS, BOT_ROLE } from './rights.ts';
import { nextCard as pickNext } from './build-queue.ts';
import { COLUMN, COLUMNS, LABELS, goMoves, separateSubTickets } from './workflow.ts';

export type Card = {
  id: string;
  number: number;
  ticket: string;
  title: string;
  description: string;
  column: string;
  position: number;
  labels: string[];
  type: string | null;
  blockedBy: string[];
  parentId: string | null;
  assigneeId: string | null;
};
export type Column = { id: string; name: string; slug: string; position: number; isFinal?: boolean };
type PlacedTask = { id: string; number: number; status: string; projectId: string };
type LabelRow = { id: string; name: string };
type Task = {
  id: string; number: number; title: string; description?: string | null; position?: unknown;
  labels?: LabelRow[]; descriptionDeferred?: boolean; assigneeId?: string | null;
};
type TaskPage = {
  pagination?: { totalPages?: number; relatedTotalPages?: number };
  data: { columns: { name: string; tasks: Task[] }[] };
};
type Relation = { relationType: string; sourceTaskId: string; targetTaskId: string };
export type Comment = {
  id: string; taskId?: string; userId?: string | null; content: string; createdAt?: string; updatedAt?: string;
};
// One entry of a card's history; a move's eventData names the column slug it went to.
export type Activity = {
  type: string; userId?: string | null; eventData?: { oldStatus?: string; newStatus?: string } | null; createdAt: string;
};
type Member = { id: string; userId: string; role: string; user?: { email?: string } };
export type Project = {
  id: string;
  name: string;
  slug: string;
  workspaceId: string;
  icon: string | null;
  description: string | null;
  isPublic: boolean;
  includeSubtasks?: boolean;
};

export const MARKER = '🔧 temper:';
// A move's comment has its own marker, which a card-comment can't start with: only temper's moves count as moves.
export const MOVE_MARKER = '🔀 temper:';
const MOVED = `${MOVE_MARKER} Moved to `;

const TYPES = LABELS.filter((l: string) => l.startsWith('type:')).map((l: string) => l.slice(5));
export const COMMENT_MAX = 10_000;
const LABEL_COLOR = '#6366f1';
const PROJECT_ICON = 'Layout';
const UPLOAD_TYPE = 'application/gzip';
const UPLOAD_TIMEOUT_MS = 120_000;

// Storage's answer to an upload, which is not Kaneo's own.
export class UploadRefused extends Error {
  status: number;

  constructor(name: string, status: number) {
    super(`the upload of ${name} was refused (${status})`);
    this.name = 'UploadRefused';
    this.status = status;
  }
}

// Kaneo takes any slug, but the key starts every ticket, card branch and merge trailer: ASCII letters and
// digits, in runs joined by single dashes.
const KEY = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
function checkKey(slug: unknown) {
  if (typeof slug !== 'string' || !KEY.test(slug)) {
    throw new Error(`project key ${JSON.stringify(slug ?? '')} can't be used: a key is letters and digits, `
      + 'in runs joined by single dashes, such as LINK, APP2 or LINK-SHORTENER');
  }
}

// Columns are matched by name, ignoring case and surrounding spaces: a user's "In progress" is temper's
// In Progress. A name temper doesn't know is kept as it is.
const fold = (name: unknown) => String(name ?? '').trim().toLowerCase();
export const sameColumn = (a: unknown, b: unknown) => fold(a) === fold(b);
export const columnName = (name: string) => COLUMNS.find((c) => sameColumn(c, name)) ?? name;

// The column a move's comment names, or null for any other comment.
export function movedTo(content: unknown) {
  const text = String(content ?? '');
  return text.startsWith(MOVED) ? columnName(text.slice(MOVED.length).split('\n')[0].trim()) : null;
}
export const isTemperComment = (content: unknown) =>
  [MARKER, MOVE_MARKER].some((m) => String(content ?? '').trim().startsWith(m));

export const createdAtMs = ({ createdAt }: Comment) => Date.parse(createdAt as string) || 0;
export const sortByCreated = (comments: readonly Comment[]) =>
  [...comments].sort((a, b) => createdAtMs(a) - createdAtMs(b));

export const GITHUB_LINE = 'GitHub:';

const GITHUB_URL = /^(?:[\w.-]+@github\.com:|(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;

export function githubRepoOf(remoteUrl: unknown) {
  const m = String(remoteUrl ?? '').trim().match(GITHUB_URL);
  return m ? `${m[1]}/${m[2]}` : null;
}

export function githubOf(description: unknown) {
  const line = String(description ?? '').split('\n').find((l) => l.startsWith(GITHUB_LINE));
  return line?.slice(GITHUB_LINE.length).trim() || null;
}

const sameRepo = (a: unknown, b: unknown) => String(a).toLowerCase() === String(b).toLowerCase();

// `session`: the client's Kaneo sign-in, which downloads send.
export function createBoard({ client, projectId, workspaceId, events = () => {}, fetch = globalThis.fetch, session }: {
  client: Client;
  projectId: string;
  workspaceId?: string;
  events?: (line: string) => void;
  fetch?: typeof globalThis.fetch;
  session?: { url: string; token: string };
}) {
  let project: Project | undefined;
  const getProject = async () => (project ??= await client.request('GET', `/project/${projectId}`));
  const getWorkspaceId = async () => workspaceId ?? (await getProject()).workspaceId;

  async function columns(): Promise<Column[]> {
    return client.request('GET', `/column/${projectId}`);
  }

  // Renames To Do to Backlog when there is no Backlog, even if To Do holds cards. Only temper's own columns are
  // re-flagged; the project's own are reordered after them but never renamed, re-flagged or deleted. Never touches a card.
  async function arrangeColumns() {
    const existing = await columns();
    const renamedColumns: string[] = [];
    const addedColumns: string[] = [];
    const todo = existing.find((c) => sameColumn(c.name, 'To Do'));
    if (todo && !existing.some((c) => sameColumn(c.name, COLUMN.backlog))) {
      await client.request('PUT', `/column/${todo.id}`, { name: COLUMN.backlog });
      todo.name = COLUMN.backlog;
      renamedColumns.push(`To Do → ${COLUMN.backlog}`);
    }
    for (const name of COLUMNS) {
      if (existing.some((c) => sameColumn(c.name, name))) continue;
      const made = await client.request('POST', `/column/${projectId}`, { name, isFinal: name === COLUMN.done });
      existing.push(made);
      addedColumns.push(name);
    }
    const ours = COLUMNS.map((name) => existing.find((c) => sameColumn(c.name, name))) as Column[];
    for (const col of ours) {
      const isDone = columnName(col.name) === COLUMN.done;
      if (Boolean(col.isFinal) !== isDone) {
        await client.request('PUT', `/column/${col.id}`, { isFinal: isDone });
        col.isFinal = isDone;
      }
    }
    const others = existing.filter((c) => !ours.includes(c)).sort((a, b) => a.position - b.position);
    const ordered = [...ours, ...others];
    const reordered = ordered.some((c, position) => c.position !== position);
    if (reordered) {
      await client.request('PUT', `/column/reorder/${projectId}`, {
        columns: ordered.map((c, position) => ({ id: c.id, position })),
      });
    }
    const left = others.find((c) => sameColumn(c.name, 'To Do'));
    const tasks = left ? (await listCards()).filter((card) => sameColumn(card.column, 'To Do')).length : 0;
    return {
      renamedColumns, addedColumns, reordered,
      todo: left ? { id: left.id, tasks } : null,
      otherFinalColumns: others.filter((c) => c.isFinal).map((c) => c.name),
      slugs: Object.fromEntries(ours.map((c) => [columnName(c.name), c.slug])),
    };
  }

  // Kaneo refuses (409) to delete a column holding tasks; checking first gives a clearer refusal.
  async function deleteTodo() {
    const existing = await columns();
    const todo = existing.find((c) => sameColumn(c.name, 'To Do'));
    if (!todo) throw new Error('This board has no To Do column to delete.');
    if (!existing.some((c) => sameColumn(c.name, COLUMN.backlog))) {
      throw new Error('This board has no Backlog next to To Do, so To Do is not deleted.');
    }
    const held = (await listCards()).filter((card) => sameColumn(card.column, 'To Do')).length;
    if (held > 0) throw new Error(`To Do holds ${held} card${held === 1 ? '' : 's'}, so it is not deleted.`);
    await client.request('DELETE', `/column/${todo.id}`);
    return { deleted: 'To Do' };
  }

  const ensureColumns = async () => (await arrangeColumns()).slugs;

  // Kaneo serves a description in pages, each tagged with the version it was read at: a change between
  // pages answers 409, and the read starts over.
  async function fullDescription(taskId: string): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      try {
        let text = '';
        let version;
        for (let offset = 0; offset !== null && offset !== undefined;) {
          const query = `offset=${offset}${version === undefined ? '' : `&version=${encodeURIComponent(version)}`}`;
          const page = await client.request('GET', `/task/${taskId}/description?${query}`);
          text += page.content ?? '';
          version = page.version;
          const next = page.nextOffset;
          if (next !== null && next !== undefined && !(next > offset)) {
            throw new Error(`Kaneo's description pages for task ${taskId} stopped advancing at offset ${offset}`);
          }
          offset = next;
        }
        return text;
      } catch (err) {
        if ((err as KaneoError).status !== 409 || attempt >= 2) throw err;
      }
    }
  }

  // Tasks come 50 a page; labels come through relatedPage (union them); descriptions over 64 KiB are deferred
  // and read separately.
  async function listCards(): Promise<Card[]> {
    const key = (await getProject()).slug.toUpperCase();
    const byId = new Map<string, { task: Task; column: string; labels: Map<string, string>; place: number }>();
    const placed = new Map<string, number>();
    for (let page = 1, totalPages = 1; page <= totalPages; page++) {
      for (let relatedPage = 1, relatedTotal = 1; relatedPage <= relatedTotal; relatedPage++) {
        const res: TaskPage = await client.request('GET', `/task/tasks/${projectId}?page=${page}&relatedPage=${relatedPage}`);
        totalPages = res.pagination?.totalPages ?? 1;
        relatedTotal = res.pagination?.relatedTotalPages ?? 1;
        for (const col of res.data.columns) {
          for (const task of col.tasks) {
            const seen = byId.get(task.id);
            const labels = new Map<string, string>((task.labels ?? []).map((l) => [l.id, l.name]));
            if (!seen) {
              const place = placed.get(col.name) ?? 0;
              placed.set(col.name, place + 1);
              byId.set(task.id, { task, column: columnName(col.name), labels, place });
            }
            else for (const l of task.labels ?? []) seen.labels.set(l.id, l.name);
          }
        }
      }
    }
    const tasks = [...byId.values()];
    for (const t of tasks) {
      if (t.task.descriptionDeferred) t.task = { ...t.task, description: await fullDescription(t.task.id) };
    }
    const relations: Relation[] = await client.request('GET', `/task-relation/project/${projectId}`);
    return tasks
      .map(({ task, column, labels: labelMap, place }) => {
        const labels = [...new Set(labelMap.values())];
        return {
          id: task.id,
          number: task.number,
          ticket: `${key}-${task.number}`,
          title: task.title,
          description: task.description ?? '',
          column,
          position: typeof task.position === 'number' ? task.position : place,
          labels,
          type: labels.find((l) => l.startsWith('type:'))?.slice(5) ?? null,
          blockedBy: relations.filter((r) => r.relationType === 'blocks' && r.targetTaskId === task.id)
            .map((r) => r.sourceTaskId),
          parentId: relations.find((r) => r.relationType === 'subtask' && r.targetTaskId === task.id)?.sourceTaskId
            ?? null,
          assigneeId: task.assigneeId ?? null,
        };
      })
      .sort((a, b) => a.number - b.number);
  }

  // A ticket is this project's key, then a dash and the number: KAN-12, APP2-5, LINK-SHORTENER-12.
  // A log line names the card by its ticket, as a session's lines do: `temper logs <ticket>` finds it, and one board's #13
  // can't be taken for another's.
  const ticketOf = async (number: number) => `${(await getProject()).slug.toUpperCase()}-${number}`;
  const log = async (number: number, what: string) => events(`${await ticketOf(number)} board: ${what}`);

  async function numberOf(text: string) {
    const prefix = `${(await getProject()).slug.toUpperCase()}-`;
    const ticket = text.toUpperCase().startsWith(prefix) ? text.slice(prefix.length).match(/^\d+$/)?.[0] : undefined;
    return text.match(/^#(\d+)$/)?.[1] ?? ticket;
  }

  async function getCard(ref: string) {
    const text = String(ref);
    const number = await numberOf(text);
    const cards = await listCards();
    const card = number ? cards.find((c) => c.number === Number(number)) : cards.find((c) => c.id === text);
    if (!card) throw new Error(`no card matches ${text}`);
    return card;
  }

  // A write needs only the card's id and number, so a task id is one read, not a board listing.
  async function target(ref: string) {
    const text = String(ref);
    if (await numberOf(text)) {
      const { id, number } = await getCard(text);
      return { id, number };
    }
    const task = await taskOnBoard(text);
    if (task === null) throw new Error(`no card matches ${text}`);
    return { id: task.id, number: task.number };
  }

  // Null is a card that was deleted.
  async function taskOnAnyBoard(id: string): Promise<PlacedTask | null> {
    return client.request('GET', `/task/${encodeURIComponent(id)}`).catch((err) => {
      if (err.status === 404) return null;
      throw err;
    });
  }

  async function taskOnBoard(id: string): Promise<PlacedTask | null> {
    const task = await taskOnAnyBoard(id);
    return task?.projectId === projectId ? task : null;
  }

  // Kaneo keeps an archived card beside the columns.
  const isArchived = async ({ status }: PlacedTask) => !(await columns()).some(({ slug }) => slug === status);

  // 'gone' is deleted or archived.
  async function whereIs(id: string): Promise<'here' | 'other-board' | 'gone'> {
    const task = await taskOnAnyBoard(id);
    if (task === null) return 'gone';
    if (task.projectId !== projectId) return 'other-board';
    return (await isArchived(task)) ? 'gone' : 'here';
  }

  // Null is a card that was deleted, or that is on another board now.
  async function columnOf(id: string): Promise<string | null> {
    const task = await taskOnBoard(id);
    if (task === null) return null;
    const column = (await columns()).find((c) => c.slug === task.status);
    return columnName(column?.name ?? task.status);
  }

  // Null as columnOf says it, and for an archived card. The list alone can't tell: it comes in pages, and a card can
  // fall between two of them.
  async function findCard(id: string): Promise<Card | null> {
    const card = (await listCards()).find((c) => c.id === id);
    if (card) return card;
    const task = await taskOnBoard(id);
    if (task === null || await isArchived(task)) return null;
    throw new Error(`Kaneo's list of cards leaves out ${id}`);
  }

  // Kaneo wants ISO 8601 with a zone; start and end are Dates or epoch ms.
  async function timeEntry(ref: string, { start, end, description }: { start: Date | number; end: Date | number; description: string }) {
    const card = await target(ref);
    const entry = await client.request('POST', '/time-entry', {
      taskId: card.id, startTime: new Date(start).toISOString(), endTime: new Date(end).toISOString(), description,
    });
    await log(card.number, 'time entry');
    return entry;
  }

  async function timeEntries(cardId: string) {
    return client.request('GET', `/time-entry/task/${cardId}`);
  }

  // Read again just before the write, so an edit made since the board was listed is kept.
  async function rewriteDescription(card: { id: string }, rewrite: (text: string) => string) {
    const before = await fullDescription(card.id);
    const description = rewrite(before);
    if (description !== before) await updateCard(card.id, { description });
  }

  async function attachLabel(card: { id: string }, name: string) {
    const workspaceId = await getWorkspaceId();
    await client.request('POST', '/label', { name, color: LABEL_COLOR, workspaceId, taskId: card.id });
  }

  type NewTask = { title: string; description: string; column: string };

  async function postTask({ title, description, column }: NewTask): Promise<Task> {
    const slug = (await columns()).find((c) => sameColumn(c.name, column))?.slug;
    if (!slug) throw new Error(`no column named ${column}`);
    return client.request('POST', `/task/${projectId}`, { title, description, priority: 'no-priority', status: slug });
  }

  // The card alone, without a label. Kaneo makes another one each time.
  async function createTask(wanted: NewTask): Promise<Pick<Card, 'id' | 'ticket'>> {
    const { id, number } = await target((await postTask(wanted)).id);
    await log(number, `created — ${wanted.title}`);
    return { id, ticket: await ticketOf(number) };
  }

  async function createCard({ type, title, description = '', column = COLUMN.backlog, parent }: {
    type: string; title: string; description?: string; column?: string; parent?: string;
  }) {
    if (!TYPES.includes(type)) {
      throw new Error(`unknown card type ${JSON.stringify(type ?? '')}: use one of ${TYPES.join(', ')}`);
    }
    const task = await postTask({ title, description, column });
    await attachLabel(task, `type:${type}`);
    if (parent) {
      const parentCard = await target(parent);
      await client.request('POST', '/task-relation',
        { sourceTaskId: parentCard.id, targetTaskId: task.id, relationType: 'subtask' });
    }
    const card = await getCard(task.id);
    await log(card.number, `created — ${type}: ${title}`);
    return card;
  }

  // Kaneo's PATCH /task/{id} takes only a start date: the title and the description each have a PUT.
  async function updateCard(ref: string, { title, description }: { title?: string; description?: string }) {
    const card = await target(ref);
    if (title !== undefined) await client.request('PUT', `/task/title/${card.id}`, { title });
    if (description !== undefined) await client.request('PUT', `/task/description/${card.id}`, { description });
    const changed = [title !== undefined && 'title', description !== undefined && 'description'].filter(Boolean);
    if (changed.length) await log(card.number, `updated — ${changed.join(', ')}`);
  }

  // The event line names the card, never the comment's text: it can be long, and the log is tailed.
  async function comment(ref: string, markdown: string): Promise<{ id: string }> {
    const card = await target(ref);
    const { id } = await postComment(card, markdown);
    await log(card.number, 'commented');
    return { id };
  }

  // Only its author may edit a comment. No event line: temper rewrites a card's status at every step.
  async function editComment(id: string, markdown: string): Promise<void> {
    await client.request('PUT', `/comment/${id}`, { content: commentContent(markdown) });
  }

  // Kaneo refuses a comment over 10,000 characters: a longer one keeps its start and says it was cut.
  function commentContent(markdown: string, marker = MARKER) {
    const content = `${marker} ${markdown}`;
    return content.length > COMMENT_MAX ? `${content.slice(0, COMMENT_MAX - 20)}\n\n[… cut to fit]` : content;
  }

  async function postComment(card: { id: string }, markdown: string, marker = MARKER): Promise<Comment> {
    return client.request('POST', `/comment/${card.id}`, { content: commentContent(markdown, marker) });
  }

  async function moveCard(ref: string, column: string, note?: string) {
    const card = await target(ref);
    const cols = await columns();
    const to = cols.find((c) => sameColumn(c.name, column));
    if (!to) throw new Error(`no column named ${column}`);
    // A task carries its column as a slug in status.
    const { status } = await client.request('GET', `/task/${card.id}`);
    // Already there: nothing moves, so nothing is logged and no move comment is made. A note is still said.
    if (status === to.slug) {
      if (note) await postComment(card, note);
      return;
    }
    const from = columnName(cols.find((c) => c.slug === status)?.name ?? status);
    await client.request('PUT', `/task/status/${card.id}`, { status: to.slug });
    await log(card.number, `column — ${from} → ${column}`);
    await postComment(card, `Moved to ${column}${note ? `\n\n${note}` : ''}`, MOVE_MARKER);
  }

  async function label(ref: string, name: string) {
    const card = await target(ref);
    const labels = (await client.request('GET', `/label/task/${card.id}`)).map((l: LabelRow) => l.name);
    if (labels.includes(name)) return;
    await attachLabel(card, name);
    await log(card.number, `labelled — ${name}`);
  }

  async function unlabel(ref: string, name: string) {
    const card = await target(ref);
    const copies = await client.request('GET', `/label/task/${card.id}`);
    for (const copy of copies.filter((l: LabelRow) => l.name === name)) {
      await client.request('DELETE', `/label/${copy.id}/task`);
    }
    if (copies.some((l: LabelRow) => l.name === name)) await log(card.number, `unlabelled — ${name}`);
  }

  async function isLinked({ sourceTaskId, targetTaskId, relationType }: Relation): Promise<boolean> {
    const relations: Relation[] = await client.request('GET', `/task-relation/project/${projectId}`);
    return relations.some((there) => there.sourceTaskId === sourceTaskId && there.targetTaskId === targetTaskId
      && there.relationType === relationType);
  }

  async function link(sourceRef: string, targetRef: string, relationType: string) {
    const [source, dest] = [await target(sourceRef), await target(targetRef)];
    const wanted = { sourceTaskId: source.id, targetTaskId: dest.id, relationType };
    await client.request('POST', '/task-relation', wanted).catch(async (err) => {
      // The link can be there already, as when the answer to an earlier try was lost.
      if (err.status !== 409 || !(await isLinked(wanted))) throw err;
    });
    await log(source.number, `link — ${relationType} ${await ticketOf(dest.number)}`);
  }

  // `userId` null leaves the card unassigned.
  async function assign(ref: string, userId: string | null) {
    const card = await target(ref);
    await client.request('PUT', `/task/assignee/${card.id}`, { userId });
  }

  // The card's activity: each { type, userId, eventData, createdAt }, a move being a status_changed to a slug.
  async function history(ref: string): Promise<Activity[]> {
    const card = await target(ref);
    return client.request('GET', `/activity/${card.id}`);
  }

  async function comments(ref: string | { id: string }): Promise<Comment[]> {
    const card = (ref as { id?: string })?.id ? (ref as { id: string }) : await target(ref as string);
    return client.request('GET', `/comment/${card.id}`);
  }

  // Kaneo's three-step upload: a presigned S3 PUT, made without the Kaneo key, between Kaneo's two calls.
  async function upload(ref: string, { name, bytes, contentType = UPLOAD_TYPE }: { name: string; bytes: Buffer; contentType?: string }):
    Promise<{ url: string }> {
    const card = await target(ref);
    const file = { filename: name, contentType, size: bytes.length, surface: 'comment' };
    const { key, uploadUrl, headers } = await client.request('PUT', `/task/image-upload/${card.id}`, file);
    const res = await fetch(uploadUrl, { method: 'PUT', headers: headers ?? {}, body: bytes as Uint8Array<ArrayBuffer>,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) }).catch((err: Error) => {
      throw new KaneoError({ status: 0, code: 'NETWORK', message: `Kaneo's storage did not answer the upload of ${name}: ${err.message}` });
    });
    if (!res.ok) throw new UploadRefused(name, res.status);
    const { url } = await client.request('POST', `/task/image-upload/${card.id}/finalize`, { key, ...file });
    await log(card.number, `uploaded ${name}`);
    return { url };
  }

  // An attachment's bytes. Kaneo serves them only with the token, which goes to Kaneo alone: a link on a card can
  // point anywhere.
  async function download(url: string): Promise<Buffer> {
    if (!session) throw new Error('a download needs the Kaneo sign-in');
    if (!URL.canParse(url) || new URL(url).origin !== new URL(session.url).origin) throw new Error(`${url} is not on Kaneo`);
    const res = await fetch(url, { headers: { authorization: `Bearer ${session.token}` }, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`the download of ${url} was refused (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  async function nextCard() {
    return pickNext(separateSubTickets(await listCards()).cards);
  }

  // The Initiative moves last: a go cut short leaves it where it was, and running it again moves only what is left.
  async function go(ref: string) {
    const initiative = await getCard(ref);
    if (initiative.type !== 'initiative') throw new Error(`${initiative.ticket} is not an Initiative`);
    const { ready, start } = goMoves(await listCards(), initiative);
    for (const card of ready) await moveCard(card.id, COLUMN.ready);
    if (start) await moveCard(initiative.id, COLUMN.inProgress);
    return { initiative: initiative.ticket, ready: ready.map((c) => c.ticket), started: start };
  }

  async function linkColumnsAndLabels() {
    const { renamedColumns, addedColumns, reordered, todo, otherFinalColumns } = await arrangeColumns();
    const ws = await getWorkspaceId();
    const have = new Set((await client.request('GET', `/label/workspace/${ws}`)).map((l: LabelRow) => l.name));
    const addedLabels = [];
    for (const name of LABELS) {
      if (have.has(name)) continue;
      await client.request('POST', '/label', { name, color: LABEL_COLOR, workspaceId: ws });
      addedLabels.push(name);
    }
    return { renamedColumns, addedColumns, reordered, todo, otherFinalColumns, addedLabels };
  }

  return {
    ensureColumns, arrangeColumns, deleteTodo, linkColumnsAndLabels, createTask, createCard, getCard, findCard, columnOf, whereIs, updateCard, moveCard, comment, editComment, timeEntry, timeEntries,
    rewriteDescription, label, unlabel, link, listCards, nextCard, comments, go, assign, history, columns, upload, download,
  };
}
export type Board = ReturnType<typeof createBoard>;

// PUT /project/{id} replaces the whole project, and wants icon and description as strings, though a
// project the user made may hold null in either.
async function updateProject(client: Client, projectId: string, changes: Partial<Project>) {
  const { name, icon, slug, description, isPublic, includeSubtasks } =
    await client.request('GET', `/project/${projectId}`);
  return client.request('PUT', `/project/${projectId}`, {
    name, icon: icon ?? PROJECT_ICON, slug, description: description ?? '', isPublic: Boolean(isPublic),
    ...(typeof includeSubtasks === 'boolean' ? { includeSubtasks } : {}), ...changes,
  });
}

// Who said go on a card: the latest move to Ready made by someone other than the bot, else its creator unless that
// is the bot, else null. An imported card's creation is `create`.
export function whoSaidGo(history: Activity[], { readySlug, botId }: { readySlug?: string; botId?: string }) {
  const byTime = [...history].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const person = (e: Activity) => e.userId && e.userId !== botId;
  const go = byTime.findLast((e) => e.type === 'status_changed' && e.eventData?.newStatus === readySlug && person(e));
  if (go) return go.userId;
  const made = byTime.find((e) => e.type === 'created' || e.type === 'create');
  return made && person(made) ? made.userId : null;
}

// better-auth answers { members, total }, 100 at a time unless asked for more; every page is read.
async function allMembers(client: Client, workspaceId: string): Promise<Member[]> {
  const members: Member[] = [];
  for (;;) {
    const page = await client.request('GET', `${ORG}/list-members?organizationId=${encodeURIComponent(workspaceId)}`
      + `&limit=100&offset=${members.length}&sortBy=createdAt&sortDirection=asc`);
    if (!Array.isArray(page?.members) || !Number.isInteger(page.total)) {
      throw new Error('Kaneo answered GET organization/list-members with an unexpected shape');
    }
    members.push(...page.members);
    if (!page.members.length || members.length >= page.total) return members;
  }
}

export async function workspaceOwner(client: Client, workspaceId: string) {
  return (await allMembers(client, workspaceId)).find((m) => m.role === 'owner')?.userId ?? null;
}

const LINK_LINE = /^(Origin|Repo|Loop|GitHub):/;
const GITHUB_REPO = /^[\w.-]+\/[\w.-]+$/;

const ORG = '/auth/organization';
const ALREADY = new Set(['ROLE_NAME_IS_ALREADY_TAKEN', 'USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION',
  'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION']);

// Runs a call whose "already there" answer is fine; false then, true when it went through.
async function once(call: () => Promise<unknown>) {
  try { await call(); return true; } catch (err) {
    if (ALREADY.has((err as KaneoError).code as string)) return false;
    throw err;
  }
}

const findMember = async (client: Client, workspaceId: string, email: string) => (await allMembers(client, workspaceId))
  .find((m) => String(m.user?.email).toLowerCase() === email.toLowerCase()) ?? null;
// better-auth keeps several roles as one comma-separated string.
const roles = (member: Member) => String(member.role ?? '').split(',').map((r) => r.trim());

// The owner makes the bot's role and invites its account; the bot accepts when it signs in. A bot already a member
// is left as it is, and its `role` returned.
export async function addBot(client: Client, workspaceId: string, email: string) {
  const roleCreated = await once(() => client.request('POST', `${ORG}/create-role`,
    { organizationId: workspaceId, role: BOT_ROLE, permission: BOT_RIGHTS }));
  const member = await findMember(client, workspaceId, email);
  if (member) return { roleCreated, invited: false, role: member.role };
  const invited = await once(() => client.request('POST', `${ORG}/invite-member`,
    { organizationId: workspaceId, email, role: BOT_ROLE }));
  return { roleCreated, invited };
}

// Gives the bot, already a member, exactly the ai-snr-dev role. An owner's role is never changed.
export async function setBotRole(client: Client, workspaceId: string, email: string) {
  const member = await findMember(client, workspaceId, email);
  if (!member) throw new Error(`${email} is not a member of this workspace; link the project to invite it`);
  if (roles(member).includes('owner')) {
    throw new Error(`${email} is this workspace's owner; temper never changes an owner's role`);
  }
  if (member.role === BOT_ROLE) return { role: BOT_ROLE, changed: false };
  await client.request('POST', `${ORG}/update-member-role`,
    { organizationId: workspaceId, memberId: member.id, role: BOT_ROLE });
  return { role: BOT_ROLE, previousRole: member.role, changed: true };
}

const withBot = async <T>(client: Client, workspaceId: string, bot: string | null | undefined, result: T) =>
  bot ? { ...result, bot: await addBot(client, workspaceId, bot) } : result;

// A new project gets temper's columns and the workspace's labels at once, as a linked one does.
export async function createProject(client: Client, { workspaceId, name, slug, github, bot }: {
  workspaceId: string; name: string; slug: string; github?: string; bot?: string | null;
}) {
  checkKey(slug);
  const created = await client.request('POST', '/project', { name, workspaceId, icon: PROJECT_ICON, slug });
  const project = github ? await updateProject(client, created.id, { description: `${GITHUB_LINE} ${github}` }) : created;
  const added = await createBoard({ client, projectId: created.id, workspaceId }).linkColumnsAndLabels();
  return withBot(client, workspaceId, bot, { ...project, ...added });
}

export const renameProject = (client: Client, projectId: string, name: string) => updateProject(client, projectId, { name });

export async function linkProject(client: Client, projectId: string, { workspaceId, github, bot }: {
  workspaceId?: string; github?: string; bot?: string | null;
} = {}) {
  if (!GITHUB_REPO.test(github ?? '')) throw new Error(`github ${JSON.stringify(github ?? '')} is not owner/repo`);
  const { name, slug, description, workspaceId: workspaceOfProject } = await client.request('GET', `/project/${projectId}`);
  checkKey(slug);
  const linked = githubOf(description);
  if (linked && !sameRepo(linked, github)) {
    throw new Error(`project ${name} is already linked to ${linked}; pick another or create a new one`);
  }
  const added = await createBoard({ client, projectId, workspaceId }).linkColumnsAndLabels();
  const kept = (description ?? '').split('\n').filter((l: string) => !LINK_LINE.test(l));
  const project = await updateProject(client, projectId,
    { description: [`${GITHUB_LINE} ${github}`, ...kept].join('\n') });
  return withBot(client, workspaceId ?? workspaceOfProject, bot, { project, ...added });
}

export const listWorkspaces = (client: Client) => client.request('GET', '/workspace');

export async function listProjects(client: Client, workspaceId: string, { github }: { github?: string } = {}) {
  const projects = await client.request('GET', `/project?workspaceId=${encodeURIComponent(workspaceId)}`);
  return projects.map((p: Project) => {
    const linked = githubOf(p.description);
    return { ...p, attached: linked && !(github && sameRepo(linked, github)) ? `${GITHUB_LINE} ${linked}` : null };
  });
}

export type SeenProject = { id: string; name: string; slug: string; workspaceId: string; github: string | null };
export type SeenWorkspace = { id: string; name: string; projects: SeenProject[] };
export type LinkedBoard = SeenProject & { github: string };

// Every workspace the caller has joined, with all its projects, linked or not.
export async function listSeen(client: Client): Promise<SeenWorkspace[]> {
  const seen = [];
  for (const ws of await listWorkspaces(client)) {
    const projects = await client.request('GET', `/project?workspaceId=${encodeURIComponent(ws.id)}`);
    seen.push({ id: ws.id, name: ws.name, projects: projects.map((p: Project): SeenProject => ({
      id: p.id, name: p.name, slug: p.slug, workspaceId: p.workspaceId ?? ws.id, github: githubOf(p.description) })) });
  }
  return seen;
}

export const linkedIn = (seen: SeenWorkspace[]): LinkedBoard[] =>
  seen.flatMap((ws) => ws.projects.flatMap((p) => (p.github ? [{ ...p, github: p.github }] : [])));

export async function listLinkedProjects(client: Client): Promise<LinkedBoard[]> {
  return linkedIn(await listSeen(client));
}

export async function findGrilling(client: Client, workspaceId: string) {
  const projects = await client.request('GET', `/project?workspaceId=${encodeURIComponent(workspaceId)}`);
  const found = [];
  for (const project of projects) {
    const cards = await createBoard({ client, projectId: project.id, workspaceId }).listCards();
    if (cards.some((c) => c.type === 'initiative' && c.column === COLUMN.grilling)) found.push(project);
  }
  return found;
}
