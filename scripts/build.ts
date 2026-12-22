import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
// Beside dist, so the final rename stays on one filesystem.
const work = join(root, `dist.build-${process.pid}`);

try {
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
      '-p',
      'tsconfig.build.json',
      '--outDir',
      join(work, 'lib'),
    ],
    { cwd: root, stdio: 'inherit' },
  );

  cpSync(join(root, 'lib', 'preflight.cjs'), join(work, 'lib', 'preflight.cjs'));
  cpSync(join(root, 'lib', 'team', 'briefs'), join(work, 'lib', 'team', 'briefs'), { recursive: true });
  for (const dir of ['skills', 'agents', 'commands', '.claude-plugin']) {
    cpSync(join(root, dir), join(work, dir), { recursive: true });
  }

  mkdirSync(join(work, 'bin'), { recursive: true });
  for (const name of readdirSync(join(root, 'bin'))) {
    const text = readFileSync(join(root, 'bin', name), 'utf8').replaceAll(/\.ts\b/g, '.js');
    if (/\.ts\b/.test(text)) throw new Error(`bin/${name} still names a .ts file`);
    const out = join(work, 'bin', name);
    writeFileSync(out, text);
    chmodSync(out, name === 'package.json' ? 0o644 : 0o755);
  }

  rmSync(dist, { recursive: true, force: true });
  renameSync(work, dist);
} finally {
  rmSync(work, { recursive: true, force: true });
}
