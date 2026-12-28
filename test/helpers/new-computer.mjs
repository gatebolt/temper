import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { shareDir } from '../../lib/paths.ts';
import { kill } from './team-watcher.mjs';

const LATER_MS = 2 * 60_000;

// Only what an install leaves is there: no state, no clones and no mirrors.
export async function goToNewComputer(t) {
  await kill(t);
  rmSync(shareDir(t.home), { recursive: true, force: true });
  for (const name of readdirSync(t.state).filter((one) => one !== 'safety-net')) {
    rmSync(join(t.state, name), { recursive: true, force: true });
  }
  writeFileSync(t.clockFile, String(LATER_MS));
}
