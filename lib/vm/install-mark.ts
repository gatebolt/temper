// The sign of a temper install that changed something and hasn't ended well yet. It outlasts a killed process and any
// pause, and lets the next install tell a service that was never switched on from one that temper stop switched off.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { statePaths } from '../paths.ts';
import { lockHolder } from './lock.ts';

// `on`: the service is to run in the end. `token`: the token gh holds is the watcher's, not the user's own sign-in.
export type InstallMark = { on: boolean; token: boolean };

export const markFile = (home: string) => path.join(statePaths(home).state, 'install-unfinished.json');

export function readMark(home: string): InstallMark | null {
  if (!existsSync(markFile(home))) return null;
  try {
    const { on, token } = JSON.parse(readFileSync(markFile(home), 'utf8'));
    return { on: on !== false, token: token === true };
  } catch {
    return { on: true, token: false };
  }
}

export function writeMark(home: string, mark: InstallMark) {
  const file = markFile(home);
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(mark)}\n`);
  renameSync(temp, file);
}

export const clearMark = (home: string) => rmSync(markFile(home), { force: true });

// Whether an install ended before its work was done, and none is at it now.
export const isInstallCut = (home: string) => readMark(home) !== null && lockHolder(home)?.by !== 'install';
