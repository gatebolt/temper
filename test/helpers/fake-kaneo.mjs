import http from 'node:http';
import { randomBytes } from 'node:crypto';

const slugify = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Like the live server: descriptions above 64 KiB are left out of the board, labels on a task page come
// relatedPageSize at a time through relatedPage, and a description is read in pages of descriptionPageSize.
const DAY_SECONDS = 86400;
const DEFAULT_BOT = { id: 'u_bot', name: 'AI Snr Dev', email: 'ai-snr-dev@gatebolt.com', password: 'bot-pass-SECRET' };

export async function startFakeKaneo({ token, bot = DEFAULT_BOT, keyRequestsPerMinute = 100, pageSize = 100, deferAbove = 64 * 1024, relatedPageSize = 100, descriptionPageSize = 64 * 1024 }) {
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
    activity: [],
    invitations: [],
    users: [
      { id: 'u_owner', name: 'Owner', email: 'owner@example.com' },
      { id: bot.id, name: bot.name, email: bot.email, password: bot.password, emailVerified: true },
    ],
    keys: [],
    sessions: new Map(),
    members: [{ workspaceId: 'ws1', userId: 'u_owner', role: 'owner' }],
    roles: [],
    // Kaneo's S3_MAX_IMAGE_UPLOAD_BYTES; `uploadFails` refuses every presign. `uploads` holds each finished file.
    uploadLimit: 10 * 1024 * 1024,
    uploadFails: false,
    pendingUploads: new Map(),
    uploads: [],
    // A status S3 answers every presigned PUT with, keeping nothing.
    storageRefusal: null,
    // A status every comment request is answered with, changing nothing.
    commentRefusal: null,
    // The method of the next comment write that is stored but whose connection drops before its answer.
    loseCommentAnswerTo: null,
    timeEntries: [],
    refuseTimeEntries: false,
    refuseTimeEntryReads: false,
    // (method, projectId) => true answers 500 to that column request.
    refuseColumns: null,
    // Requests that fail once each, as in 'POST label'.
    failOnce: [],
  };
  let currentUserId = 'u_owner';
  let baseUrl;

  state.keysOf = (userId) => state.keys.filter((k) => k.userId === userId);
  state.expireKeys = () => { for (const k of state.keys) k.expiresAt = new Date(Date.now() - 1000).toISOString(); };
  state.setRole = (workspaceId, role, permission) => state.roles.push({ workspaceId, role, permission });
  state.addMember = (workspaceId, userId, role) => state.members.push({ workspaceId, userId, role });
  // The owner role holds every right; any other role holds what setRole gave it. A non-member holds none.
  const holds = (userId, workspaceId, permission) => {
    const member = state.members.find((m) => m.workspaceId === workspaceId && m.userId === userId);
    if (!member) return false;
    return member.role === 'owner' || state.roles.some((r) => r.workspaceId === workspaceId && r.role === member.role && r.permission === permission);
  };
  const denied = [403, { message: 'You do not have permission', code: 'MISSING_PERMISSION' }];
  // Kaneo checks the right in the workspace of the project the column or task is in.
  const workspaceOfProject = (projectId) => state.projects.find((x) => x.id === projectId)?.workspaceId;
  const workspaceOfTask = (taskId) => workspaceOfProject(state.tasks.find((t) => t.id === taskId)?.projectId);
  const may = (workspaceId, permission) => holds(currentUserId, workspaceId, permission);
  const publicUser = ({ id, name, email, emailVerified = false }) => ({ id, name, email, emailVerified });
  const recordActivity = (taskId, type, eventData, userId = currentUserId) =>
    state.activity.push({ id: nextId('a'), taskId, type, userId, eventData, createdAt: new Date().toISOString() });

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

  // `userId` says who created it; by default whoever made the last request.
  state.addTask = ({ projectId, title = 'task', status, column, labels = [], description = '', position, userId }) => {
    const cols = state.columns.filter((c) => c.projectId === projectId);
    const slug = status ?? cols.find((c) => c.name === column).slug;
    const number = state.tasks.filter((t) => t.projectId === projectId).length + 1;
    const task = {
      id: nextId('t'), projectId, number, title, description, status: slug, priority: 'no-priority', assigneeId: null,
    };
    if (position !== undefined) task.position = position;
    state.tasks.push(task);
    recordActivity(task.id, 'created', {}, userId);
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

  const badContent = (body) => (!body?.content || body.content.length > 10_000
    ? [400, { message: 'content must be 1 to 10000 characters', code: 'VALIDATION_ERROR' }] : null);

  function route(method, segments, query, body) {
    const [head, a, b] = segments;
    if (head === 'comment' && state.commentRefusal) return [state.commentRefusal, { message: 'comments are refused' }];
    if (head === 'column') {
      const projectId = a === 'reorder' ? b : method === 'GET' || method === 'POST' ? a
        : state.columns.find((c) => c.id === a)?.projectId;
      if (state.refuseColumns?.(method, projectId)) return [500, { message: 'columns are down', code: 'INTERNAL' }];
    }
    const key = `${method} ${head}`;
    if (state.failOnce.includes(key)) {
      state.failOnce.splice(state.failOnce.indexOf(key), 1);
      return [503, { message: 'down', code: 'UNAVAILABLE' }];
    }
    switch (key) {
      // Like Kaneo, only the workspaces the caller is a member of.
      case 'GET workspace':
        return [200, state.workspaces.filter((w) => state.members.some((m) => m.workspaceId === w.id && m.userId === currentUserId))];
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
        if (!holds(currentUserId, state.projects.find((x) => x.id === a)?.workspaceId, 'project:update')) return denied;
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
        if (!may(workspaceOfProject(a), 'project:update')) return denied;
        if (body.name === undefined) return [400, { message: 'missing name', code: 'VALIDATION_ERROR' }];
        const siblings = state.columns.filter((c) => c.projectId === a);
        const column = { id: nextId('c'), projectId: a, name: body.name, slug: slugify(body.name), isFinal: !!body.isFinal, position: siblings.length };
        state.columns.push(column);
        return [200, column];
      }
      case 'PUT column': {
        const projectId = a === 'reorder' ? b : state.columns.find((c) => c.id === a)?.projectId;
        if (!may(workspaceOfProject(projectId), 'project:update')) return denied;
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
        if (!may(workspaceOfProject(column.projectId), 'project:update')) return denied;
        if (state.deleteConflict || state.tasks.some((t) => t.projectId === column.projectId && t.status === column.slug)) {
          return [409, { message: 'Cannot delete column that contains tasks. Move or delete tasks first.', code: 'CONFLICT' }];
        }
        state.columns.splice(state.columns.indexOf(column), 1);
        return [200, column];
      }
      case 'POST task': {
        // As Kaneo: the upload URL is a PUT, its finalize a POST.
        if (a === 'image-upload') {
          return segments[3] === 'finalize' ? imageUpload(segments.slice(2), body) : [404, { message: 'Not found', code: 'NOT_FOUND' }];
        }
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
        if (a === 'image-upload' && !segments[3]) return imageUpload(segments.slice(2), body);
        const task = state.tasks.find((t) => t.id === b);
        if (!task) return [404, { message: 'not found', code: 'NOT_FOUND' }];
        if (a === 'assignee') {
          if (!holds(currentUserId, state.projects.find((x) => x.id === task.projectId)?.workspaceId, 'task:assign')) return denied;
          if (body?.userId !== null && typeof body?.userId !== 'string') return [400, { message: 'missing userId', code: 'VALIDATION_ERROR' }];
          task.assigneeId = body.userId || null;
          return [200, task];
        }
        if (!may(workspaceOfTask(task.id), 'task:update')) return denied;
        const field = { status: 'status', title: 'title', description: 'description' }[a];
        if (!field || typeof body?.[field] !== 'string') return [400, { message: `no route or missing ${field}`, code: 'VALIDATION_ERROR' }];
        if (field === 'status' && task.status !== body.status) recordActivity(task.id, 'status_changed', { oldStatus: task.status, newStatus: body.status });
        task[field] = body[field];
        task.version = (task.version ?? 0) + 1;
        return [200, task];
      }
      case 'DELETE task': {
        const task = state.tasks.find((t) => t.id === a);
        if (!task) return [404, { message: 'not found', code: 'NOT_FOUND' }];
        if (!holds(currentUserId, state.projects.find((x) => x.id === task.projectId)?.workspaceId, 'task:delete')) return denied;
        state.tasks = state.tasks.filter((t) => t !== task);
        state.relations = state.relations.filter((r) => r.sourceTaskId !== a && r.targetTaskId !== a);
        state.comments = state.comments.filter((c) => c.taskId !== a);
        return [200, { success: true }];
      }
      case 'GET activity': return [200, state.activity.filter((x) => x.taskId === a)];
      case 'GET comment': return [200, state.comments.filter((c) => c.taskId === a)];
      case 'POST comment': {
        const refused = badContent(body);
        if (refused) return refused;
        const at = new Date().toISOString();
        const author = state.users.find((u) => u.id === currentUserId);
        const comment = { id: nextId('m'), taskId: a, userId: currentUserId, content: body.content, createdAt: at,
          updatedAt: at, user: { name: author?.name ?? '', image: null } };
        state.comments.push(comment);
        return [200, comment];
      }
      // Only its author may edit a comment; it keeps its creation time.
      case 'PUT comment': {
        const refused = badContent(body);
        if (refused) return refused;
        const comment = state.comments.find((c) => c.id === a);
        if (!comment) return [404, { message: 'Comment not found', code: 'NOT_FOUND' }];
        if (comment.userId !== currentUserId) return [403, { message: 'You can only edit your own comments', code: 'FORBIDDEN' }];
        Object.assign(comment, { content: body.content, updatedAt: new Date().toISOString() });
        return [200, comment];
      }
      case 'POST time-entry': {
        if (state.refuseTimeEntries) return [403, { message: 'missing task:update permission', code: 'FORBIDDEN' }];
        if (!state.tasks.some((t) => t.id === body.taskId)) return [404, { message: 'not found', code: 'NOT_FOUND' }];
        if (!may(workspaceOfTask(body.taskId), 'task:update')) return denied;
        if (body.endTime !== undefined && Date.parse(body.startTime) > Date.parse(body.endTime)) return [400, { message: 'startTime after endTime', code: 'BAD_REQUEST' }];
        const duration = body.endTime === undefined ? null : Math.floor((Date.parse(body.endTime) - Date.parse(body.startTime)) / 1000);
        const entry = { id: nextId('te'), ...body, duration, userId: currentUserId };
        state.timeEntries.push(entry);
        return [200, entry];
      }
      case 'GET time-entry':
        if (state.refuseTimeEntryReads) return [500, { message: 'time entries are down', code: 'INTERNAL' }];
        if (!may(workspaceOfTask(b), 'task:read')) return denied;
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
        const isThere = (id) => state.tasks.some((t) => t.id === id);
        if (!isThere(body.sourceTaskId)) return [404, { message: 'Source task not found', code: 'NOT_FOUND' }];
        if (!isThere(body.targetTaskId)) return [404, { message: 'Target task not found', code: 'NOT_FOUND' }];
        const isSame = (r) => ['sourceTaskId', 'targetTaskId', 'relationType'].every((field) => r[field] === body[field]);
        if (state.relations.some(isSame)) return [409, { message: 'This relation already exists', code: 'CONFLICT' }];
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

  // Kaneo's presign answers a PUT URL on S3 (here, on this server) that lives 5 minutes; finalize records the file.
  function imageUpload([taskId, step], body) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return [404, { message: 'not found', code: 'NOT_FOUND' }];
    if (!holds(currentUserId, state.projects.find((x) => x.id === task.projectId)?.workspaceId, 'task:update')) return denied;
    const fields = ['filename', 'contentType', 'size', 'surface'];
    if (fields.some((f) => body?.[f] === undefined)) return [400, { message: 'missing a field', code: 'VALIDATION_ERROR' }];
    if (step === 'finalize') {
      const pending = state.pendingUploads.get(body.key);
      if (!pending || pending.taskId !== taskId || !pending.bytes) return [400, { message: 'no such upload', code: 'BAD_REQUEST' }];
      state.pendingUploads.delete(body.key);
      const id = nextId('f');
      const url = `${baseUrl}/files/${body.key}`;
      state.uploads.push({ id, taskId, filename: body.filename, contentType: body.contentType, bytes: pending.bytes, headers: pending.headers, url });
      return [200, { id, url }];
    }
    if (state.uploadFails) return [500, { message: 'storage unavailable', code: 'INTERNAL_SERVER_ERROR' }];
    if (body.size > state.uploadLimit) return [400, { message: 'file too large', code: 'BAD_REQUEST' }];
    const key = `${taskId}/${randomBytes(6).toString('hex')}-${body.filename}`;
    state.pendingUploads.set(key, { taskId, bytes: null });
    return [200, { key, uploadUrl: `${baseUrl}/s3/${key}`, headers: { 'content-type': body.contentType } }];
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

  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const randomLetters = (n) => [...randomBytes(n)].map((b) => LETTERS[b % LETTERS.length]).join('');

  // A member's id stays the same for as long as it is a member.
  const memberId = (m) => `mem_${state.members.indexOf(m)}`;

  const sessionUser = (req) => {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const userId = bearer && state.sessions.get(bearer);
    return userId ? { userId, bearer } : null;
  };

  // Any member may list the members; roles and invites are managed by whoever holds the owner role, with a key or
  // a session.
  function organizationRoute(call, userId, body, url) {
    const known = ['POST organization/create-role', 'GET organization/list-members', 'POST organization/invite-member',
      'POST organization/update-member-role'];
    if (!known.includes(call)) return null;
    if (!userId) return [401, { message: 'Unauthorized', code: 'UNAUTHORIZED' }];
    const organizationId = body?.organizationId ?? url.searchParams.get('organizationId');
    const member = state.members.find((m) => m.workspaceId === organizationId && m.userId === userId);
    if (call === 'GET organization/list-members') {
      if (!member) return denied;
      // better-auth's shape: { members, total }, `limit` (100 unless asked) from `offset`.
      const all = state.members.filter((m) => m.workspaceId === organizationId).map((m) => {
        const user = state.users.find((u) => u.id === m.userId);
        return { id: memberId(m), organizationId, userId: m.userId, role: m.role,
          user: { id: m.userId, name: user?.name, email: user?.email } };
      });
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 100);
      return [200, { members: all.slice(offset, offset + limit), total: all.length }];
    }
    if (member?.role !== 'owner') return denied;
    if (call === 'POST organization/update-member-role') {
      // better-auth's checks, for an owner caller: the member must be in this workspace, the role must exist, and
      // the last owner can't stop being one.
      const target = state.members.find((m) => memberId(m) === body.memberId);
      if (!target) return [400, { message: 'Member not found', code: 'MEMBER_NOT_FOUND' }];
      if (target.workspaceId !== organizationId) {
        return [403, { message: 'You are not allowed to update this member', code: 'YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER' }];
      }
      const wanted = String(body.role ?? '').split(',').map((r) => r.trim()).filter(Boolean);
      const unknown = wanted.filter((r) => !['owner', 'admin', 'member'].includes(r)
        && !state.roles.some((x) => x.workspaceId === organizationId && x.role === r));
      if (!wanted.length) return [400, { message: 'Bad Request', code: 'BAD_REQUEST' }];
      if (unknown.length) return [400, { message: `ROLE_NOT_FOUND: ${unknown.join(', ')}`, code: 'ROLE_NOT_FOUND' }];
      const owners = state.members.filter((m) => m.workspaceId === organizationId && m.role.split(',').includes('owner'));
      if (target.role.split(',').includes('owner') && owners.length <= 1 && !wanted.includes('owner')) {
        return [400, { message: 'You cannot leave the organization without an owner', code: 'YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER' }];
      }
      target.role = wanted.join(',');
      return [200, { id: memberId(target), organizationId, userId: target.userId, role: target.role }];
    }
    if (call === 'POST organization/create-role') {
      if (state.roles.some((r) => r.workspaceId === organizationId && r.role === body.role)) {
        return [400, { message: 'Role name is already taken', code: 'ROLE_NAME_IS_ALREADY_TAKEN' }];
      }
      for (const [resource, actions] of Object.entries(body.permission ?? {})) {
        for (const action of actions) state.setRole(organizationId, body.role, `${resource}:${action}`);
      }
      return [200, { success: true, roleData: { role: body.role, permission: body.permission, organizationId } }];
    }
    const invited = state.users.find((u) => u.email === body.email);
    if (invited && state.members.some((m) => m.workspaceId === organizationId && m.userId === invited.id)) {
      return [400, { message: 'User is already a member of this organization', code: 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION' }];
    }
    if (state.invitations.some((i) => i.organizationId === organizationId && i.email === body.email && i.status === 'pending')) {
      return [400, { message: 'Already invited', code: 'USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION' }];
    }
    const invitation = { id: nextId('inv'), organizationId, email: body.email, role: body.role, status: 'pending',
      inviterId: userId, expiresAt: new Date(Date.now() + 48 * 3_600_000).toISOString() };
    state.invitations.push(invitation);
    return [200, invitation];
  }

  // The auth routes live outside /api/<head>/..., need no key, and key management needs a signed-in session.
  function authRoute(req, segments, body, url) {
    const path = segments.slice(1).join('/');
    const call = `${req.method} ${path}`;
    // As better-auth 1.7: every POST, a sign-out included, needs a JSON body.
    if (req.method === 'POST' && req.headers['content-type'] !== 'application/json') {
      return [415, { message: 'Content-Type is required. Allowed types: application/json', code: 'UNSUPPORTED_MEDIA_TYPE' }];
    }
    if (req.method === 'POST' && body === undefined) {
      return [400, { message: 'Invalid JSON in request body', code: 'BAD_REQUEST' }];
    }
    // better-auth checks a sign-in's Origin when Fetch Metadata is sent, as Node's fetch does: Kaneo trusts its own.
    if (call === 'POST sign-in/email' && req.headers['sec-fetch-mode']) {
      if (!req.headers.origin) return [403, { message: 'Missing or null Origin', code: 'MISSING_OR_NULL_ORIGIN' }];
      if (req.headers.origin !== baseUrl) return [403, { message: 'Invalid origin', code: 'INVALID_ORIGIN' }];
    }
    if (call === 'POST sign-in/email') {
      // Kaneo keeps emails in lower case, and takes any.
      const email = String(body?.email).toLowerCase();
      const user = state.users.find((u) => u.email === email && u.password && u.password === body?.password);
      if (!user) return [401, { message: 'Invalid email or password', code: 'INVALID_EMAIL_OR_PASSWORD' }];
      const sessionToken = `sess_${randomBytes(12).toString('hex')}`;
      state.sessions.set(sessionToken, user.id);
      return [200, { redirect: false, token: sessionToken, url: undefined, user: publicUser(user) }];
    }
    // Unlike key management, an API key may ask what its owner may do.
    if (call === 'POST organization/has-permission') {
      const userId = identify(req);
      if (!userId) return [401, { message: 'Unauthorized', code: 'UNAUTHORIZED' }];
      if (!state.members.some((m) => m.workspaceId === body.organizationId && m.userId === userId)) {
        return [401, { message: 'User is not a member of the organization', code: 'USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION' }];
      }
      const asked = Object.entries(body.permissions ?? {}).flatMap(([resource, actions]) => actions.map((action) => `${resource}:${action}`));
      return [200, { error: null, success: asked.every((permission) => holds(userId, body.organizationId, permission)) }];
    }
    const managed = organizationRoute(call, identify(req), body, url);
    if (managed) return managed;
    const session = sessionUser(req);
    if (call === 'POST sign-out') {
      if (session) state.sessions.delete(session.bearer);
      return [200, { success: true }];
    }
    // A live API key is a user but no session: Kaneo answers 403 SESSION_REQUIRED, as for nobody it answers 401.
    if (!session && identify(req)) return [403, { message: 'A user session is required', code: 'SESSION_REQUIRED' }];
    if (!session) return [401, { message: 'Unauthorized', code: 'UNAUTHORIZED' }];
    const me = state.users.find((u) => u.id === session.userId);
    const sameEmail = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
    switch (call) {
      case 'POST api-key/create': {
        // better-auth's defaults, which Kaneo keeps: a name of 1-32 characters, a key of 64 letters with no prefix.
        if (typeof body.name !== 'string' || body.name.length < 1 || body.name.length > 32) {
          return [400, { message: 'The name length is either too large or too small.', code: 'INVALID_NAME_LENGTH' }];
        }
        if (!(body.expiresIn >= DAY_SECONDS)) return [400, { message: 'expiresIn is too small', code: 'EXPIRES_IN_IS_TOO_SMALL' }];
        const key = randomLetters(64);
        const record = {
          id: nextId('k'), userId: session.userId, name: body.name, key, start: key.slice(0, 6),
          expiresAt: new Date(Date.now() + body.expiresIn * 1000).toISOString(), createdAt: new Date().toISOString(),
        };
        state.keys.push(record);
        return [200, { ...record, referenceId: session.userId, enabled: true, rateLimitEnabled: true, requestCount: 0,
          metadata: null, permissions: null }];
      }
      // better-auth 1.7's shape: { apiKeys, total, limit, offset }, every key unless `limit` is given.
      case 'GET api-key/list': {
        const all = state.keysOf(session.userId).map(({ key, ...rest }) => rest);
        const offset = url.searchParams.has('offset') ? Number(url.searchParams.get('offset')) : undefined;
        const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined;
        const from = offset ?? 0;
        const apiKeys = all.slice(from, limit === undefined ? undefined : from + limit);
        return [200, { apiKeys, total: all.length, limit, offset }];
      }
      case 'POST api-key/delete': {
        const index = state.keys.findIndex((k) => k.id === body.keyId && k.userId === session.userId);
        if (index < 0) return [404, { message: 'API key not found', code: 'KEY_NOT_FOUND' }];
        state.keys.splice(index, 1);
        return [200, { success: true }];
      }
      // Invitations go by email. Listing them needs a verified email, whatever the server's options; accepting doesn't
      // on Kaneo, which sets requireEmailVerificationOnInvitation to false.
      case 'GET organization/list-user-invitations': {
        if (!me.emailVerified) {
          return [403, { message: 'Email verification required', code: 'EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION' }];
        }
        return [200, state.invitations.filter((i) => sameEmail(i.email, me.email) && i.status === 'pending')];
      }
      case 'POST organization/accept-invitation': {
        const invitation = state.invitations.find((i) => i.id === body.invitationId && i.status === 'pending');
        if (!invitation) return [400, { message: 'Invitation not found', code: 'INVITATION_NOT_FOUND' }];
        if (!sameEmail(invitation.email, me.email)) {
          return [403, { message: 'You are not the recipient', code: 'YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION' }];
        }
        invitation.status = 'accepted';
        state.addMember(invitation.organizationId, session.userId, invitation.role);
        return [200, { invitation, member: { organizationId: invitation.organizationId, userId: session.userId, role: invitation.role } }];
      }
      default: return [404, { message: `no route ${call}`, code: 'NOT_FOUND' }];
    }
  }

  // As Kaneo's apiKey plugin: each key gets 100 requests in any 60 seconds, then 429 with Retry-After 60. A suite whose
  // client doesn't throttle itself lifts the limit with `keyRequestsPerMinute`.
  const keyUses = new Map();
  function overLimit(req) {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!bearer || !state.keys.some((k) => k.key === bearer)) return false;
    const recent = (keyUses.get(bearer) ?? []).filter((at) => at > Date.now() - 60_000);
    keyUses.set(bearer, recent);
    if (recent.length >= keyRequestsPerMinute) return true;
    recent.push(Date.now());
    return false;
  }

  // The owner's token, a live session token or an unexpired key each stand for one user.
  function identify(req) {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!bearer) return null;
    if (bearer === token) return 'u_owner';
    const key = state.keys.find((k) => k.key === bearer && new Date(k.expiresAt) > new Date());
    return key?.userId ?? state.sessions.get(bearer) ?? null;
  }

  const requests = [];
  // The presigned S3 PUT: binary, and S3's rather than Kaneo's, so not in `requests`. Its headers are kept with the
  // upload, to show no Kaneo key went to S3.
  function s3Put(req, res, bytes, url) {
    const key = decodeURIComponent(url.pathname.slice('/s3/'.length));
    const pending = state.pendingUploads.get(key);
    if (req.method !== 'PUT' || !pending) { res.writeHead(403); res.end(); return; }
    if (state.storageRefusal) { res.writeHead(state.storageRefusal); res.end(); return; }
    Object.assign(pending, { bytes, headers: req.headers });
    res.writeHead(200);
    res.end();
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => { chunks.push(chunk); });
    req.on('end', () => {
      const url = new URL(req.url, 'http://fake');
      if (url.pathname.startsWith('/s3/')) return s3Put(req, res, Buffer.concat(chunks), url);
      const raw = Buffer.concat(chunks).toString('utf8');
      const body = raw ? JSON.parse(raw) : undefined;
      const entry = { method: req.method, path: url.pathname + url.search, headers: req.headers, body };
      requests.push(entry);
      const send = (status, payload, headers = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(payload));
      };
      const segments = url.pathname.replace(/^\/api\//, '').split('/').filter(Boolean);
      if (overLimit(req)) return send(429, { message: 'Rate limit exceeded', code: 'RATE_LIMITED' }, { 'retry-after': '60' });
      if (segments[0] === 'auth') {
        entry.userId = identify(req);
        return send(...authRoute(req, segments, body, url));
      }
      const userId = identify(req);
      entry.userId = userId;
      if (!userId) return send(401, { message: 'Unauthorized', code: 'UNAUTHORIZED' });
      currentUserId = userId;
      if (state.rateLimitOnce) {
        state.rateLimitOnce = false;
        return send(429, { message: 'Too many requests', code: 'RATE_LIMITED' }, { 'retry-after': '1' });
      }
      const [status, payload] = route(req.method, segments, url.searchParams, body);
      if (segments[0] === 'comment' && req.method === state.loseCommentAnswerTo) {
        state.loseCommentAnswerTo = null;
        req.socket.destroy();
        return;
      }
      send(status, payload);
    });
  });
  // The server shares its process with the tests' synchronous git: an idle timeout that fires during a long git
  // call closes a socket the client still thinks is open. Only the client closes idle sockets.
  server.keepAliveTimeout = 0;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    url: baseUrl,
    state,
    requests,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
