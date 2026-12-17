# Kaneo time entries

Source: usekaneo/kaneo `apps/api/src/time-entry/` (index.ts, schema.ts, duration.ts), read 2026-12-17.
Checked live: `GET /api/time-entry/task/<TEMPER-12 id>` on our instance answered `[]`, so the API is deployed.

- `POST /api/time-entry` — body `{ taskId, startTime, endTime?, description? }`. Needs `task:update`.
  Omitting `endTime` starts a running entry. The entry's `userId` is the key's user.
- `PUT /api/time-entry/{id}` — body `{ startTime, endTime?, description? }`: replaces them. Needs `task:update`.
- `GET /api/time-entry/task/{taskId}` and `GET /api/time-entry/{id}` — need `task:read`.
- No delete route.
- Timestamps must be ISO 8601 with a zone (`Z` or `±hh:mm`); `Date.prototype.toISOString()` fits.
- `startTime` after `endTime` is a 400; the duration is computed by the server in whole seconds.
