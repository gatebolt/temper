// How the commands run other programs: which folder one is in, and how long it may take.
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { RunResult, Vm } from './context.ts';

// `temper status` has to end within 20 s. A program gets up to 4 s more to end.
const PROGRAM_MS = 8000;

// The same VM, with a time limit on every program that has none of its own.
export const limited = (vm: Vm, timeoutMs = PROGRAM_MS): Vm => ({
  ...vm,
  run: (cmd, args, options) => vm.run(cmd, args, { timeoutMs, ...options }),
});

// For npm commands that only read: without these settings each one leaves a log file, and may look for a newer npm.
export const readNpm = (vm: Vm, args: string[]): Promise<RunResult> =>
  vm.run('npm', args, {
    cwd: vm.home,
    env: { ...vm.env, npm_config_logs_max: '0', npm_config_update_notifier: 'false' },
  });

// The program's file in the first of these folders that has it, or null.
export function locate(name: string, folders: string | undefined): string | null {
  for (const folder of (folders ?? '').split(':')) {
    const file = path.join(folder, name);
    try {
      accessSync(file, constants.X_OK);
      if (path.isAbsolute(file) && statSync(file).isFile()) return file;
    } catch {
      /* not in this one */
    }
  }
  return null;
}

const real = (file: string) => {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
};

export const sameFile = (a: string | null, b: string | null) => a !== null && b !== null && real(a) === real(b);

// The claude that a new unit names. Its folder by its real path, since fnm's for this shell is gone when the shell is, but
// not the file: the native installer's is a link that moves with each update.
export function findClaude(folders: string | undefined): string | null {
  const file = locate('claude', folders);
  return file && path.join(real(path.dirname(file)), path.basename(file));
}

// The folders a new unit looks in: where this shell finds each tool, then the system's.
// node's own folder goes first: with nvm, fnm or volta it is the only place npm, and so every gate, lives.
export function toolFolders(vm: Vm, claude: string | null): string[] {
  const files = [process.execPath, claude, ...['gh', 'git', 'npm'].map((name) => locate(name, vm.env.PATH))];
  const folders = new Map<string, string>();
  for (const file of files) {
    if (file === null) continue;
    const folder = path.dirname(file);
    // By its real path: fnm gives each shell a folder of its own that leads to node's, and is gone when the shell is.
    if (!folders.has(real(folder))) folders.set(real(folder), folder);
  }
  return [...new Set([...folders.values(), '/usr/local/bin', '/usr/bin', '/bin'])];
}
