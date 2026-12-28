import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileOfLocation, lineOfLocation } from './core/line-format.ts';
import { isLocationItem } from './core/proof.ts';
import { readInside } from './worktree-safety.ts';

// The first `<file>:<line>` in the evidence that is in none of the folders. Null when all are there.
export function lineNotThere(evidence: readonly string[], folders: readonly string[]): string | null {
  const locations = evidence.filter(isLocationItem).map((item) => item.trim().split(' ')[0]);
  return locations.find((location) => !folders.some((folder) => hasLine(folder, location))) ?? null;
}

function hasLine(folder: string, location: string): boolean {
  const line = lineOfLocation(location);
  try {
    return line > 0 && line <= lineCount(read(folder, fileOfLocation(location)));
  } catch {
    return false;
  }
}

function read(folder: string, file: string): string {
  if (!path.isAbsolute(file)) return readInside(folder, file).toString();
  const { dir, base } = path.parse(realpathSync(file));
  return readInside(dir, base).toString();
}

function lineCount(text: string): number {
  const lines = text.split('\n');
  return lines.at(-1) === '' ? lines.length - 1 : lines.length;
}
