import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { clearScratch } from '../scratch.ts';
import { reapLeftover } from '../session.ts';
import { firstLine } from './text.ts';
import type { Options } from './types.ts';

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
