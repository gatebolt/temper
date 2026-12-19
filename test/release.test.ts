import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDir } from './helpers/temp-dir.ts';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const MANIFESTS = ['package.json', '.claude-plugin/plugin.json'];
const temp = () => tempDir('temper-release-');

// The odd spacing and the second version stand for formatting a rewrite through JSON would lose or get wrong.
const pkgText = (v: string) =>
  `{\n  "name": "x",\n  "version":  "${v}",\n  "type": "module",\n  "files": [ "dist" ],\n  "z": { "version": "${v}" }\n}\n`;
const pluginText = (v: string) => `{ "name": "x", "version": "${v}" }`;

function project(version = '0.17.0', pluginVersion = version) {
  const dir = temp();
  mkdirSync(join(dir, 'scripts'));
  mkdirSync(join(dir, '.claude-plugin'));
  cpSync(join(ROOT, 'scripts', 'bump-version.ts'), join(dir, 'scripts', 'bump-version.ts'));
  writeFileSync(join(dir, MANIFESTS[0]), pkgText(version));
  writeFileSync(join(dir, MANIFESTS[1]), pluginText(pluginVersion));
  return dir;
}
const manifests = (dir: string) => MANIFESTS.map((f) => readFileSync(join(dir, f), 'utf8'));
const bump = (dir: string, ...args: string[]) =>
  spawnSync(process.execPath, [join(dir, 'scripts', 'bump-version.ts'), ...args], { encoding: 'utf8' });

for (const [kind, next] of [
  ['patch', '0.17.1'],
  ['minor', '0.18.0'],
  ['major', '1.0.0'],
]) {
  test(`a ${kind} bump changes only the version in both manifests`, () => {
    const dir = project();
    const r = bump(dir, kind);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, `${next}\n`, '']);
    assert.deepEqual(manifests(dir), [
      pkgText('0.17.0').replace('0.17.0', next),
      pluginText('0.17.0').replace('0.17.0', next),
    ]);
  });
}

test('a bump resets the numbers below it', () => {
  assert.equal(bump(project('1.9.9'), 'patch').stdout, '1.9.10\n');
  assert.equal(bump(project('1.9.9'), 'minor').stdout, '1.10.0\n');
  assert.equal(bump(project('1.9.9'), 'major').stdout, '2.0.0\n');
});

test('any other argument exits 2 and changes nothing', () => {
  for (const args of [[], ['0.18.0'], ['Patch'], ['patch', 'minor'], ['toString']]) {
    const dir = project();
    const r = bump(dir, ...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /^usage: /);
    assert.deepEqual(manifests(dir), [pkgText('0.17.0'), pluginText('0.17.0')]);
  }
});

test('a bump refuses manifests whose versions differ', () => {
  const dir = project('0.17.0', '0.16.9');
  const r = bump(dir, 'patch');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /package\.json is at 0\.17\.0 but \.claude-plugin\/plugin\.json is at 0\.16\.9/);
  assert.deepEqual(manifests(dir), [pkgText('0.17.0'), pluginText('0.16.9')]);
});

test('a bump refuses a version it can not raise', () => {
  const dir = project('0.17.0-beta.1');
  assert.equal(bump(dir, 'patch').status, 1);
  assert.deepEqual(manifests(dir), [pkgText('0.17.0-beta.1'), pluginText('0.17.0-beta.1')]);
});

test('a bump stops when the first version in a file is not its own', () => {
  const dir = project();
  const nested = '{ "a": { "version": "0.17.0" }, "version": "0.17.0" }';
  writeFileSync(join(dir, MANIFESTS[1]), nested);
  assert.equal(bump(dir, 'patch').status, 1);
  assert.deepEqual(manifests(dir), [pkgText('0.17.0'), nested]);
});

type Step = { name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string> } & {
  with?: Record<string, unknown>;
};
type Job = {
  'runs-on'?: string;
  needs?: string | string[];
  environment?: string;
  uses?: string;
  permissions?: Record<string, string>;
  env?: Record<string, string>;
  outputs?: Record<string, string>;
  steps?: Step[];
};
const yaml = createRequire(import.meta.url)('js-yaml');
const FILE = join(ROOT, '.github', 'workflows', 'release.yml');
const source = () => readFileSync(FILE, 'utf8');
const workflow = () =>
  yaml.load(source()) as {
    on: { workflow_dispatch: { inputs: { bump: Record<string, unknown> } } };
    permissions: Record<string, string>;
    jobs: Record<string, Job>;
  };
const steps = () => Object.values(workflow().jobs).flatMap((j) => j.steps ?? []);

test('the release runs only by hand, offering patch first', () => {
  const { on } = workflow();
  assert.deepEqual(Object.keys(on), ['workflow_dispatch']);
  const input = on.workflow_dispatch.inputs.bump;
  assert.deepEqual([input.type, input.options, input.default], ['choice', ['patch', 'minor', 'major'], 'patch']);
});

test('each job waits for the one before it: main only, CI, version, publish, release', () => {
  const { jobs } = workflow();
  assert.deepEqual(
    Object.entries(jobs).map(([name, j]) => [name, j.needs]),
    [
      ['main-only', undefined],
      ['ci', 'main-only'],
      ['version', 'ci'],
      ['publish', 'version'],
      ['release', ['version', 'publish']],
    ],
  );
  assert.equal(jobs.ci.uses, './.github/workflows/ci.yml');
  assert.equal(jobs['main-only'].steps?.[0].if, "github.ref != 'refs/heads/main'");
});

test('each job gets only the permissions it needs', () => {
  const { permissions, jobs } = workflow();
  assert.deepEqual(permissions, { contents: 'read' });
  assert.deepEqual(
    Object.entries(jobs).map(([name, j]) => [name, j.permissions]),
    [
      ['main-only', undefined],
      ['ci', undefined],
      ['version', { contents: 'write', 'pull-requests': 'write', actions: 'write' }],
      ['publish', { contents: 'read', 'id-token': 'write' }],
      ['release', { contents: 'write' }],
    ],
  );
  assert.equal(jobs.publish['runs-on'], 'ubuntu-latest');
});

test('only the publish job runs in the environment that npm trusts', () => {
  const { jobs } = workflow();
  assert.deepEqual(
    Object.entries(jobs).flatMap(([name, j]) => (j.environment === undefined ? [] : [[name, j.environment]])),
    [['publish', 'npm']],
  );
});

test('CI runs on pull requests, as the release waits for it on its version pull request', () => {
  const ci = yaml.load(readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'));
  assert.deepEqual(Object.keys(ci.on).sort(), ['pull_request', 'push', 'workflow_call']);
});

test('CI can only read the repository', () => {
  const ci = yaml.load(readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'));
  assert.deepEqual(ci.permissions, { contents: 'read' });
  for (const job of Object.values(ci.jobs as Record<string, Job>)) assert.equal(job.permissions, undefined);
});

test('no npm token is named', () => {
  assert.doesNotMatch(source(), /NODE_AUTH_TOKEN|NPM_TOKEN|_authToken|secrets\./i);
});

test('every action is pinned by commit, with its version beside it', () => {
  const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const uses = `${source()}\n${ci}`.split('\n').filter((l) => /\buses:/.test(l) && !l.includes('./.github/'));
  assert.ok(uses.length > 0);
  for (const line of uses) assert.match(line, /uses: [\w/-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
});

test('no script holds an expression', () => {
  for (const { run } of steps()) assert.doesNotMatch(run ?? '', /\$\{\{/);
});

test('the released commit is tested before it is published, tagged and released', () => {
  const { version, publish, release } = workflow().jobs;
  assert.deepEqual(Object.keys(version.outputs ?? {}).sort(), ['sha', 'version']);
  const list = publish.steps ?? [];
  assert.equal(list[0].with?.ref, '${{ needs.version.outputs.sha }}');
  assert.equal(list[0].with?.['persist-credentials'], false);
  const all = [...list, ...(release.steps ?? [])];
  const at = (text: string) => {
    const i = all.findIndex((s) => s.run?.includes(text));
    assert.ok(i >= 0, text);
    return i;
  };
  const order = [
    'pnpm install --frozen-lockfile',
    'pnpm build',
    'node --test test/package.test.ts',
    'npm publish --ignore-scripts',
    'git/refs"',
    'gh release create',
  ].map(at);
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  assert.equal(new Set(order).size, order.length);
});

// Stands in for GitHub: pull requests live in pr.json, and a squash merge is made in the bare repository itself.
const FAKE_GH = `#!${process.execPath}
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const S = process.env.FAKE_STATE, args = process.argv.slice(2), file = S + '/pr.json';
const git = (...a) => execFileSync('git', ['-C', S + '/origin.git', ...a], { encoding: 'utf8' }).trim();
const flag = (n) => args[args.indexOf(n) + 1];
const has = (n) => fs.existsSync(S + '/' + n);
const die = (m) => { console.error(m); process.exit(1); };
const pr = has('pr.json') ? JSON.parse(fs.readFileSync(file)) : null;
const runs = has('runs.json') ? JSON.parse(fs.readFileSync(S + '/runs.json')) : [];
const open = pr && pr.state === 'open';
const save = (p) => fs.writeFileSync(file, JSON.stringify(p));
const saveRuns = () => fs.writeFileSync(S + '/runs.json', JSON.stringify(runs));
// The fake finishes a run as soon as it is watched.
const finish = (run) => { run.status = 'completed'; run.conclusion = has('ci-fails') ? 'failure' : 'success'; saveRuns(); };
// GitHub shows a run it was just told to start again as it was, completed with its old conclusion, for a moment. Here
// that lasts one look, or for good with run-stuck.
const restart = (run) => { run.restarted = true; saveRuns(); };
const runOf = (id) => runs.find((r) => String(r.id) === id) || die('HTTP 404');
fs.appendFileSync(S + '/gh.log', args.join(' ') + '\\n');
const cmd = args.slice(0, 2).join(' ');
if (cmd === 'pr list') {
  if (open && pr.head === flag('--head')) console.log(pr.url);
} else if (cmd === 'pr create') {
  if (has('no-pr')) die('pull request create failed: GraphQL: GitHub Actions is not permitted to create or approve pull requests (createPullRequest)');
  if (open) die('a pull request for this branch already exists');
  save({ url: 'https://example.test/pull/1', state: 'open', head: flag('--head'), title: flag('--title') });
  // GitHub runs CI on the pull request, but holds a run the GITHUB_TOKEN caused until someone approves it.
  if (!has('no-pr-run')) {
    // A run someone approved by hand may still be under way.
    const [status, conclusion] = has('ci-running') ? ['in_progress', ''] : ['completed', has('approved') ? 'success' : 'action_required'];
    runs.push({ id: 500 + runs.length, event: 'pull_request', head: git('rev-parse', flag('--head')), status, conclusion });
    saveRuns();
  }
  console.log('https://example.test/pull/1');
} else if (cmd === 'pr close') {
  if (!open || args[2] !== pr.url) die('no such open pull request');
  save({ ...pr, state: 'closed' });
} else if (cmd === 'pr merge') {
  if (!open) die('not open');
  if (has('refuse-merge')) die('X Pull request #1 is not mergeable: the base branch policy prohibits the merge.');
  if (git('rev-parse', pr.head) !== flag('--match-head-commit')) die('head moved');
  if (has('race')) execFileSync(process.env.RACE, { stdio: 'ignore' });
  const tree = git('merge-tree', '--write-tree', 'main', pr.head);
  git('update-ref', 'refs/heads/main', git('-c', 'user.name=x', '-c', 'user.email=x@x', 'commit-tree', tree, '-p', 'main', '-m', flag('--subject')));
  save({ ...pr, state: 'merged' });
} else if (cmd === 'run list') {
  if (flag('--workflow') !== 'ci.yml' || flag('--event') !== 'pull_request') die('unexpected: gh ' + args.join(' '));
  // GitHub can take a moment to show a new run.
  if (has('pr-run-late') && !has('listed')) { fs.writeFileSync(S + '/listed', ''); process.exit(0); }
  const run = runs.filter((r) => r.head === flag('--commit')).pop();
  if (run) console.log([run.id, run.status, run.conclusion].join(' '));
} else if (args[0] === 'api' && args[3]?.startsWith('repos/gatebolt/temper/actions/runs/') && args[3].endsWith('/approve')) {
  if (args[2] !== 'POST') die('unexpected: gh ' + args.join(' '));
  if (has('approve-refused')) die('HTTP 403: Resource not accessible by integration');
  const run = runOf(args[3].split('/')[5]);
  if (run.conclusion !== 'action_required') die('HTTP 403: not waiting for approval');
  restart(run);
} else if (cmd === 'run rerun') {
  if (!args.includes('--failed')) die('unexpected: gh ' + args.join(' '));
  if (has('rerun-refused')) die('HTTP 403: Resource not accessible by integration');
  restart(runOf(args[2]));
} else if (cmd === 'run view') {
  if (flag('--json') !== 'status' || flag('--jq') !== '.status') die('unexpected: gh ' + args.join(' '));
  const run = runOf(args[2]);
  if (run.restarted && run.seen && !has('run-stuck')) Object.assign(run, { status: 'in_progress', conclusion: '', restarted: false });
  run.seen = run.restarted;
  saveRuns();
  console.log(run.status);
} else if (cmd === 'run watch') {
  const run = runOf(args[2]);
  if (run.status !== 'completed') finish(run);
  if (run.conclusion !== 'success') die('X ' + run.id + ' ' + run.conclusion);
} else if (cmd === 'release view') {
  if (!has('release')) die('release not found');
} else if (cmd === 'release create') {
  fs.writeFileSync(S + '/release', args.join(' '));
} else if (args[0] === 'api' && args[1].includes('/git/matching-refs/tags/')) {
  if (has('api-down')) die('HTTP 502');
  if (has('tag')) console.log('refs/tags/' + args[1].split('/tags/')[1]);
} else if (args[0] === 'api' && args[1].includes('/commits/tags/')) {
  console.log(fs.readFileSync(S + '/tag', 'utf8'));
} else if (args[0] === 'api' && args[1].endsWith('/git/refs')) {
  if (!args.includes('ref=refs/tags/v0.17.1')) die('wrong ref');
  fs.writeFileSync(S + '/tag', args.find((a) => a.startsWith('sha=')).slice(4));
} else die('unexpected: gh ' + args.join(' '));
`;
const FAKE_NPM = `#!${process.execPath}
const fs = require('node:fs');
const S = process.env.FAKE_STATE, args = process.argv.slice(2);
if (args[0] === 'view') {
  if (!fs.existsSync(S + '/npm')) { console.error('npm error code E404'); process.exit(1); }
  if (args[1] !== '@gatebolt/temper@0.17.1') process.exit(9);
  console.log(JSON.parse(fs.readFileSync(S + '/npm', 'utf8'))[args[2]] ?? '');
} else if (args[0] === 'publish') {
  if (fs.existsSync(S + '/npm')) { console.error('cannot publish over the previously published versions'); process.exit(1); }
  const gitHead = require('node:child_process').execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(S + '/npm', JSON.stringify({ version: '0.17.1', gitHead }));
} else process.exit(9);
`;

const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
};

function github() {
  const state = temp();
  const bin = join(state, 'bin');
  mkdirSync(bin);
  for (const [name, text] of [
    ['gh', FAKE_GH],
    ['npm', FAKE_NPM],
    // Waiting for GitHub takes no time here.
    ['sleep', '#!/bin/sh\n'],
  ]) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  const sh = (cwd: string, ...args: string[]) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const origin = join(state, 'origin.git');
  const dev = project();
  sh(dev, 'init', '-q', '-b', 'main');
  sh(dev, 'add', '.');
  sh(dev, 'commit', '-q', '-m', 'start');
  sh(state, 'clone', '-q', '--bare', dev, origin);
  sh(dev, 'remote', 'add', 'origin', origin);
  // The repository's ruleset blocks force pushes on every branch.
  sh(origin, 'config', 'receive.denyNonFastForwards', 'true');
  const hook = join(origin, 'hooks', 'update');
  mkdirSync(join(hook, '..'), { recursive: true });
  writeFileSync(
    hook,
    `#!/bin/sh
case "$1 $3" in refs/heads/release/*\\ 0000*) [ ! -e '${state}/refuse-delete' ]; exit;; esac
case "$1 $2" in refs/heads/release/*\\ 0000*) [ ! -e '${state}/refuse-push' ]; exit;; esac
`,
  );
  chmodSync(hook, 0o755);
  const tested = sh(dev, 'rev-parse', 'HEAD');
  let commits = 0;
  let clock = 1_800_000_000;

  const pushToMain = () => {
    sh(dev, 'pull', '-q', '--ff-only', 'origin', 'main');
    writeFileSync(join(dev, `other-${++commits}`), 'x');
    sh(dev, 'add', '.');
    sh(dev, 'commit', '-q', '-m', 'other work');
    sh(dev, 'push', '-q', 'origin', 'HEAD:main');
  };
  const race = join(state, 'race.sh');
  writeFileSync(
    race,
    `#!/bin/sh\ncd '${dev}' && echo x > raced && git add . && git commit -qm raced && git push -q origin HEAD:main\n`,
  );
  chmodSync(race, 0o755);

  // Runs a job's scripts the way a runner does: a fresh checkout of the commit, bash with -e, stopping at the first
  // failure. Each step's environment comes from the workflow, with its expressions filled in from `values`.
  const run = (name: string, sha: string, values: Record<string, string>) => {
    const job = workflow().jobs[name];
    const work = temp();
    sh(work, 'clone', '-q', origin, '.');
    sh(work, 'checkout', '-q', sha);
    const outputs: Record<string, string> = {};
    const fill = (env: Record<string, string> = {}) =>
      Object.fromEntries(
        Object.entries(env).map(([k, v]) => [
          k,
          String(v).replace(/\$\{\{ (.+?) \}\}/g, (_, e: string) => {
            const value = values[e] ?? outputs[e];
            assert.notEqual(value, undefined, `no value for ${e}`);
            return value;
          }),
        ]),
      );
    let log = '';
    let failed = '';
    for (const s of job.steps ?? []) {
      if (!s.run || /^(pnpm|node --test)/.test(s.run)) continue;
      const out = join(state, 'output');
      writeFileSync(out, '');
      const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', s.run], {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...GIT_ENV,
          // Each attempt is later than the last, so the same commit made again gets another sha, as on GitHub.
          GIT_COMMITTER_DATE: `${(clock += 60)} +0000`,
          PATH: [bin, join(process.execPath, '..'), process.env.PATH].join(delimiter),
          HOME: work,
          FAKE_STATE: state,
          RACE: race,
          GITHUB_SHA: tested,
          GITHUB_OUTPUT: out,
          GITHUB_REPOSITORY: 'gatebolt/temper',
          GITHUB_SERVER_URL: 'https://example.test',
          GITHUB_RUN_ID: '7',
          ...fill(job.env),
          ...fill(s.env),
        },
      });
      log += r.stdout + r.stderr;
      for (const line of readFileSync(out, 'utf8').split('\n').filter(Boolean)) {
        const [k, ...v] = line.split('=');
        outputs[`steps.${s.id}.outputs.${k}`] = v.join('=');
      }
      if (r.status !== 0) {
        failed = s.name ?? s.run;
        break;
      }
    }
    return { log, failed, outputs: failed ? {} : fill(job.outputs) };
  };
  const token = { 'github.token': 'fake' };
  return {
    state,
    tested,
    pushToMain,
    version: () => run('version', tested, { 'inputs.bump': 'patch', ...token }),
    publish: (sha: string) => {
      const values = {
        'needs.version.outputs.version': '0.17.1',
        'needs.version.outputs.sha': sha,
        'github.repository': 'gatebolt/temper',
        ...token,
      };
      const published = run('publish', sha, values);
      return published.failed ? published : run('release', sha, values);
    },
    origin: (...args: string[]) => sh(origin, ...args),
    branches: () => sh(origin, 'branch', '--format=%(refname:short)').split('\n'),
    gh: () => readFileSync(join(state, 'gh.log'), 'utf8'),
    set: (name: string, text = '') => writeFileSync(join(state, name), text),
    unset: (name: string) => rmSync(join(state, name)),
    has: (name: string) => existsSync(join(state, name)),
    pr: () => JSON.parse(readFileSync(join(state, 'pr.json'), 'utf8')),
    runs: (): { id: number; head: string }[] =>
      existsSync(join(state, 'runs.json')) ? JSON.parse(readFileSync(join(state, 'runs.json'), 'utf8')) : [],
  };
}
type Fake = ReturnType<typeof github>;

function assertReleased(g: Fake, r: ReturnType<Fake['version']>) {
  assert.equal(r.failed, '', r.log);
  assert.equal(r.outputs.version, '0.17.1');
  assert.equal(g.origin('rev-parse', `${r.outputs.sha}^1`), g.tested);
  assert.equal(g.origin('diff', '--name-only', g.tested, r.outputs.sha), '.claude-plugin/plugin.json\npackage.json');
  assert.equal(g.origin('show', `${r.outputs.sha}:package.json`), pkgText('0.17.0').replace('0.17.0', '0.17.1').trim());
  assert.deepEqual(g.branches(), ['main']);
}

test('the version reaches main through a pull request', () => {
  const g = github();
  assertReleased(g, g.version());
  assert.equal(g.pr().title, 'chore(release): v0.17.1');
  assert.equal(g.pr().head, 'release/v0.17.1');
  assert.equal(g.origin('log', '-1', '--format=%s', 'main'), 'chore(release): v0.17.1');
});

test('the version job approves CI on its pull request and merges once it passes', () => {
  const g = github();
  assertReleased(g, g.version());
  const log = g.gh();
  const approved = log.search(/^api --method POST repos\/gatebolt\/temper\/actions\/runs\/500\/approve$/m);
  assert.ok(approved >= 0, log);
  // GitHub can show the run as it was for a moment after the approval, so the job waits until it has started.
  const viewed = log.search(/^run view 500 /m);
  assert.ok(viewed > approved, log);
  assert.ok(log.search(/^run watch 500 /m) > viewed, log);
  assert.ok(log.search(/^pr merge/m) > log.search(/^run watch 500 /m), log);
  assert.doesNotMatch(log, /dispatches/);
  const merged = /^pr merge .*--match-head-commit (\w+)/m.exec(log)?.[1];
  assert.deepEqual(
    g.runs().map((x) => x.head),
    [merged],
  );
});

test('a CI run someone already approved and passed goes straight to the merge', () => {
  const g = github();
  g.set('approved');
  assertReleased(g, g.version());
  assert.doesNotMatch(g.gh(), /\/approve$|^run (watch|rerun)/m);
});

test('a CI run already under way is watched, not approved or re-run', () => {
  const g = github();
  g.set('ci-running');
  assertReleased(g, g.version());
  const log = g.gh();
  assert.doesNotMatch(log, /\/approve$|^run rerun/m);
  assert.match(log, /^run watch 500 /m);
});

test('a CI run that shows up late is still found', () => {
  const g = github();
  g.set('pr-run-late');
  assertReleased(g, g.version());
  assert.equal(g.gh().match(/^run list/gm)?.length, 2);
});

test('CI failing on the version pull request stops the release, and running again re-runs it', () => {
  const g = github();
  g.set('ci-fails');
  const r = g.version();
  assert.ok(r.failed);
  assert.match(r.log, /::error::.*CI failed.*https:\/\/example\.test\/gatebolt\/temper\/actions\/runs\/500/);
  assert.doesNotMatch(g.gh(), /^pr merge/m);
  assert.equal(g.pr().state, 'open');
  g.unset('ci-fails');
  assertReleased(g, g.version());
  assert.match(g.gh(), /^run rerun 500 --failed/m);
  assert.equal(g.runs().length, 1);
});

test('a CI run GitHub never shows starting again stops the release with a link to it', () => {
  const g = github();
  g.set('run-stuck');
  const r = g.version();
  assert.ok(r.failed);
  assert.match(r.log, /::error::.*https:\/\/example\.test\/gatebolt\/temper\/actions\/runs\/500.*Re-run failed jobs/);
  assert.doesNotMatch(g.gh(), /^run watch|^pr merge/m);
});

test('no CI run on the version pull request stops the release before the merge', () => {
  const g = github();
  g.set('no-pr-run');
  const r = g.version();
  assert.ok(r.failed);
  assert.match(r.log, /::error::.*No CI run.*https:\/\/example\.test\/pull\/1/);
  assert.doesNotMatch(g.gh(), /^run watch|^pr merge/m);
});

test('a refused approval says to approve the run by hand, and running again carries on', () => {
  const g = github();
  g.set('approve-refused');
  const r = g.version();
  assert.ok(r.failed);
  assert.match(r.log, /Resource not accessible/);
  assert.match(
    r.log,
    /::error::.*Approve https:\/\/example\.test\/gatebolt\/temper\/actions\/runs\/500 by hand.*Re-run failed jobs/,
  );
  assert.doesNotMatch(g.gh(), /^run watch|^pr merge/m);
  g.unset('approve-refused');
  assertReleased(g, g.version());
});

test('a refused re-run says to re-run CI by hand, and running again carries on', () => {
  const g = github();
  g.set('ci-fails');
  assert.ok(g.version().failed);
  g.unset('ci-fails');
  g.set('rerun-refused');
  const r = g.version();
  assert.ok(r.failed);
  assert.match(r.log, /Resource not accessible/);
  assert.match(
    r.log,
    /::error::.*refused to re-run.*Re-run https:\/\/example\.test\/gatebolt\/temper\/actions\/runs\/500 by hand.*Re-run failed jobs/,
  );
  g.unset('rerun-refused');
  assertReleased(g, g.version());
});

test('a version job run again after it merged gives the same commit', () => {
  const g = github();
  const first = g.version();
  g.pushToMain();
  const again = g.version();
  assertReleased(g, again);
  assert.equal(again.outputs.sha, first.outputs.sha);
  assert.equal(g.gh().match(/^pr merge/gm)?.length, 1);
});

test('main moving after CI stops the release before a pull request is made', () => {
  const g = github();
  g.pushToMain();
  const r = g.version();
  assert.ok(r.failed);
  assert.match(r.log, /::error::.*main has changed.*Run workflow/);
  assert.deepEqual(g.branches(), ['main']);
});

test('main moving while the pull request merges stops the release', () => {
  const g = github();
  g.set('race');
  const r = g.version();
  assert.ok(r.failed);
  assert.match(r.log, /::error::.*main has changed/);
  assert.deepEqual(g.branches(), ['main']);
});

test('a refused pull request names the setting, and running again carries on', () => {
  const g = github();
  g.set('no-pr');
  const r = g.version();
  assert.ok(r.failed);
  assert.match(r.log, /::error::.*Allow GitHub Actions to create and approve pull requests/);
  assert.match(r.log, /not permitted to create/);
  g.unset('no-pr');
  assertReleased(g, g.version());
});

test('a refused merge says to merge by hand, and running again then carries on', () => {
  const g = github();
  g.set('refuse-merge');
  const r = g.version();
  assert.ok(r.failed);
  assert.match(r.log, /::error::.*https:\/\/example\.test\/pull\/1.*merge it by hand.*[Rr]e-run failed jobs/);
  assert.doesNotMatch(r.log, /approve/);
  const head = g.origin('rev-parse', 'release/v0.17.1');

  const still = g.version();
  assert.ok(still.failed);
  assert.equal(g.origin('rev-parse', 'release/v0.17.1'), head, 'the approved commit must stay');
  assert.equal(g.gh().match(/^pr create/gm)?.length, 1);
  assert.equal(g.gh().match(/\/approve$/gm)?.length, 1, 'CI passed on this commit already');

  // By hand, as a merge commit: the ruleset allows any method.
  const tree = g.origin('rev-parse', `${head}^{tree}`);
  const merge = g.origin('commit-tree', tree, '-p', 'main', '-p', head, '-m', 'Merge pull request #1');
  g.origin('update-ref', 'refs/heads/main', merge);
  assertReleased(g, g.version());
});

// A release branch from before main moved on to the commit under test.
function stale(openPr: boolean) {
  const g = github();
  const old = g.origin('commit-tree', `${g.tested}^{tree}`, '-m', 'an older main');
  const head = g.origin('commit-tree', `${g.tested}^{tree}`, '-p', old, '-m', 'stale');
  g.origin('update-ref', 'refs/heads/release/v0.17.1', head);
  if (openPr) {
    g.set('pr.json', JSON.stringify({ url: 'https://example.test/pull/0', state: 'open', head: 'release/v0.17.1' }));
  }
  return g;
}

test('a stale branch with an open pull request gets a new branch and pull request', () => {
  const g = stale(true);
  assertReleased(g, g.version());
  assert.match(g.gh(), /^pr close https:\/\/example\.test\/pull\/0/m);
  assert.equal(g.pr().url, 'https://example.test/pull/1');
});

test('a stale branch with no pull request gets a new branch and pull request', () => {
  const g = stale(false);
  assertReleased(g, g.version());
  assert.doesNotMatch(g.gh(), /^pr close/m);
});

for (const [stopped, flag] of [
  ['closing the stale pull request', 'refuse-delete'],
  ['deleting the stale branch', 'refuse-push'],
  ['pushing the new branch', 'no-pr'],
]) {
  test(`an attempt that stopped after ${stopped} is carried on`, () => {
    const g = stale(true);
    g.set(flag);
    assert.ok(g.version().failed);
    assert.equal(g.pr().state, 'closed');
    g.unset(flag);
    assertReleased(g, g.version());
    assert.equal(g.gh().match(/^pr close/gm)?.length, 1);
  });
}

test('publishing, then publishing again, does each step once', () => {
  const g = github();
  const sha = g.version().outputs.sha;
  assert.equal(g.publish(sha).failed, '');
  assert.deepEqual(JSON.parse(readFileSync(join(g.state, 'npm'), 'utf8')), { version: '0.17.1', gitHead: sha });
  assert.equal(readFileSync(join(g.state, 'tag'), 'utf8'), sha);
  assert.match(readFileSync(join(g.state, 'release'), 'utf8'), /^release create v0\.17\.1 .*--verify-tag/);
  const again = g.publish(sha);
  assert.equal(again.failed, '', again.log);
  assert.equal(g.gh().match(/^release create/gm)?.length, 1);
  assert.equal(g.gh().match(/\/git\/refs /g)?.length, 1);
});

test('a tag on another commit stops the release before npm gets it', () => {
  const g = github();
  const sha = g.version().outputs.sha;
  g.set('tag', g.tested);
  const r = g.publish(sha);
  assert.ok(r.failed);
  assert.match(r.log, /::error::.*v0\.17\.1.*another commit/);
  assert.equal(g.has('npm'), false);
});

test('a GitHub that does not answer is not taken for a missing tag', () => {
  const g = github();
  const sha = g.version().outputs.sha;
  g.set('api-down');
  assert.ok(g.publish(sha).failed);
  assert.equal(g.has('npm'), false);
});

test('a publish whose tag was never made is finished', () => {
  const g = github();
  const sha = g.version().outputs.sha;
  g.set('npm', JSON.stringify({ version: '0.17.1', gitHead: sha }));
  const r = g.publish(sha);
  assert.equal(r.failed, '', r.log);
  assert.equal(readFileSync(join(g.state, 'tag'), 'utf8'), sha);
  assert.ok(g.has('release'));
});

for (const [what, gitHead] of [
  ['from another commit', 'f'.repeat(40)],
  ['from no known commit', undefined],
]) {
  test(`a version npm has ${what} is not taken for this release`, () => {
    const g = github();
    const sha = g.version().outputs.sha;
    g.set('npm', JSON.stringify({ version: '0.17.1', gitHead }));
    const r = g.publish(sha);
    assert.ok(r.failed);
    assert.match(r.log, /::error::.*npm already has 0\.17\.1.*Run workflow/);
    assert.equal(g.has('tag'), false);
    assert.equal(g.has('release'), false);
  });
}
