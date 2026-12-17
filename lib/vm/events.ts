// The watcher's events log, as the commands show it.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { statePaths } from '../paths.ts';
import type { Vm } from './context.ts';
import { localTime } from './control.ts';

// Hundreds of events: the log itself only grows.
const TAIL_BYTES = 64 * 1024;

// The log's last lines, oldest first, as they are in the file. None when there is no log.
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

// `10:41  LINK-20 build: …`
export function eventText(vm: Vm, line: string): string {
  const [, at, text] = /^(\S+) (.*)$/.exec(line) ?? [];
  // A card session's words are in it, and could hold a terminal's control codes.
  return (at ? `${localTime(vm, at)}  ${text}` : line).replace(/\p{Cc}/gu, '');
}
