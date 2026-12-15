export const COLUMNS = ['Backlog', 'Ready', 'In Progress', 'In Review', 'Testing', 'Done', 'Blocked', 'Grilling'];
export const MARKER = '🔧 temper:';
export const LABELS = ['type:initiative', 'type:epic', 'type:story', 'type:bug', 'type:spike', 'type:chore', 'type:improvement', 'Paused'];

// The newest Initiative not yet Done: its Paused label is the one that stops the loop.
export const activeInitiative = (cards) => cards.filter((c) => c.type === 'initiative' && c.column !== 'Done').at(-1);

const TYPES = LABELS.filter((l) => l.startsWith('type:')).map((l) => l.slice(5));
const COMMENT_MAX = 10_000;
const LABEL_COLOR = '#6366f1';
const PROJECT_ICON = 'Layout';

const stripGit = (s) => s.replace(/\.git$/, '');

// Kaneo takes any slug, but the key starts every ticket, card branch and merge trailer: ASCII letters and
// digits, in runs joined by single dashes.
const KEY = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
function checkKey(slug) {
  if (typeof slug !== 'string' || !KEY.test(slug)) {
    throw new Error(`project key ${JSON.stringify(slug ?? '')} can't be used: a key is letters and digits, in runs joined by single dashes, such as LINK, APP2 or LINK-SHORTENER`);
  }
}

// Columns are matched by name, ignoring case and surrounding spaces: a user's "In progress" is temper's
// In Progress. A name temper doesn't know is kept as it is.
const fold = (name) => String(name ?? '').trim().toLowerCase();
export const sameColumn = (a, b) => fold(a) === fold(b);
export const columnName = (name) => COLUMNS.find((c) => sameColumn(c, name)) ?? name;

export function normaliseRemote(url) {
  const trimmed = url.trim();
  const ssh = trimmed.match(/^[\w.-]+@([^:]+):(.+)$/);
  if (ssh) return stripGit(`${ssh[1]}/${ssh[2]}`);
  return stripGit(trimmed.replace(/^[a-z+]+:\/\/(?:[^@/]+@)?/i, '').replace(/\/+$/, ''));
}

function descriptionLines(description, prefix) {
  return (description ?? '').split('\n')
    .filter((l) => l.startsWith(prefix))
    .map((l) => l.slice(prefix.length).trim());
}

export function createBoard({ client, projectId, workspaceId, events = () => {} }) {
  let project;
  const getProject = async () => (project ??= await client.request('GET', `/project/${projectId}`));
  const getWorkspaceId = async () => workspaceId ?? (await getProject()).workspaceId;

  async function columns() {
    return client.request('GET', `/column/${projectId}`);
  }

  async function ensureColumns() {
    let existing = await columns();
    const todo = existing.find((c) => c.slug === 'to-do' && c.name !== 'Backlog');
    if (todo && !existing.some((c) => c.name === 'Backlog')) {
      await client.request('PUT', `/column/${todo.id}`, { name: 'Backlog' });
      todo.name = 'Backlog';
    }
    for (const name of COLUMNS) {
      if (!existing.some((c) => sameColumn(c.name, name))) {
        const made = await client.request('POST', `/column/${projectId}`, { name, isFinal: name === 'Done' });
        existing.push(made);
      }
    }
    for (const col of existing) {
      const name = columnName(col.name);
      if (COLUMNS.includes(name) && Boolean(col.isFinal) !== (name === 'Done')) {
        await client.request('PUT', `/column/${col.id}`, { isFinal: name === 'Done' });
        col.isFinal = name === 'Done';
      }
    }
    const ordered = COLUMNS.map((name) => existing.find((c) => sameColumn(c.name, name)));
    await client.request('PUT', `/column/reorder/${projectId}`, {
      columns: ordered.map((c, position) => ({ id: c.id, position })),
    });
    return Object.fromEntries(ordered.map((c) => [columnName(c.name), c.slug]));
  }

  // Kaneo serves a description in pages, each tagged with the version it was read at: a change between
  // pages answers 409, and the read starts over.
  async function fullDescription(taskId) {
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
        if (err.status !== 409 || attempt >= 2) throw err;
      }
    }
  }

  // Tasks come 50 a page; labels come through relatedPage (union them); descriptions over 64 KiB are deferred
  // and read separately.
  async function listCards() {
    const key = (await getProject()).slug.toUpperCase();
    const byId = new Map();
    for (let page = 1, totalPages = 1; page <= totalPages; page++) {
      for (let relatedPage = 1, relatedTotal = 1; relatedPage <= relatedTotal; relatedPage++) {
        const res = await client.request('GET', `/task/tasks/${projectId}?page=${page}&relatedPage=${relatedPage}`);
        totalPages = res.pagination?.totalPages ?? 1;
        relatedTotal = res.pagination?.relatedTotalPages ?? 1;
        for (const col of res.data.columns) {
          for (const task of col.tasks) {
            const seen = byId.get(task.id);
            if (!seen) byId.set(task.id, { task, column: columnName(col.name), labels: new Map((task.labels ?? []).map((l) => [l.id, l.name])) });
            else for (const l of task.labels ?? []) seen.labels.set(l.id, l.name);
          }
        }
      }
    }
    const tasks = [...byId.values()];
    for (const t of tasks) if (t.task.descriptionDeferred) t.task = { ...t.task, description: await fullDescription(t.task.id) };
    const relations = await client.request('GET', `/task-relation/project/${projectId}`);
    return tasks
      .map(({ task, column, labels: labelMap }) => {
        const labels = [...new Set(labelMap.values())];
        return {
          id: task.id,
          number: task.number,
          ticket: `${key}-${task.number}`,
          title: task.title,
          description: task.description ?? '',
          column,
          labels,
          type: labels.find((l) => l.startsWith('type:'))?.slice(5) ?? null,
          blockedBy: relations.filter((r) => r.relationType === 'blocks' && r.targetTaskId === task.id).map((r) => r.sourceTaskId),
          parentId: relations.find((r) => r.relationType === 'subtask' && r.targetTaskId === task.id)?.sourceTaskId ?? null,
        };
      })
      .sort((a, b) => a.number - b.number);
  }

  // A ticket is this project's key, then a dash and the number: KAN-12, APP2-5, LINK-SHORTENER-12.
  async function numberOf(text) {
    const prefix = `${(await getProject()).slug.toUpperCase()}-`;
    const ticket = text.toUpperCase().startsWith(prefix) ? text.slice(prefix.length).match(/^\d+$/)?.[0] : undefined;
    return text.match(/^#(\d+)$/)?.[1] ?? ticket;
  }

  async function getCard(ref) {
    const text = String(ref);
    const number = await numberOf(text);
    const cards = await listCards();
    const card = number ? cards.find((c) => c.number === Number(number)) : cards.find((c) => c.id === text);
    if (!card) throw new Error(`no card matches ${text}`);
    return card;
  }

  // A write needs only the card's id and number, so a task id is one read, not a board listing. The task
  // carries its column as a slug in status, and no labels.
  async function target(ref) {
    const text = String(ref);
    if (await numberOf(text)) return getCard(text);
    const task = await client.request('GET', `/task/${encodeURIComponent(text)}`).catch((err) => {
      if (err.status === 404) return null;
      throw err;
    });
    if (task?.projectId !== projectId) throw new Error(`no card matches ${text}`);
    return task;
  }

  async function attachLabel(card, name) {
    await client.request('POST', '/label', { name, color: LABEL_COLOR, workspaceId: await getWorkspaceId(), taskId: card.id });
  }

  async function createCard({ type, title, description = '', column = 'Backlog', parent }) {
    if (!TYPES.includes(type)) throw new Error(`unknown card type ${JSON.stringify(type ?? '')}: use one of ${TYPES.join(', ')}`);
    const slug = (await columns()).find((c) => sameColumn(c.name, column))?.slug;
    if (!slug) throw new Error(`no column named ${column}`);
    const task = await client.request('POST', `/task/${projectId}`, { title, description, priority: 'no-priority', status: slug });
    await attachLabel(task, `type:${type}`);
    if (parent) {
      const parentCard = await target(parent);
      await client.request('POST', '/task-relation', { sourceTaskId: parentCard.id, targetTaskId: task.id, relationType: 'subtask' });
    }
    const card = await getCard(task.id);
    events(`#${card.number} board: created — ${type}: ${title}`);
    return card;
  }

  // Kaneo's PATCH /task/{id} takes only a start date: the title and the description each have a PUT.
  async function updateCard(ref, { title, description }) {
    const card = await target(ref);
    if (title !== undefined) await client.request('PUT', `/task/title/${card.id}`, { title });
    if (description !== undefined) await client.request('PUT', `/task/description/${card.id}`, { description });
    const changed = [title !== undefined && 'title', description !== undefined && 'description'].filter(Boolean);
    if (changed.length) events(`#${card.number} board: updated — ${changed.join(', ')}`);
  }

  // The event line names the card, never the comment's text: it can be long, and the log is tailed.
  async function comment(ref, markdown) {
    const card = await target(ref);
    await postComment(card, markdown);
    events(`#${card.number} board: commented`);
  }

  // Kaneo refuses a comment over 10,000 characters: a longer one keeps its start and says it was cut.
  async function postComment(card, markdown) {
    let content = `${MARKER} ${markdown}`;
    if (content.length > COMMENT_MAX) content = `${content.slice(0, COMMENT_MAX - 20)}\n\n[… cut to fit]`;
    await client.request('POST', `/comment/${card.id}`, { content });
  }

  async function moveCard(ref, column, note) {
    const card = await target(ref);
    const cols = await columns();
    const to = cols.find((c) => sameColumn(c.name, column));
    if (!to) throw new Error(`no column named ${column}`);
    const from = card.column ?? columnName(cols.find((c) => c.slug === card.status)?.name ?? card.status);
    await client.request('PUT', `/task/status/${card.id}`, { status: to.slug });
    events(`#${card.number} board: column — ${from} → ${column}`);
    await postComment(card, `Moved to ${column}${note ? `\n\n${note}` : ''}`);
  }

  async function label(ref, name) {
    const card = await target(ref);
    const labels = card.labels ?? (await client.request('GET', `/label/task/${card.id}`)).map((l) => l.name);
    if (labels.includes(name)) return;
    await attachLabel(card, name);
    events(`#${card.number} board: labelled — ${name}`);
  }

  async function unlabel(ref, name) {
    const card = await target(ref);
    const copies = await client.request('GET', `/label/task/${card.id}`);
    for (const copy of copies.filter((l) => l.name === name)) {
      await client.request('DELETE', `/label/${copy.id}/task`);
    }
    if (copies.some((l) => l.name === name)) events(`#${card.number} board: unlabelled — ${name}`);
  }

  async function link(sourceRef, targetRef, relationType) {
    const [source, dest] = [await target(sourceRef), await target(targetRef)];
    await client.request('POST', '/task-relation', { sourceTaskId: source.id, targetTaskId: dest.id, relationType });
    events(`#${source.number} board: link — ${relationType} #${dest.number}`);
  }

  async function comments(ref) {
    const card = ref?.id ? ref : await target(ref);
    return client.request('GET', `/comment/${card.id}`);
  }

  async function nextCard() {
    const cards = await listCards();
    if (activeInitiative(cards)?.labels.includes('Paused')) return null;
    const done = new Set(cards.filter((c) => c.column === 'Done').map((c) => c.id));
    const byId = new Map(cards.map((c) => [c.id, c]));
    // An epic is built only after its stories roll it up to Testing; one In Progress with unfinished children
    // is only rolled up.
    const childrenDone = (c) => cards.filter((x) => x.parentId === c.id).every((x) => x.column === 'Done');
    const buildable = (c) => c.type !== 'initiative' && !(c.type === 'epic' && (c.column === 'Ready' || (c.column === 'In Progress' && !childrenDone(c))));
    const unblocked = (c) => c.blockedBy.every((id) => done.has(id));
    // Epic blockers are inherited by children.
    const epicFree = (c) => { const parent = byId.get(c.parentId); return parent?.type !== 'epic' || unblocked(parent); };
    // Only temper's cards are built: a card with no type label, as in a project linked with cards of its
    // own, is the user's. A card in a column temper doesn't know (QA, say) matches no tier below.
    const ours = (c) => c.type !== null && COLUMNS.includes(c.column);
    const eligible = cards.filter((c) => ours(c) && buildable(c) && !c.labels.includes('ready-to-land') && unblocked(c) && epicFree(c));
    const tiers = [
      // Interrupted work first: a session stopped In Progress, or In Review or Testing before it labelled
      // its card ready-to-land (an epic in Testing is its own tier, below).
      (c) => c.column === 'In Progress' || (['In Review', 'Testing'].includes(c.column) && c.type !== 'epic'),
      (c) => c.column === 'Ready',
      (c) => c.column === 'Testing' && c.type === 'epic',
    ];
    for (const tier of tiers) {
      const hit = eligible.find(tier);
      if (hit) return hit;
    }
    return null;
  }

  // Never renames, reorders, deletes or re-flags a column, and never touches a card.
  async function linkColumnsAndLabels() {
    const existing = await columns();
    const addedColumns = [];
    for (const name of COLUMNS) {
      if (existing.some((c) => sameColumn(c.name, name))) continue;
      existing.push(await client.request('POST', `/column/${projectId}`, { name, isFinal: name === 'Done' }));
      addedColumns.push(name);
    }
    const ws = await getWorkspaceId();
    const have = new Set((await client.request('GET', `/label/workspace/${ws}`)).map((l) => l.name));
    const addedLabels = [];
    for (const name of LABELS) {
      if (have.has(name)) continue;
      await client.request('POST', '/label', { name, color: LABEL_COLOR, workspaceId: ws });
      addedLabels.push(name);
    }
    return { addedColumns, addedLabels };
  }

  return { ensureColumns, linkColumnsAndLabels, createCard, getCard, updateCard, moveCard, comment, label, unlabel, link, listCards, nextCard, comments };
}

// PUT /project/{id} replaces the whole project, and wants icon and description as strings, though a
// project the user made may hold null in either.
async function updateProject(client, projectId, changes) {
  const { name, icon, slug, description, isPublic, includeSubtasks } = await client.request('GET', `/project/${projectId}`);
  return client.request('PUT', `/project/${projectId}`, {
    name, icon: icon ?? PROJECT_ICON, slug, description: description ?? '', isPublic: Boolean(isPublic),
    ...(typeof includeSubtasks === 'boolean' ? { includeSubtasks } : {}), ...changes,
  });
}

const projectLines = ({ originPath, repoUrl, loopFolder }) =>
  [originPath && `Origin: ${originPath}`, repoUrl && `Repo: ${repoUrl}`, loopFolder && `Loop: ${loopFolder}`].filter(Boolean);

export async function createProject(client, { workspaceId, name, slug, originPath, repoUrl, loopFolder }) {
  checkKey(slug);
  const created = await client.request('POST', '/project', { name, workspaceId, icon: PROJECT_ICON, slug });
  const description = projectLines({ originPath, repoUrl, loopFolder }).join('\n');
  return description ? updateProject(client, created.id, { description }) : created;
}

export const renameProject = (client, projectId, name) => updateProject(client, projectId, { name });

export async function setProjectOrigin(client, projectId, { originPath, repoUrl, loopFolder }) {
  const { description } = await client.request('GET', `/project/${projectId}`);
  const kept = (description ?? '').split('\n').filter((l) => !/^(Origin|Repo|Loop):/.test(l));
  const lines = [...projectLines({ originPath, repoUrl, loopFolder }), ...kept].filter(Boolean);
  return updateProject(client, projectId, { description: lines.join('\n') });
}

// The lines that tie a project to a repo other than this one: any Origin:, a Loop: for another folder,
// a Repo: for another remote. Empty when the project is free to link.
export function attachedElsewhere(description, { repoUrl, loopFolder } = {}) {
  const lines = (description ?? '').split('\n').map((l) => l.trim());
  const wanted = repoUrl ? normaliseRemote(repoUrl) : null;
  return lines.filter((l) => {
    if (l.startsWith('Origin:')) return true;
    if (l.startsWith('Loop:')) return !loopFolder || l.slice(5).trim() !== loopFolder;
    if (l.startsWith('Repo:')) return !wanted || normaliseRemote(l.slice(5)) !== wanted;
    return false;
  });
}

// Refuses a project another repo is attached to before changing anything.
export async function linkProject(client, projectId, { workspaceId, originPath, repoUrl, loopFolder } = {}) {
  const { name, slug, description } = await client.request('GET', `/project/${projectId}`);
  checkKey(slug);
  const taken = attachedElsewhere(description, { repoUrl, loopFolder });
  if (taken.length) throw new Error(`project ${name} is already attached to another repo (${taken.join('; ')}); pick another or create a new one`);
  const added = await createBoard({ client, projectId, workspaceId }).linkColumnsAndLabels();
  const project = await setProjectOrigin(client, projectId, { originPath, repoUrl, loopFolder });
  return { project, ...added };
}

export const listWorkspaces = (client) => client.request('GET', '/workspace');

export async function listProjects(client, workspaceId, here = {}) {
  const projects = await client.request('GET', `/project?workspaceId=${encodeURIComponent(workspaceId)}`);
  return projects.map((p) => {
    const taken = attachedElsewhere(p.description, here);
    return { ...p, attached: taken.length ? taken : null };
  });
}

export async function findProjectsByRepo(client, workspaceId, { originPath, remoteUrl, loopFolder } = {}) {
  const projects = await client.request('GET', `/project?workspaceId=${encodeURIComponent(workspaceId)}`);
  const wanted = remoteUrl ? normaliseRemote(remoteUrl) : null;
  return projects.filter((p) =>
    (originPath && descriptionLines(p.description, 'Origin:').includes(originPath)) ||
    (loopFolder && descriptionLines(p.description, 'Loop:').includes(loopFolder)) ||
    (wanted && descriptionLines(p.description, 'Repo:').some((url) => normaliseRemote(url) === wanted)));
}

export async function findGrilling(client, workspaceId) {
  const projects = await client.request('GET', `/project?workspaceId=${encodeURIComponent(workspaceId)}`);
  const found = [];
  for (const project of projects) {
    const cards = await createBoard({ client, projectId: project.id, workspaceId }).listCards();
    if (cards.some((c) => c.type === 'initiative' && c.column === 'Grilling')) found.push(project);
  }
  return found;
}
