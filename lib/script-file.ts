import { chmodSync, existsSync, readFileSync, statSync } from 'node:fs';
import { writeWhole } from './vm/disk.ts';

const RUN_BY_ANYONE = 0o755;

// Another session may be running the script, so one that is already right is not touched.
export function writeScript(file: string, text: string): void {
  if (existsSync(file) && modeOf(file) === RUN_BY_ANYONE && readFileSync(file, 'utf8') === text) return;
  writeWhole(file, text, { mode: RUN_BY_ANYONE });
  // The umask can take bits off the mode a file is made with.
  chmodSync(file, RUN_BY_ANYONE);
}

function modeOf(file: string): number {
  return statSync(file).mode & 0o777;
}
