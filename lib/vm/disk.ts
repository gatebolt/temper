// Imports nothing else from lib/vm, so every file here can use it.
import { lstatSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { WriteFileOptions } from 'node:fs';

export const isLink = (file: string) => lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

export const realOf = (file: string) => {
  try {
    return realpathSync(file);
  } catch {
    return null;
  }
};

type Options = Exclude<WriteFileOptions, string | null> & { temp?: string };

// Writes a file whole or not at all: a kill partway leaves the old one. `temp` is the name it has meanwhile. One that a
// killed run left is cleared first.
export function writeWhole(
  file: string,
  text: string,
  { temp = `${file}.${process.pid}.tmp`, ...options }: Options = {},
) {
  try {
    rmSync(temp, { force: true });
    writeFileSync(temp, text, { flag: 'wx', ...options });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}
