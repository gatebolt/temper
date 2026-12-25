import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
// @ts-expect-error plain JavaScript
import { fakeBin } from './helpers/fake-bin.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const yaml = createRequire(import.meta.url)('js-yaml');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'scripts', 'run-evals.ts');
const IDS = [
  'mattpocock-skills@claude-plugins-official',
  'superpowers@claude-plugins-official',
  'plain-english-content@openhands-extensions',
  'avoid-ai-writing@claude-code-workflows',
];
const SUBSCRIPTION = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' };
const EXIT_AT_ONCE = 'exit 0';
const OLD_NODE = `data:text/javascript,Object.defineProperty(process, 'versions', { value: { node: '22.21.0' } })`;

type Setup = { ids?: string[]; login?: object; ending?: string; path?: string; nodeOptions?: string[] };

// npm's compile cache would leave files in the TMPDIR the tests look into.
function fakeClaude(records: string, ending: string): string {
  return `#!/bin/sh
cd "${records}"
case "$*" in
  "plugin list --json") cat plugins.json ;;
  "auth status") env > auth-env; cat login.json ;;
  "plugin eval "*)
    printf '%s\\n' "$@" > arguments
    env > eval-env
    export NODE_DISABLE_COMPILE_CACHE=1
    for tool in git node npm; do command -v $tool; done > tool-paths
    for tool in git node npm; do $tool --version; done > tool-versions
    ${ending} ;;
  *) exit 9 ;;
esac
`;
}

function setUp({ ids = IDS, login = SUBSCRIPTION, ending = EXIT_AT_ONCE, path }: Setup = {}) {
  const records = tempDir('records-');
  const temporary = tempDir('run-evals-');
  const home = tempDir('home-');
  const plugins = ids.map((id) => ({ id, version: '1.0.0', installPath: tempDir('plugin-') }));
  writeFileSync(join(records, 'plugins.json'), JSON.stringify(plugins));
  writeFileSync(join(records, 'login.json'), JSON.stringify(login));
  const bin = join(home, 'bin');
  fakeBin(bin, 'claude', fakeClaude(records, ending));
  const env = {
    ...process.env,
    HOME: home,
    TMPDIR: temporary,
    PATH: path ?? `${bin}${delimiter}${process.env.PATH}`,
    ANTHROPIC_API_KEY: 'made-up-key',
    ANTHROPIC_AUTH_TOKEN: 'made-up-token',
  };
  return { records, temporary, home, env };
}

function runEvals(args: string[] = [], setup: Setup = {}) {
  const { records, temporary, home, env } = setUp(setup);
  const command = [...(setup.nodeOptions ?? []), SCRIPT, ...args];
  const { status, stdout, stderr } = spawnSync(process.execPath, command, { encoding: 'utf8', env });
  const recorded = (file: string) => readFileSync(join(records, file), 'utf8').trimEnd().split('\n');
  const evalStarted = existsSync(join(records, 'arguments'));
  return { status, stdout, stderr, temporary, home, recorded, evalStarted };
}

function evalArguments(args: string[]): string[] {
  const { status, stderr, recorded } = runEvals(args);
  assert.equal(status, 0, stderr);
  return recorded('arguments');
}

function valuesOf(option: string, args: string[]): string[] {
  assert.ok(args.includes(option), option);
  const after = args.slice(args.indexOf(option) + 1);
  const end = after.findIndex((arg) => arg.startsWith('--'));
  return end === -1 ? after : after.slice(0, end);
}

function workflowTools(): string[] {
  const { jobs } = yaml.load(readFileSync(join(ROOT, '.github', 'workflows', 'evals.yml'), 'utf8'));
  const { run } = jobs.evals.steps.find(({ name }: { name?: string }) => name === 'Run the evals');
  const [, list] = /--allow-tools ([\s\S]*?) \\\n\s*--/.exec(run)!;
  return [...list.matchAll(/"([^"]+)"|([\w]+)/g)].map(([, quoted, plain]) => quoted ?? plain);
}

function evalPath(recorded: (file: string) => string[]): string[] {
  const entry = recorded('eval-env').find((line) => line.startsWith('PATH='));
  return entry!.slice('PATH='.length).split(delimiter);
}

async function waitForText(file: string): Promise<string> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const text = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
    if (text) return text;
    await sleep(50);
  }
  throw new Error(`${file} was never written`);
}

const defaultRun = runEvals();

test('every eval runs by default', () => {
  assert.equal(defaultRun.status, 0, defaultRun.stderr);
  assert.deepEqual(valuesOf('--case', defaultRun.recorded('arguments')), ['*']);
});

test('a pattern and any options after it are passed on', () => {
  const args = evalArguments(['engineer-*', '--runs', '1']);
  assert.deepEqual(valuesOf('--case', args), ['engineer-*']);
  assert.deepEqual(args.slice(-2), ['--runs', '1']);
});

test('an option in place of the pattern runs every eval', () => {
  const args = evalArguments(['--runs', '1']);
  assert.deepEqual(valuesOf('--case', args), ['*']);
  assert.deepEqual(args.slice(-2), ['--runs', '1']);
});

test('the sandbox stays on and nothing is published', () => {
  const args = defaultRun.recorded('arguments');
  for (const option of ['--no-publish', '--scaffold', '--trust-plugin']) assert.ok(args.includes(option), option);
  assert.deepEqual(valuesOf('--ablation', args), ['none']);
  assert.deepEqual(valuesOf('--concurrency', args), ['8']);
});

test('the evals get the tools the workflow grants', () => {
  const granted = workflowTools();
  assert.ok(granted.includes('WebFetch(domain:nodejs.org)'));
  assert.deepEqual(valuesOf('--allow-tools', defaultRun.recorded('arguments')), granted);
});

test('no API key reaches claude', () => {
  const { recorded } = defaultRun;
  for (const file of ['auth-env', 'eval-env']) {
    const names = recorded(file).map((line) => line.split('=')[0]);
    for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) assert.ok(!names.includes(key), `${key}: ${file}`);
  }
});

test('git, node and npm work on the PATH the evals get', () => {
  const { recorded, temporary } = defaultRun;
  const paths = recorded('tool-paths');
  assert.equal(paths.length, 3);
  for (const path of paths) assert.ok(path.startsWith(`${temporary}/`), path);
  const [git, node, npm] = recorded('tool-versions');
  assert.match(git, /^git version \d/);
  assert.equal(node, process.version);
  assert.match(npm, /^\d+\.\d+/);
});

test("no folder on that PATH is in the user's home", () => {
  const { recorded, home } = defaultRun;
  assert.deepEqual(
    evalPath(recorded).filter((folder) => folder.startsWith(home)),
    [],
  );
});

test('on an old Node no eval starts and the way to a newer one is named', () => {
  const { status, stderr, evalStarted } = runEvals([], { nodeOptions: ['--import', OLD_NODE] });
  assert.equal(status, 1);
  assert.match(stderr, /22\.21\.0/);
  assert.match(stderr, /fnm use/);
  assert.equal(evalStarted, false);
});

test('without Claude Code on the PATH it says so and no eval starts', () => {
  const { status, stderr, evalStarted } = runEvals([], { path: tempDir('empty-path-') });
  assert.equal(status, 1);
  assert.match(stderr, /Claude Code is not installed/);
  assert.equal(evalStarted, false);
});

test('without a subscription login no eval starts', () => {
  const { status, stderr, evalStarted } = runEvals([], { login: { ...SUBSCRIPTION, authMethod: 'api_key' } });
  assert.equal(status, 1);
  assert.match(stderr, /claude auth login/);
  assert.equal(evalStarted, false);
});

test('a plugin that is not installed is named and no eval starts', () => {
  const [missing, ...ids] = IDS;
  const { status, stderr, evalStarted } = runEvals([], { ids });
  assert.equal(status, 1);
  assert.ok(stderr.includes(missing), stderr);
  assert.equal(evalStarted, false);
});

test("the exit status is the eval's own and the temporary folder goes", () => {
  for (const expected of [0, 1, 2]) {
    const { status, stderr, temporary, evalStarted } = runEvals([], { ending: `exit ${expected}` });
    assert.equal(evalStarted, true, stderr);
    assert.equal(status, expected, stderr);
    assert.deepEqual(readdirSync(temporary), []);
  }
});

test('the last line names the results folder when the evals wrote one', () => {
  const writeResults = 'while [ "$1" != --output-dir ]; do shift; done; mkdir -p "$2"';
  const { stdout, recorded } = runEvals([], { ending: writeResults });
  const [results] = valuesOf('--output-dir', recorded('arguments'));
  rmSync(results, { recursive: true });
  assert.equal(stdout.trimEnd().split('\n').at(-1), `Results: ${results}`);
});

test('no results folder is named when the evals wrote none', () => {
  assert.equal(defaultRun.status, 0, defaultRun.stderr);
  assert.doesNotMatch(defaultRun.stdout, /Results:/);
});

const INTERRUPTS = [
  ['Ctrl-C', 'SIGINT'],
  ['closing the terminal', 'SIGHUP'],
] as const;

for (const [action, signal] of INTERRUPTS) {
  test(`${action} stops the evals and removes the temporary folder`, async () => {
    const { records, temporary, env } = setUp({ ending: 'echo $$ > pid; exec sleep 30' });
    const command = spawn(process.execPath, [SCRIPT], { env, stdio: 'ignore' });
    const exited = once(command, 'exit');
    const pid = Number(await waitForText(join(records, 'pid')));
    command.kill(signal);
    const [status] = await exited;
    assert.ok(status > 0, `exit status ${status}`);
    assert.deepEqual(readdirSync(temporary), []);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  });
}
