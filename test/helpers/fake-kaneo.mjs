import http from 'node:http';

const slugify = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Like the live server: descriptions above 64 KiB are left out of the board, labels on a task page come
// relatedPageSize at a time through relatedPage, and a description is read in pages of descriptionPageSize.
export async function startFakeKaneo({ token, pageSize = 100, deferAbove = 64 * 1024, relatedPageSize = 100, descriptionPageSize = 64 * 1024 }) {
  let seq = 0;
  const nextId = (prefix) => `${prefix}_${(++seq).toString(16).padStart(4, '0')}`;
  const state = {
    rateLimitOnce: false,
    stuckDescription: false,
    workspaces: [{ id: 'ws1', name: 'Home' }],
    projects: [],
    columns: [],
    tasks: [],
    comments: [],
    labels: [],
    taskLabels: [],
    relations: [],
    timeEntries: [],
    refuseTimeEntries: false,
    refuseTimeEntryReads: false,
  };

  state.addProject = ({ name = 'Board', slug = 'kan', workspaceId = 'ws1', description = '' } = {}) => {
    const project = { id: nextId('p'), name, slug, workspaceId, icon: 'Layout', description, isPublic: false };
    state.projects.push(project);
    ['To Do', 'In Progress', 'In Review', 'Done'].forEach((columnName, position) =>
      state.columns.push({
        id: nextId('c'), projectId: project.id, name: columnName,
        slug: slugify(columnName), isFinal: columnName === 'Done', position,
      }));
    return project;
  };

  state.addTask = ({ projectId, title = 'task', status, column, labels = [], description = '', position }) => {
    const cols = state.columns.filter((c) => c.projectId === projectId);
    const slug = status ?? cols.find((c) => c.name === column).slug;
    const number = state.tasks.filter((t) => t.projectId === projectId).length + 1;
    const task = { id: nextId('t'), projectId, number, title, description, status: slug, priority: 'no-priority' };
    if (position !== undefined) task.position = position;
    state.tasks.push(task);
    for (const name of labels) attachLabel(task, name, 'ws1', '#888888');
    return task;
  };

  state.addRelation = (sourceTaskId, targetTaskId, relationType) =>
    state.relations.push({ id: nextId('r'), sourceTaskId, targetTaskId, relationType });

  function attachLabel(task, name, workspaceId, color) {
    let label = state.labels.find((l) => l.workspaceId === workspaceId && l.name === name);
    if (!label) {
      label = { id: nextId('l'), name, color, workspaceId };
      state.labels.push(label);
    }
    const copy = { id: nextId('lc'), name, color, taskId: task.id };
    state.taskLabels.push(copy);
    return copy;
  }

  const labelsOf = (taskId) =>
    state.taskLabels.filter((l) => l.taskId === taskId).map(({ id, name, color }) => ({ id, name, color }));

  function route(method, segments, query, body) {
    const [head, a, b] = segments;
    const key = `${method} ${head}`;
    switch (key) {
      case 'GET workspace': return [200, state.workspaces];
      case 'GET project':
        if (a) {
          const p = state.projects.find((x) => x.id === a);
          return p ? [200, p] : [404, { message: 'not found', code: 'NOT_FOUND' }];
        }
        return [200, state.projects.filter((p) => p.workspaceId === query.get('workspaceId'))];
      case 'POST project': {
        const project = { id: nextId('p'), name: body.name, slug: body.slug, workspaceId: body.workspaceId, icon: body.icon, description: '', isPublic: false };
        state.projects.push(project);
        for (const [position, name] of ['To Do', 'In Progress', 'In Review', 'Done'].entries()) {
          state.columns.push({ id: nextId('c'), projectId: project.id, name, slug: slugify(name), isFinal: name === 'Done', position });
        }
        return [200, project];
      }
      case 'PUT project': {
        const index = state.projects.findIndex((x) => x.id === a);
        const missing = ['name', 'icon', 'slug', 'description', 'isPublic'].filter((f) => body[f] === undefined);
        if (missing.length) return [400, { message: `missing ${missing.join(', ')}`, code: 'BAD_REQUEST' }];
        const wrong = ['name', 'icon', 'slug', 'description'].filter((f) => typeof body[f] !== 'string');
        if (wrong.length || typeof body.isPublic !== 'boolean') return [400, { message: `not a string: ${wrong.join(', ') || 'isPublic'}`, code: 'VALIDATION_ERROR' }];
        const { id, workspaceId } = state.projects[index];
        state.projects[index] = { id, workspaceId, name: body.name, icon: body.icon, slug: body.slug, description: body.description, isPublic: body.isPublic };
        return [200, state.projects[index]];
      }
      case 'GET column':
        return [200, state.columns.filter((c) => c.projectId === a).sort((x, y) => x.position - y.position)];
      case 'POST column': {
        if (body.name === undefined) return [400, { message: 'missing name', code: 'VALIDATION_ERROR' }];
        const siblings = state.columns.filter((c) => c.projectId === a);
        const column = { id: nextId('c'), projectId: a, name: body.name, slug: slugify(body.name), isFinal: !!body.isFinal, position: siblings.length };
        state.columns.push(column);
        return [200, column];
      }
      case 'PUT column': {
        if (a === 'reorder') {
          for (const { id, position } of body.columns) state.columns.find((c) => c.id === id).position = position;
          return [200, { success: true }];
        }
        const column = state.columns.find((c) => c.id === a);
        Object.assign(column, body);
        return [200, column];
      }
      case 'DELETE column': {
        const column = state.columns.find((c) => c.id === a);
        if (!column) return [404, { message: 'not found', code: 'NOT_FOUND' }];
        if (state.deleteConflict || state.tasks.some((t) => t.projectId === column.projectId && t.status === column.slug)) {
          return [409, { message: 'Cannot delete column that contains tasks. Move or delete tasks first.', code: 'CONFLICT' }];
        }
        state.columns.splice(state.columns.indexOf(column), 1);
        return [200, column];
      }
      case 'POST task': {
        const task = state.addTask({ projectId: a, title: body.title, status: body.status, description: body.description });
        task.priority = body.priority;
        return [200, task];
      }
      case 'GET task': {
        if (a === 'tasks') return [200, boardShaped(b, Number(query.get('page') ?? 1), Number(query.get('relatedPage') ?? 1))];
        if (b === 'description') return descriptionPage(a, Number(query.get('offset') ?? 0), query.get('version'));
        const task = state.tasks.find((t) => t.id === a);
        return task ? [200, task] : [404, { message: 'not found', code: 'NOT_FOUND' }];
      }
      // The live PATCH /task/{id} takes only a start date; title and description have their own PUTs.
      case 'PATCH task': {
        const extra = Object.keys(body ?? {}).filter((k) => k !== 'startDate');
        if (extra.length || body?.startDate === undefined) return [400, { message: `unexpected ${extra.join(', ') || 'body'}`, code: 'VALIDATION_ERROR' }];
        const task = state.tasks.find((t) => t.id === a);
        task.startDate = body.startDate;
        return [200, task];
      }
      case 'PUT task': {
        const task = state.tasks.find((t) => t.id === b);
        if (!task) return [404, { message: 'not found', code: 'NOT_FOUND' }];
        const field = { status: 'status', title: 'title', description: 'description' }[a];
        if (!field || typeof body?.[field] !== 'string') return [400, { message: `no route or missing ${field}`, code: 'VALIDATION_ERROR' }];
        task[field] = body[field];
        task.version = (task.version ?? 0) + 1;
        return [200, task];
      }
      case 'GET comment': return [200, state.comments.filter((c) => c.taskId === a)];
      case 'POST comment': {
        if (!body.content || body.content.length > 10_000) return [400, { message: 'content must be 1 to 10000 characters', code: 'VALIDATION_ERROR' }];
        const comment = { id: nextId('m'), taskId: a, content: body.content };
        state.comments.push(comment);
        return [200, comment];
      }
      case 'POST time-entry': {
        if (state.refuseTimeEntries) return [403, { message: 'missing task:update permission', code: 'FORBIDDEN' }];
        if (!state.tasks.some((t) => t.id === body.taskId)) return [404, { message: 'not found', code: 'NOT_FOUND' }];
        if (body.endTime !== undefined && Date.parse(body.startTime) > Date.parse(body.endTime)) return [400, { message: 'startTime after endTime', code: 'BAD_REQUEST' }];
        const duration = body.endTime === undefined ? null : Math.floor((Date.parse(body.endTime) - Date.parse(body.startTime)) / 1000);
        const entry = { id: nextId('te'), ...body, duration };
        state.timeEntries.push(entry);
        return [200, entry];
      }
      case 'GET time-entry':
        if (state.refuseTimeEntryReads) return [500, { message: 'time entries are down', code: 'INTERNAL' }];
        return [200, state.timeEntries.filter((e) => a === 'task' && e.taskId === b)];
      case 'POST label': {
        if (!body.name || !body.color || !body.workspaceId) return [400, { message: 'missing name, color or workspaceId', code: 'VALIDATION_ERROR' }];
        if (body.taskId === undefined) {
          const label = { id: nextId('l'), name: body.name, color: body.color, workspaceId: body.workspaceId };
          state.labels.push(label);
          return [200, { ...label, taskId: null }];
        }
        const task = state.tasks.find((t) => t.id === body.taskId);
        return [200, attachLabel(task, body.name, body.workspaceId, body.color)];
      }
      case 'GET label':
        if (a === 'workspace') return [200, state.labels.filter((l) => l.workspaceId === b).map((l) => ({ ...l, taskId: null }))];
        return [200, labelsOf(b)];
      case 'DELETE label': {
        state.taskLabels = state.taskLabels.filter((l) => l.id !== a);
        return [200, { success: true }];
      }
      case 'POST task-relation': {
        state.addRelation(body.sourceTaskId, body.targetTaskId, body.relationType);
        return [200, state.relations.at(-1)];
      }
      case 'GET task-relation': {
        const ids = new Set(state.tasks.filter((t) => t.projectId === b).map((t) => t.id));
        return [200, state.relations.filter((r) => ids.has(r.sourceTaskId) || ids.has(r.targetTaskId))];
      }
      default: return [404, { message: `no route ${method} /${segments.join('/')}`, code: 'NOT_FOUND' }];
    }
  }

  function descriptionPage(taskId, offset, version) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return [404, { message: 'not found', code: 'NOT_FOUND' }];
    const current = String(task.version ?? 0);
    if (version !== null && version !== current) return [409, { message: 'description changed', code: 'CONFLICT' }];
    const text = task.description ?? '';
    const end = offset + descriptionPageSize;
    if (state.stuckDescription) return [200, { content: text.slice(offset, end), version: current, nextOffset: offset }];
    return [200, { content: text.slice(offset, end), version: current, nextOffset: end < text.length ? end : null }];
  }

  // A board column's id is its slug, as on the live server. Each relatedPage carries the same tasks with
  // the next relatedPageSize of their labels.
  function boardShaped(projectId, page, relatedPage) {
    const all = state.tasks.filter((t) => t.projectId === projectId).sort((x, y) => x.number - y.number);
    const slice = all.slice((page - 1) * pageSize, page * pageSize);
    const related = slice.flatMap((t) => labelsOf(t.id).map((label) => ({ taskId: t.id, label })));
    const chunk = related.slice((relatedPage - 1) * relatedPageSize, relatedPage * relatedPageSize);
    const shaped = (t) => {
      const deferred = (t.description ?? '').length > deferAbove;
      const { version, ...rest } = t;
      return {
        ...rest,
        description: deferred ? null : t.description,
        ...(deferred ? { descriptionDeferred: true } : {}),
        labels: chunk.filter((r) => r.taskId === t.id).map((r) => r.label),
      };
    };
    const columns = state.columns.filter((c) => c.projectId === projectId)
      .sort((x, y) => x.position - y.position)
      .map((c) => ({
        id: c.slug, columnId: c.id, slug: c.slug, name: c.name, isFinal: c.isFinal, position: c.position,
        tasks: slice.filter((t) => t.status === c.slug).map(shaped),
      }));
    return {
      data: { columns },
      pagination: {
        page, totalPages: Math.max(1, Math.ceil(all.length / pageSize)), total: all.length, pageSize,
        relatedPage, relatedPageSize, relatedTotalPages: Math.max(1, Math.ceil(related.length / relatedPageSize)),
      },
    };
  }

  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://fake');
      const body = raw ? JSON.parse(raw) : undefined;
      requests.push({ method: req.method, path: url.pathname + url.search, headers: req.headers, body });
      const send = (status, payload, headers = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(payload));
      };
      if (req.headers.authorization !== `Bearer ${token}`) return send(401, { message: 'Unauthorized', code: 'UNAUTHORIZED' });
      if (state.rateLimitOnce) {
        state.rateLimitOnce = false;
        return send(429, { message: 'Too many requests', code: 'RATE_LIMITED' }, { 'retry-after': '1' });
      }
      const segments = url.pathname.replace(/^\/api\//, '').split('/').filter(Boolean);
      const [status, payload] = route(req.method, segments, url.searchParams, body);
      send(status, payload);
    });
  });
  // The server shares its process with the tests' synchronous git: an idle timeout that fires during a long git
  // call closes a socket the client still thinks is open. Only the client closes idle sockets.
  server.keepAliveTimeout = 0;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    requests,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
