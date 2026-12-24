import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loginProblem, nodeProblem } from './eval-checks.ts';
import { addTools } from './eval-tools.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const API_KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
const SYSTEM_FOLDERS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const EVAL_OPTIONS = [
  '--trust-plugin',
  '--scaffold',
  '--no-publish',
  '--ablation',
  'none',
  '--concurrency',
  '8',
  '--allow-tools',
  'Bash',
  'Write',
  'Edit',
  'WebFetch',
  'WebSearch',
  'WebFetch(domain:nodejs.org)',
  'WebFetch(domain:raw.githubusercontent.com)',
];

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function requiredNode(): string {
  return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).engines.node;
}

function findClaude(): string {
  const folders = (process.env.PATH ?? '').split(delimiter);
  const claude = folders.map((folder) => join(folder, 'claude')).find((file) => existsSync(file));
  return claude ? realpathSync(claude) : fail('Claude Code is not installed: there is no `claude` on the PATH.');
}

function readArguments([first, ...rest]: string[]): { pattern: string; options: string[] } {
  if (first === undefined) return { pattern: '*', options: [] };
  if (first.startsWith('-')) return { pattern: '*', options: [first, ...rest] };
  return { pattern: first, options: rest };
}

function buildEvalFolder(folder: string): boolean {
  const script = join(ROOT, 'scripts', 'eval-folder.ts');
  return spawnSync(process.execPath, [script, folder], { stdio: 'inherit' }).status === 0;
}

function startEvals(claude: string, folder: string, results: string): ChildProcess {
  const { pattern, options } = readArguments(process.argv.slice(2));
  const args = [...EVAL_OPTIONS, '--case', pattern, '--output-dir', results, ...options];
  // The sandbox can't read the user's home, and looking up a program stops at the first folder it can't read.
  const PATH = [addTools(folder), ...SYSTEM_FOLDERS].join(delimiter);
  return spawn(claude, ['plugin', 'eval', folder, ...args], { stdio: 'inherit', env: { ...process.env, PATH } });
}

function exitStatus(child: ChildProcess): Promise<number> {
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

async function runEvals(claude: string): Promise<number> {
  let evals: ChildProcess | undefined;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => evals?.kill(signal));
  const temporary = mkdtempSync(join(tmpdir(), 'temper-evals-'));
  try {
    const folder = join(temporary, 'temper');
    if (!buildEvalFolder(folder)) return 1;
    const results = join(ROOT, 'evals', 'results', new Date().toISOString().replaceAll(':', '-'));
    evals = startEvals(claude, folder, results);
    const status = await exitStatus(evals);
    if (existsSync(results)) console.log(`Results: ${results}`);
    return status;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

const oldNode = nodeProblem(process.versions.node, requiredNode());
if (oldNode) fail(oldNode);

for (const key of API_KEYS) delete process.env[key];
const claude = findClaude();
const noLogin = loginProblem(spawnSync(claude, ['auth', 'status'], { encoding: 'utf8' }).stdout ?? '');
if (noLogin) fail(noLogin);

process.exitCode = await runEvals(claude);
