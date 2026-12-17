import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
execFileSync(process.execPath, [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.build.json'], {
  cwd: root,
  stdio: 'inherit',
});

cpSync(join(root, 'lib', 'preflight.cjs'), join(dist, 'lib', 'preflight.cjs'));
for (const dir of ['skills', 'agents', 'commands', '.claude-plugin']) {
  cpSync(join(root, dir), join(dist, dir), { recursive: true });
}

mkdirSync(join(dist, 'bin'), { recursive: true });
for (const name of readdirSync(join(root, 'bin'))) {
  const out = join(dist, 'bin', name);
  writeFileSync(out, readFileSync(join(root, 'bin', name), 'utf8').replaceAll(".ts'", ".js'"));
  chmodSync(out, name === 'package.json' ? 0o644 : 0o755);
}
