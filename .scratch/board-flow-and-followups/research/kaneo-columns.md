# Kaneo column API (source main @ 61cd1b3, 2026-12-16; routes since 189236c, 2026-02-08, so in v2.53.0)

Paths relative to apps/api/src.

- GET /column/:projectId: sorted by position asc.
- POST /column/:projectId {name, icon?, color?, isFinal?}: appended at max+1; slug from name.
- PUT /column/reorder/:projectId {columns:[{id, position}]}: updates only ids sent (subset allowed, positions can collide). Web UI sends all columns 0..n-1 (components/project/sortable/apply-order.ts).
- PUT /column/:id {name?, icon?, color?, isFinal?}: rename keeps slug.
- DELETE /column/:id: 409 if the column holds any task; no rule against deleting defaults or the last column (column/controllers/delete-column.ts).
- New project columns (project/controllers/insert-project.ts DEFAULT_PROJECT_COLUMNS): To Do (to-do, 0), In Progress (1), In Review (2), Done (3, isFinal). task.status defaults to "to-do".
- No hidden/archived/visible flag on columns (database/schema.ts:606): deleting is the only way to remove To Do.
