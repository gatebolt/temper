import { mkdirSync, realpathSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeKaneo } from './fake-kaneo.mjs';
import { createClient } from '../../lib/kaneo.mjs';
import { createBoard } from '../../lib/board.mjs';
import { appendEvent } from '../../lib/events.mjs';

export const IDENTITY = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };

// A fake Kaneo with project `kan` and the temper columns, and a temp base folder with a home in it. The board's
// events go to the watcher's events.log under that home unless `events` is given.
export async function bootBoard(token, { prefix, events } = {}) {
  const fake = await startFakeKaneo({ token });
  const base = realpathSync(await mkdtemp(join(tmpdir(), prefix)));
  const home = join(base, 'home');
  mkdirSync(home);
  const project = fake.state.addProject({ slug: 'kan' });
  const board = createBoard({ client: createClient({ url: fake.url, token, perMinute: Infinity }), projectId: project.id, workspaceId: 'ws1',
    events: events ?? ((line) => appendEvent(line, { home, secrets: [token] })) });
  await board.ensureColumns();
  return { fake, base, home, project, board };
}
