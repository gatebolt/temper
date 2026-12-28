import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers/role-rig.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const moduleAt = (...parts) => JSON.stringify(pathToFileURL(join(ROOT, ...parts)).href);

// Runs `work` in a process that has no file descriptor left. What it gives is printed, and so is an error that nobody
// caught.
function withoutFiles(imports, work) {
  const base = tempDir('temper-out-of-files-');
  const script = join(base, 'script.mjs');
  writeFileSync(script, `
import { openSync, writeSync } from 'node:fs';
${imports}
const base = ${JSON.stringify(base)};
const uncaught = [];
process.on('uncaughtException', (err) => uncaught.push(err.message));
for (;;) { try { openSync(${JSON.stringify(script)}); } catch { break; } }
const seen = await (${work})().catch((err) => ({ name: err.constructor.name, message: err.message, code: err.code }));
await new Promise((resolve) => setTimeout(resolve, 200));
writeSync(1, JSON.stringify({ seen, uncaught }));
process.exit(0);
`);
  const { stdout, stderr } = spawnSync('/bin/sh', ['-c', 'ulimit -n 128 && exec "$0" "$1"', process.execPath, script],
    { encoding: 'utf8', cwd: ROOT });
  assert.notEqual(stdout, '', stderr);
  return JSON.parse(stdout);
}

test('a session that no file descriptor is left for fails with an error of its own, and nothing goes uncaught', () => {
  const said = withoutFiles(`import { startSession } from ${moduleAt('lib', 'session.ts')};`, `async () => {
    startSession({ command: '/bin/echo', args: [], cwd: base, env: {}, pidFile: base + '/pid', stderrLog: base + '/stderr.log', onLine: () => {} });
  }`);
  assert.deepEqual(said, { uncaught: [], seen: { name: 'OutOfFiles', code: 'EMFILE',
    message: 'the machine has no file descriptors left, so /bin/echo could not be started' } });
});

test('gates that no file descriptor is left for did not run, and nothing goes uncaught', () => {
  const said = withoutFiles(`import { runGates } from ${moduleAt('lib', 'scratch-gates.ts')};`, `() => runGates({
    card: { ticket: 'KAN-1' }, env: {}, gatesCommand: ['/bin/echo'], killGraceMs: 100, secrets: () => [], say: () => {},
  }, base + '/scratch', 'true')`);
  assert.deepEqual(said, { uncaught: [], seen: { kind: 'not-run', reason: 'spawn /bin/echo EMFILE' } });
});
