import { execFileSync } from 'node:child_process';
import { constants, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const NODE_PROGRAMS = ['node', 'npm', 'npx'];
const NPM_FOLDER = join('lib', 'node_modules', 'npm');

export function addTools(evalFolder: string): string {
  const tools = join(evalFolder, 'tools');
  const bin = join(tools, 'bin');
  mkdirSync(bin, { recursive: true });
  copyNode(tools);
  writeGitWrapper(join(bin, 'git'));
  return bin;
}

function copyNode(tools: string): void {
  const nodeInstall = dirname(dirname(process.execPath));
  for (const path of [...NODE_PROGRAMS.map((name) => join('bin', name)), NPM_FOLDER]) {
    cpSync(join(nodeInstall, path), join(tools, path), {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
    });
  }
}

// On macOS, /usr/bin/git is a launcher that fails in the eval's sandbox,
// and the sandbox hides the real one from a PATH search.
function writeGitWrapper(file: string): void {
  const gitFolder = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
  writeFileSync(file, `#!/bin/sh\nexec "${join(gitFolder, 'git')}" "$@"\n`, { mode: 0o755 });
}
