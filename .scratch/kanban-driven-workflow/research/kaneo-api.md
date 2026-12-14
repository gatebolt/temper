# Kaneo API — findings from source (usekaneo/kaneo @ 227bb5a, 2026-12-13; latest tag v2.53.0)

Not yet verified against the user's running instance; see the PR for live results.

- Auth: `Authorization: Bearer <key>` (also `x-api-key`). Keys made only in UI (Settings → Account → API Keys). Rate limit 100 req / 60 s per key, window resets on each request; 429 has `Retry-After`. Errors `{message, code}`; non-member workspace → 404.
- Base `/api`; health `/api/health`; OpenAPI at `GET /api/openapi` (registered before auth).
- Workspaces: `GET /workspace`.
- Projects: `GET /project?workspaceId=`, `POST /project {name, workspaceId, icon, slug}` (slug = ticket key prefix), `GET /project/{id}`.
- Columns: **creatable via API.** `GET/POST /column/{projectId}` `{name, icon?, color?, isFinal?}`, `PUT /column/{id}` (rename keeps slug), `PUT /column/reorder/{projectId}`, `DELETE /column/{id}` (409 if non-empty). Defaults: to-do, in-progress, in-review, done(isFinal). Slugs `planned`, `archived` reserved.
- Tasks: `POST /task/{projectId} {title, description, priority, status}` (status = column slug; priority no-priority|low|medium|high|urgent). `GET /task/{id}`, `GET /task/by-ticket-id/{KEY-12}`, `PATCH /task/{id}` partial, `PUT /task/status/{id} {status}`. Description and comments are markdown. List: `GET /task/tasks/{projectId}` → board `{data:{columns:[{slug, tasks:[… labels …]}]}, pagination}`, ≤100/page.
- Comments: `GET/POST /comment/{taskId} {content}`. Activity: `GET /activity/{taskId}`.
- Labels: workspace-scoped. `POST /label {name, color, workspaceId, taskId?}` creates-or-reuses by name and attaches. `GET /label/task/{taskId}`; detach with the per-task copy id `DELETE /label/{id}/task`.
- Relations: `POST /task-relation {sourceTaskId, targetTaskId, relationType: subtask|blocks|related}`; blocks = source blocks target; subtask = source is parent. `GET /task-relation/{taskId}`, `GET /task-relation/project/{projectId}`. No parent field on task.
- Webhooks: one per project, `POST /generic-webhook-integration/project/{projectId}`; task events only (created, status_changed, comment_created on by default; no label/relation/column events). HMAC-SHA256 `X-Kaneo-Signature`, fire-once, no retry; private destinations blocked unless `KANEO_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS`.
- MCP: HTTP `/api/mcp` (OAuth) or stdio `npx @kaneo/mcp serve` (Node ≥24, `KANEO_API_URL`, `KANEO_API_KEY`). Covers projects, tasks, comments, labels, relations; **columns list-only** (no create/rename/reorder), no task position.
- Image `ghcr.io/usekaneo/kaneo:<x.y.z>` (no v), Postgres 16.
