// What the loop, land and version-manager tests all start from: a fake Kaneo with a project and its columns,
// and a bare repo with a loop folder cloned from it.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, realpathSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeKaneo } from './fake-kaneo.mjs';
import { makeBare, makeRepo } from './git-fixture.mjs';
import { assertInside, hermeticEnv, hermeticGit } from './hermetic.mjs';
import { createClient } from '../../lib/kaneo.mjs';
import { createBoard } from '../../lib/board.mjs';
import { appendEvent } from '../../lib/events.mjs';

const REPO_BIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'temper-repo');

export const IDENTITY = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };

// A fake Kaneo with project `kan` and the temper columns, and a temp base folder with a home in it. The board's
// events go to the project's events.log under that home unless `events` is given.
export async function bootBoard(token, { prefix, events } = {}) {
  const fake = await startFakeKaneo({ token });
  const base = realpathSync(await mkdtemp(join(tmpdir(), prefix)));
  const home = join(base, 'home');
  mkdirSync(home);
  const project = fake.state.addProject({ slug: 'kan' });
  const board = createBoard({ client: createClient({ url: fake.url, token }), projectId: project.id, workspaceId: 'ws1',
    events: events ?? ((line) => appendEvent(project.id, line, { home, secrets: [token] })) });
  await board.ensureColumns();
  return { fake, base, home, project, board };
}

// The bare repo and the loop folder: a clone pushed to it, or with `attach`, set up by `temper-repo attach` from
// a folder whose own remote is a stand-in for GitHub. `exclude` adds .claude/worktrees/ to the clone's excludes.
export function makeLoopRepo(base, { home, project, attach = false, files, objectFormat, exclude = false }) {
  if (attach) {
    const standIn = makeBare(join(base, 'github.git'));
    const folder = makeRepo(join(base, 'mine'), { remote: standIn, files });
    hermeticGit(['-C', folder, 'push', '-q', 'origin', 'main'], { stdio: 'ignore' });
    assertInside(base, folder);
    const out = execFileSync(process.execPath, [REPO_BIN, 'attach', '--json', JSON.stringify({
      folder, barePath: join(base, 'app.git'), loopClonePath: join(base, 'loop'), boardLine: `kaneo project ${project.id}`,
    })], { encoding: 'utf8', cwd: base, env: hermeticEnv(base, { PATH: process.env.PATH, HOME: home, ...IDENTITY }) });
    const { loopFolder, originPath } = JSON.parse(out);
    return { loop: loopFolder, origin: originPath, standIn };
  }
  const origin = makeBare(join(base, 'app.git'), { objectFormat });
  const loop = makeRepo(join(base, 'loop'), { remote: origin, objectFormat, files });
  hermeticGit(['-C', loop, 'push', '-q', '-u', 'origin', 'main'], { stdio: 'ignore' });
  if (exclude) appendFileSync(join(loop, '.git', 'info', 'exclude'), '.claude/worktrees/\n');
  return { loop, origin, standIn: undefined };
}
