import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
// @ts-expect-error plain JavaScript
import { fakeBin } from './helpers/fake-bin.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (...path: string[]) => readFileSync(join(ROOT, ...path), 'utf8');

type Step = { name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, unknown> };
type Job = { if?: string | boolean; env?: Record<string, string>; steps: Step[] };
const yaml = createRequire(import.meta.url)('js-yaml');
const workflow = () =>
  yaml.load(read('.github', 'workflows', 'evals.yml')) as {
    on: { workflow_dispatch: unknown };
    concurrency: Record<string, string | boolean>;
    env?: Record<string, string>;
    jobs: { evals: Job };
  };
const job = () => workflow().jobs.evals;
const scripts = () =>
  job()
    .steps.map((s) => s.run ?? '')
    .join('\n');
const stepNamed = (name: string) => {
  const step = job().steps.find((s) => s.name === name);
  assert.ok(step, name);
  return step;
};

test('the workflow is disabled: only a person can start it, and then its job never runs', () => {
  assert.deepEqual(Object.keys(workflow().on), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(workflow().jobs), ['evals']);
  assert.equal(job().if, false);
});

test('the workflow says first that it is disabled, and points to the local command', () => {
  const opening = read('.github', 'workflows', 'evals.yml').split('\nname:')[0];
  assert.match(opening, /^# DISABLED/);
  assert.match(opening, /pnpm evals/);
});

test('CI and releases do not wait for the evals', () => {
  for (const file of ['ci.yml', 'release.yml']) {
    assert.doesNotMatch(read('.github', 'workflows', file), /evals\.yml/, file);
  }
});

test('only a newer run of the same pull request cancels a run, and no other run waits for another', () => {
  assert.deepEqual(workflow().concurrency, {
    group: "evals-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}",
    'cancel-in-progress': true,
  });
});

test('only the steps that need the key have it', () => {
  assert.deepEqual(
    job()
      .steps.filter((s) => s.env?.ANTHROPIC_API_KEY !== undefined)
      .map((s) => s.name),
    ['Run the evals', 'Delete results that hold the key'],
  );
  assert.equal(workflow().env?.ANTHROPIC_API_KEY, undefined);
  assert.equal(job().env?.ANTHROPIC_API_KEY, undefined);
});

test('the evals work outside /tmp, where the sandbox lets agents write no files', () => {
  assert.equal(stepNamed('Run the evals').env?.TMPDIR, '${{ runner.temp }}');
});

test('the sandbox is checked before the evals run', () => {
  const { steps } = job();
  const at = (name: string) => steps.findIndex((s) => s.name === name);
  assert.ok(at('Check the sandbox starts') >= 0);
  assert.ok(at('Check the sandbox starts') < at('Run the evals'));
});

test('the workflow installs every plugin temper depends on', () => {
  const { dependencies } = JSON.parse(read('.claude-plugin', 'plugin.json'));
  for (const { name, marketplace } of dependencies) {
    assert.ok(scripts().includes(`claude plugin install ${name}@${marketplace}`), name);
  }
});

test('the workflow pins the marketplaces the README pins', () => {
  const pinned = read('README.md').match(/claude plugin marketplace add [\w./-]+@[0-9a-f]{40}/g) ?? [];
  assert.ok(pinned.length > 0);
  for (const command of pinned) assert.ok(scripts().includes(command), command);
});

test('every run keeps the log of each session, before the results are searched for the key', () => {
  assert.match(stepNamed('Run the evals').run!, / --keep-temp( |$)/m);
  const keepLogs = stepNamed("Keep the sessions' logs");
  assert.equal(keepLogs.if, 'always()');
  const names = job().steps.map(({ name }) => name);
  assert.ok(names.indexOf(keepLogs.name) < names.indexOf('Delete results that hold the key'));

  const keep = (sessions: string[]) => {
    const [runnerTemp, results] = [tempDir('evals-runner-'), tempDir('evals-results-')];
    for (const session of sessions) {
      mkdirSync(join(runnerTemp, session, 'out'), { recursive: true });
      writeFileSync(join(runnerTemp, session, 'out', 'trace.jsonl'), session);
    }
    const run = spawnSync('bash', ['-e', '-c', keepLogs.run!], {
      env: { ...process.env, RUNNER_TEMP: runnerTemp, RESULTS: results },
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    return readdirSync(join(results, 'logs'));
  };
  assert.deepEqual(keep(['claude-eval-a', 'claude-eval-b']), ['claude-eval-a.jsonl', 'claude-eval-b.jsonl']);
  assert.deepEqual(keep([]), []);
});

test('a role runs only when an eval in the assembled folder matches the pattern and is its own', () => {
  const runnerTemp = tempDir('evals-runner-');
  const engineerCase = join(runnerTemp, 'temper', 'evals', 'engineer-build');
  mkdirSync(engineerCase, { recursive: true });
  writeFileSync(join(engineerCase, 'prompt.md'), 'tags: [engineer]\n');
  const bin = tempDir('bin-');
  fakeBin(bin, 'claude', '#!/bin/sh\necho started\n');
  const PATH = `${bin}${delimiter}${process.env.PATH}`;
  const evalsOf = (ROLE: string, CASE: string) =>
    spawnSync('bash', ['-e', '-c', stepNamed('Run the evals').run!], {
      env: { ...process.env, PATH, RUNNER_TEMP: runnerTemp, RESULTS: runnerTemp, ROLE, CASE },
      cwd: ROOT,
      encoding: 'utf8',
    }).stdout;
  assert.equal(evalsOf('engineer', 'engineer-*'), 'started\n');
  assert.equal(evalsOf('qa', '*'), 'No qa eval matches *.\n');
});

test('results that hold the key are deleted', () => {
  const key = 'sk-ant-made-up';
  const script = stepNamed('Delete results that hold the key').run ?? '';
  const clean = (results: string, apiKey = key) =>
    spawnSync('bash', ['-e', '-c', script], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, RESULTS: results, ANTHROPIC_API_KEY: apiKey },
    });
  const resultsHolding = (text: string) => {
    const results = tempDir('temper-evals-');
    writeFileSync(join(results, 'trace.txt'), `${text}\n`);
    return results;
  };

  const leaked = resultsHolding(`ANTHROPIC_API_KEY=${key}`);
  const refused = clean(leaked);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /^::error::.*key/);
  assert.equal(existsSync(leaked), false);

  const safe = resultsHolding('all passed');
  assert.equal(clean(safe).status, 0);
  assert.equal(existsSync(safe), true);

  const unkeyed = clean(safe, '');
  assert.deepEqual([unkeyed.status, unkeyed.stdout, unkeyed.stderr], [0, '', '']);
  assert.equal(existsSync(safe), true);

  const never = clean(join(safe, 'never-written'));
  assert.deepEqual([never.status, never.stdout, never.stderr], [0, '', '']);
});

test('the results are uploaded only after the key check passed', () => {
  const check = stepNamed('Delete results that hold the key');
  const upload = job().steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(check.id);
  assert.equal(upload?.if, `always() && steps.${check.id}.outcome == 'success'`);
});
