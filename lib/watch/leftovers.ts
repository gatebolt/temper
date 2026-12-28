import { existsSync, globSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { clearScratch } from '../scratch.ts';
import { reapLeftover } from '../session.ts';
import { SESSION_ID } from '../team/core/line-format.ts';
import { deleteLookWorktrees } from '../team/look-worktree.ts';
import { deleteSettingsFiles } from '../team/role-command.ts';
import { firstLine } from './text.ts';
import type { Options } from './types.ts';

const SETTINGS_OF = new RegExp(`^(${SESSION_ID})\\.settings\\.`);

export async function reapLeftovers(o: Options) {
  const dir = o.paths.cards;
  const pidFiles = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.pid'))
        .sort()
        .map((f) => path.join(dir, f))
    : [];
  for (const file of pidFiles) {
    const found = await reapLeftover(file, o.limits.killGraceMs);
    if (found?.stopped) o.post('watch: stopped a leftover card session');
    else if (found) {
      o.post(
        `watch: note — ${path.relative(o.paths.state, file)} names process ${found.pgid}, ` +
          "which can't be shown to be a card session; left it running",
      );
    }
  }
}

// The logs, and what proves a role's work, stay.
export async function deleteFilesOfKilledSessions(o: Options) {
  for (const sessionId of sessionsWithSettings(o)) {
    try {
      for (const folder of globSync(`temper-${sessionId}-*`, { cwd: tmpdir() })) {
        await rm(path.join(tmpdir(), folder), { recursive: true, force: true });
      }
      // Last, as they name the session.
      deleteSettingsFiles(o, sessionId);
    } catch (err) {
      o.post(`watch: note — could not delete what the session ${sessionId} left: ${firstLine(err)}`);
    }
  }
}

function sessionsWithSettings({ paths }: Options): Set<string> {
  const names = globSync('*.settings.*', { cwd: paths.cards }).map((name) => SETTINGS_OF.exec(name)?.[1]);
  return new Set(names.filter((id) => id !== undefined));
}

type Deletion = {
  deleteThem: (home: string) => Promise<{ deleted: number; problems: { dir: string; err: Error }[] }>;
  one: string;
  many: string;
};

export const deleteLeftScratchClones = (o: Options) =>
  deleteLeft(o, { deleteThem: clearScratch, one: 'scratch clone', many: 'scratch clones' });

export const deleteLeftLooks = (o: Options) =>
  deleteLeft(o, {
    deleteThem: deleteLookWorktrees,
    one: 'worktree of the Investigator',
    many: 'worktrees of the Investigator',
  });

// What can't be deleted must not keep the watcher from starting.
async function deleteLeft(o: Options, { deleteThem, one, many }: Deletion) {
  try {
    const { deleted, problems } = await deleteThem(o.home);
    if (deleted) o.post(`watch: deleted ${deleted} ${deleted === 1 ? one : many} that a killed watcher left`);
    for (const { dir, err } of problems) {
      o.post(`watch: note — could not delete ~/${path.relative(o.home, dir)}: ${firstLine(err)}`);
    }
  } catch (err) {
    o.post(`watch: note — could not look for ${many} that a killed watcher left: ${firstLine(err)}`);
  }
}
