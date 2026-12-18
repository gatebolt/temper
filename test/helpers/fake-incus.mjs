import { dirname, join } from 'node:path';
import { INCUS } from './fake-vm.ts';
import { fakeBin } from './fake-bin.mjs';

// Each call's argv is a JSON line in <dir>/incus.calls. <dir>/incus.fail.json (verb -> stderr line) fails a verb and
// can change between calls; `slow` (verb -> ms) delays one. `exec … -- claude` gets only the --env values, FAKE_* and
// a PATH, so a test sees what a card in a container would.
export function fakeIncus(dir, { claude, queries = INCUS, fail = {}, slow = {} }) {
  const config = JSON.stringify({ dir, claude, queries, slow, node: dirname(process.execPath) });
  return fakeBin(dir, 'incus', `#!${process.execPath}
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
const { dir, claude, queries, slow, node } = ${config};
const argv = process.argv.slice(2);
appendFileSync(join(dir, 'incus.calls'), JSON.stringify(argv) + '\\n');
const file = join(dir, 'incus.fail.json');
const fail = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : ${JSON.stringify(fail)};
const [verb, ...rest] = argv;
if (Object.hasOwn(slow, verb)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, slow[verb]);
if (Object.hasOwn(fail, verb)) { console.error(fail[verb]); process.exit(1); }
if (verb === 'query') {
  const body = queries[argv.slice(0, 2).join(' ')];
  if (body === undefined) process.exit(1);
  const r = spawnSync('/bin/sh', ['-c', body], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
if (verb === 'list' && rest.join(' ') === '--format json') {
  const list = join(dir, 'incus.list.json');
  process.stdout.write(existsSync(list) ? readFileSync(list, 'utf8') : '[]');
  process.exit(0);
}
if (verb === 'exec') {
  const split = rest.indexOf('--');
  const before = rest.slice(0, split);
  const [name] = before;
  const cmd = rest.slice(split + 1);
  if (cmd[0] === 'claude') {
    const home = join(dir, 'containers', name, 'home');
    const cwd = join(dir, 'containers', name);
    mkdirSync(home, { recursive: true });
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (k.startsWith('FAKE_')) env[k] = v;
    for (let i = 1; i < before.length; i++) {
      if (before[i] === '--env') {
        const [k, ...v] = before[++i].split('=');
        env[k] = v.join('=');
      } else if (before[i] === '--cwd') i++;
    }
    env.HOME = home;
    // The container's PATH has no node of its own for the fake claude's shebang.
    env.PATH = node + ':' + (env.PATH ?? process.env.PATH ?? '');
    const r = spawnSync(claude, cmd.slice(1), { cwd, env, stdio: 'inherit' });
    process.exit(r.status ?? 1);
  }
}
process.exit(0);
`);
}
