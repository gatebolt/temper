import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { statePaths } from '../paths.ts';
import type { Vm } from './context.ts';
import { localTime } from './control.ts';

// Hundreds of events: the log itself only grows.
const TAIL_BYTES = 64 * 1024;
const NEWLINE = 10;

// Oldest first. None when there is no log.
export function lastEvents(home: string): string[] {
  let fd: number;
  try {
    fd = openSync(statePaths(home).events, 'r');
  } catch {
    return [];
  }
  try {
    const { size } = fstatSync(fd);
    const start = Math.max(0, size - TAIL_BYTES);
    const tail = Buffer.alloc(size - start);
    const read = readSync(fd, tail, 0, tail.length, start);
    const lines = tail.subarray(0, read).toString().split('\n');
    // The first one was cut by where the reading began.
    return (start ? lines.slice(1) : lines).filter(Boolean);
  } finally {
    closeSync(fd);
  }
}

// The last `count` lines of the file that are wanted, oldest first, however far back they are, and where in the file the reading ended:
// after its last whole line. It reads from the end and stops once it has them, as the log can be huge.
export function recentLines(
  file: string,
  count: number,
  isWanted: (line: string) => boolean,
): { lines: string[]; end: number } {
  let fd: number;
  try {
    fd = openSync(file, 'r');
  } catch {
    return { lines: [], end: 0 };
  }
  try {
    const found: string[] = [];
    let end: number | null = null;
    // Where the part that is still to be read ends, and the start of a line whose beginning is in that part.
    let start = fstatSync(fd).size;
    let cut: Buffer = Buffer.alloc(0);
    while (start > 0 && found.length < count) {
      const size = Math.min(TAIL_BYTES, start);
      start -= size;
      const chunk = Buffer.alloc(size);
      readSync(fd, chunk, 0, size, start);
      const last = chunk.lastIndexOf(NEWLINE);
      if (end === null && last < 0) continue;
      const part: Buffer = end === null ? chunk.subarray(0, last + 1) : Buffer.concat([chunk, cut]);
      end ??= start + last + 1;
      const whole = start ? part.indexOf(NEWLINE) + 1 : 0;
      cut = part.subarray(0, whole);
      const lines = part.subarray(whole).toString().split('\n');
      found.push(...lines.filter((line) => line && isWanted(line)).reverse());
    }
    return { lines: found.slice(0, count).reverse(), end: end ?? 0 };
  } finally {
    closeSync(fd);
  }
}

// `10:41  LINK-20 build: …`
export function eventText(vm: Vm, line: string): string {
  const [, at, text] = /^(\S+) (.*)$/.exec(line) ?? [];
  return at ? `${localTime(vm, at)}  ${text}` : line;
}

export const recentEvents = (home: string, count: number, isWanted: (line: string) => boolean) =>
  recentLines(statePaths(home).events, count, isWanted);
