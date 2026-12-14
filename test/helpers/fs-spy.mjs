// Checks the runner's rule: it never renames, moves, cleans or follows links in a folder a sandbox can write.
//
// Imported, it wraps node:fs's mutating calls (writes included), child_process.spawn, and the `rm` runs of
// spawnSync and execFileSync, so that every lib module (whose named
// imports are live bindings, kept in step by syncBuiltinESMExports) is seen. In the test process, startSpy()
// collects the records; in a bin run as a subprocess (`--import` this file, or NODE_OPTIONS), records go to
// $TEMPER_FS_SPY_LOG, from temper-settings and temper-gates only, never from the sandboxed processes.
//
// check() judges a log against the folders a sandbox can write:
// - shared roots (the cache folder, the loop folder's .claude/worktrees and .git, a temp dir): no call inside,
//   ever, but making the root itself when it is missing;
// - run roots (a run home, a land's scratch clone), which belong to one run: never a rename, copy or link;
//   nothing at all while a sandbox runs in the same process; made and written (mkdtemp, mkdir, writeFile)
//   only before a sandbox has had it; removed, outside a sandbox's run, only as a whole by `rm -rf -- <root>`
//   (whose walk never follows links), or by unlinking the root when it is a link; never a recursive rmSync.
// lib doesn't use fs.promises, so it isn't wrapped.
import fs from 'node:fs';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ONE_PATH = ['rmSync', 'rmdirSync', 'unlinkSync', 'mkdirSync', 'writeFileSync', 'appendFileSync'];
const TWO_PATHS = ['renameSync', 'cpSync', 'copyFileSync', 'symlinkSync', 'linkSync'];
const asPath = (p) => (p instanceof URL ? fileURLToPath(p) : path.resolve(String(p)));

let sink = null;
// Writing a record calls fs itself (appendFileSync calls writeFileSync): those calls aren't recorded.
let inSink = false;
const emit = (r) => {
  if (!sink || inSink) return;
  inSink = true;
  try { sink({ pid: process.pid, ...r }); } finally { inSink = false; }
};
const appendOrig = fs.appendFileSync;

for (const op of [...ONE_PATH, ...TWO_PATHS, 'mkdtempSync']) {
  const orig = fs[op];
  fs[op] = function spied(...args) {
    if (op === 'mkdtempSync') {
      const made = orig.apply(this, args);
      emit({ op, paths: [made] });
      return made;
    }
    const paths = TWO_PATHS.includes(op) ? [asPath(args[0]), asPath(args[1])] : [asPath(args[0])];
    emit({ op, paths, recursive: Boolean(args[1]?.recursive) });
    return orig.apply(this, args);
  };
}
const spawn = cp.spawn;
cp.spawn = function spied(file, args, ...rest) {
  const child = spawn.call(this, file, args, ...rest);
  const id = `${process.pid}:${child.pid ?? Math.random()}`;
  emit({ op: 'spawn', file: String(file), args: Array.isArray(args) ? args.map(String) : [], id });
  child.once('close', () => emit({ op: 'close', id }));
  return child;
};
// `rm` as a subprocess: recorded with the paths it was given.
const isRm = (file) => file === 'rm' || String(file).endsWith('/rm');
for (const name of ['spawnSync', 'execFileSync']) {
  const orig = cp[name];
  cp[name] = function spied(file, args, ...rest) {
    if (isRm(file) && Array.isArray(args)) emit({ op: 'rm', args: args.map(String), paths: args.filter((a) => !a.startsWith('-')).map(asPath) });
    return orig.call(this, file, args, ...rest);
  };
}
syncBuiltinESMExports();

if (process.env.TEMPER_FS_SPY_LOG && ['temper-settings', 'temper-gates'].includes(path.basename(process.argv[1] ?? ''))) {
  const file = process.env.TEMPER_FS_SPY_LOG;
  sink = (r) => appendOrig(file, `${JSON.stringify(r)}\n`);
}

export const SPY_URL = import.meta.url;

export function startSpy() {
  const log = [];
  sink = (r) => log.push(r);
  return { log, stop: () => { sink = null; } };
}

export const readSpyLog = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

const under = (p, root) => p === root || p.startsWith(`${root}${path.sep}`);

// `shared`: the shared roots. `runParents`: folders whose children are run roots (run-homes/<project>, the
// land folder). `sandboxed(spawnRecord)`: whether a spawn starts a sandboxed run. Returns the violations.
export function check(log, { shared = [], runParents = [], sandboxed }) {
  const bad = [];
  const byPid = new Map();
  for (const r of log) {
    if (!byPid.has(r.pid)) byPid.set(r.pid, []);
    byPid.get(r.pid).push(r);
  }
  for (const records of byPid.values()) {
    const open = new Set();
    const seen = new Set();
    const handed = new Set();
    for (const r of records) {
      if (r.op === 'spawn') {
        if (sandboxed(r)) { open.add(r.id); for (const root of seen) handed.add(root); }
        continue;
      }
      if (r.op === 'close') { open.delete(r.id); continue; }
      for (const p of r.paths) {
        const s = shared.find((root) => under(p, root));
        if (s) {
          if (!(r.op === 'mkdirSync' && p === s)) bad.push(`${r.op} ${p}: inside ${s}, which a sandbox can write`);
          continue;
        }
        const parent = runParents.find((rp) => p.startsWith(`${rp}${path.sep}`));
        if (!parent) continue;
        const root = path.join(parent, path.relative(parent, p).split(path.sep)[0]);
        seen.add(root);
        if (TWO_PATHS.includes(r.op)) bad.push(`${r.op} ${p}: a ${r.op} in run root ${root}`);
        else if (open.size) bad.push(`${r.op} ${p}: while a sandbox runs`);
        else if (['mkdtempSync', 'mkdirSync', 'writeFileSync', 'appendFileSync'].includes(r.op)) {
          if (handed.has(root)) bad.push(`${r.op} ${p}: made or written after a sandbox had it`);
        } else if (r.op === 'rm') {
          if (p !== root || r.args.join(' ') !== `-rf -- ${root}`) bad.push(`rm ${r.args.join(' ')}: not \`rm -rf -- <run root>\``);
        } else if (r.op === 'unlinkSync') {
          if (p !== root) bad.push(`unlinkSync ${p}: inside run root ${root}`);
        } else bad.push(`${r.op} ${p}: a removal inside run root ${root} other than rm -rf of the root`);
      }
    }
  }
  return bad;
}
