import { existsSync, globSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { clearScratch } from '../scratch.ts';
import { reapLeftover } from '../session.ts';
import { SESSION_ID } from '../team/core/line-format.ts';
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

// What can't be deleted must not keep the watcher from starting.
export async function deleteLeftovers(o: Options) {
  let problems: Awaited<ReturnType<typeof clearScratch>>['problems'] = [];
  try {
    const found = await clearScratch(o.home);
    problems = found.problems;
    if (found.deleted) {
      o.post(
        `watch: deleted ${found.deleted} scratch clone${found.deleted === 1 ? '' : 's'} that a killed watcher left`,
      );
    }
  } catch (err) {
    o.post(`watch: note — could not look for scratch clones that a killed watcher left: ${firstLine(err)}`);
  }
  for (const { dir, err } of problems) {
    o.post(`watch: note — could not delete ~/${path.relative(o.home, dir)}: ${firstLine(err)}`);
  }
}
