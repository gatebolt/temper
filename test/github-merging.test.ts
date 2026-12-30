import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { changesClaudeLoads } from '../lib/githost/claude-files.ts';
import { githubHost } from '../lib/githost/github.ts';
import { HostError } from '../lib/githost/host-error.ts';
import { mergeRefusal } from '../lib/githost/merging.ts';
import { bringsIn, hasTwoParents } from '../lib/githost/mirror.ts';
// @ts-expect-error plain JavaScript
import { cardRepo, git } from './helpers/card-repo.mjs';
// @ts-expect-error plain JavaScript
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const PROJECT = 'project/KAN-1-ship-it';
const HEAD = 'a'.repeat(40);
const WANTED = {
  base: PROJECT,
  headSha: HEAD,
  title: 'feat(KAN-3): add thing',
  body: 'Adds it.\n\nTemper-Card: KAN-3\n',
  how: 'squash',
} as const;

test('it refuses every base but a project branch', () => {
  assert.equal(mergeRefusal(PROJECT, 'main'), null);
  for (const base of ['main', 'develop', 'feat/KAN-2-x', 'project/', 'refs/heads/main', ''])
    assert.match(mergeRefusal(base, 'main')!, /only into a project branch/);
  assert.match(mergeRefusal(PROJECT, PROJECT)!, /default branch/);
});

function pullRequest(state: Record<string, unknown> = {}, pr: Record<string, unknown> = {}) {
  const dir = tempDir('temper-merging-');
  const stateFile = join(dir, 'gh.json');
  const open = { number: 7, head: 'feat/KAN-3-x', base: PROJECT, state: 'OPEN', headSha: HEAD };
  const gh = fakeGh(join(dir, 'bin'), stateFile, { prs: [{ ...open, ...pr }], ...state });
  const host = githubHost({ repo: 'o/app', gh, mirror: join(dir, 'mirror.git'), env: fakeGhEnv(stateFile) });
  const calls = (): string[][] => {
    const log = `${stateFile}.calls`;
    return existsSync(log)
      ? readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : [];
  };
  return {
    host,
    calls,
    merges: () => calls().filter((argv) => argv.includes('PUT')).length,
    merged: () => JSON.parse(readFileSync(stateFile, 'utf8')).prs[0],
    isMerged: () => JSON.parse(readFileSync(stateFile, 'utf8')).prs[0].state === 'MERGED',
  };
}

test('the base is asked of GitHub just before the merge, and nothing in between', () => {
  const t = pullRequest();
  assert.equal(t.host.mergePr(7, WANTED), 'merged');
  assert.equal(t.isMerged(), true);
  const [base, merge] = t.calls().slice(-2);
  assert.deepEqual(base, ['api', 'repos/o/app/pulls/7', '--jq', '.base.ref']);
  assert.deepEqual([merge[1], merge.includes('PUT')], ['repos/o/app/pulls/7/merge', true]);
});

for (const [what, base, why] of [
  ['main', 'main', /never merges into the default branch, main/],
  ['a branch that is no project branch', 'develop', /only into a project branch, not into develop/],
  [
    'another project branch',
    'project/KAN-9-other',
    /goes into project\/KAN-9-other now, not into project\/KAN-1-ship-it/,
  ],
] as const) {
  test(`a pull request whose base the user changed to ${what} is not merged`, () => {
    const t = pullRequest({}, { base });
    const answer = t.host.mergePr(7, WANTED);
    assert.ok(typeof answer === 'object', String(answer));
    assert.match(answer.refused, why);
    assert.deepEqual([t.merges(), t.isMerged()], [0, false]);
  });
}

test('a project branch that is the default branch of the repo is not merged into', () => {
  const t = pullRequest({ defaultBranch: PROJECT });
  const answer = t.host.mergePr(7, WANTED);
  assert.ok(typeof answer === 'object', String(answer));
  assert.match(answer.refused, /never merges into the default branch/);
  assert.equal(t.merges(), 0);
});

test('nothing is merged when GitHub does not say what the base is', () => {
  const t = pullRequest({}, { base: '' });
  assert.ok(typeof t.host.mergePr(7, WANTED) === 'object');
  assert.equal(t.merges(), 0);
});

test('a head that moved since the checks were read is not merged now', () => {
  const t = pullRequest({}, { headSha: 'b'.repeat(40) });
  assert.equal(t.host.mergePr(7, WANTED), 'not-now');
  assert.equal(t.isMerged(), false);
});

test('it is squashed, or merged with a merge commit, as is asked', () => {
  for (const how of ['squash', 'merge'] as const) {
    const t = pullRequest();
    assert.equal(t.host.mergePr(7, { ...WANTED, how }), 'merged');
    assert.equal(t.merged().how, how);
  }
});

test('a base that moved while GitHub merged is not merged now', () => {
  const message = 'Base branch was modified. Review and try the merge again.';
  assert.equal(pullRequest({ mergeSays: { status: 405, message } }).host.mergePr(7, WANTED), 'not-now');
});

for (const [status, message, kind] of [
  [405, 'At least 1 approving review is required by reviewers with write access.', 'refused'],
  [403, 'Resource not accessible by personal access token', 'refused'],
  [422, 'Squash merges are not allowed on this repository.', 'refused'],
  [502, 'Server Error', 'transient'],
] as const) {
  test(`GitHub's ${status} to a merge is ${kind}, in its own words`, () => {
    const t = pullRequest({ mergeSays: { status, message } });
    assert.throws(
      () => t.host.mergePr(7, WANTED),
      (err) => err instanceof HostError && err.kind === kind && err.message.includes(message),
    );
  });
}

test('a pull request gets another base, and keeps its text', () => {
  const t = pullRequest({}, { title: 'a title' });
  t.host.retarget(7, 'main');
  assert.equal(t.host.prBase(7), 'main');
  assert.deepEqual(t.calls()[0].slice(0, 4), ['api', 'repos/o/app/pulls/7', '--method', 'PATCH']);
});

describe('what Claude Code loads', () => {
  function branches(change: (seed: string) => void) {
    const { host, clone } = cardRepo({ files: { 'README.md': '# a repo\n', '.claude/temper.md': '- Gates: true\n' } });
    git(clone, 'checkout', '-q', '-b', PROJECT);
    git(clone, 'push', '-q', 'origin', PROJECT);
    git(clone, 'checkout', '-q', '-b', 'feat/KAN-3-x');
    change(clone);
    git(clone, 'add', '-A', '-f');
    git(clone, 'commit', '-q', '-m', 'work');
    git(clone, 'push', '-q', 'origin', 'feat/KAN-3-x');
    host.fetch();
    return changesClaudeLoads(host, PROJECT, 'feat/KAN-3-x', 'main');
  }
  const put = (seed: string, file: string, text = '{}\n') => {
    mkdirSync(dirname(join(seed, file)), { recursive: true });
    writeFileSync(join(seed, file), text);
  };

  for (const file of ['.claude/settings.json', 'sub/.mcp.json', 'sub/.claude/temper.md', '.Claude/skills/x/SKILL.md'])
    test(`${file} is named`, () => {
      assert.equal(branches((seed) => put(seed, file))?.toLowerCase(), file.toLowerCase());
    });

  test('temper.md as a symlink is named', () => {
    const file = '.claude/temper.md';
    const asLink = branches((seed) => {
      rmSync(join(seed, file));
      symlinkSync('../README.md', join(seed, file));
    });
    assert.equal(asLink, file);
  });

  test("the repo's own temper.md may change", () => {
    assert.equal(
      branches((seed) => put(seed, '.claude/temper.md', '- Gates: false\n')),
      null,
    );
  });

  test('so many files that git is cut off are not taken for none', () => {
    const many = branches((seed) => {
      for (let i = 0; i < 1000; i += 1) put(seed, `.claude/${'long-name-'.repeat(8)}${i}.json`);
    });
    assert.match(many!, /^\.claude/);
  });

  test("a file that only the base changed, and that was merged in since, is not the ticket's", () => {
    const { host, clone } = cardRepo();
    git(clone, 'checkout', '-q', '-b', 'feat/KAN-3-x');
    put(clone, 'thing.txt');
    git(clone, 'add', '-A');
    git(clone, 'commit', '-q', '-m', 'work');
    git(clone, 'checkout', '-q', '-b', PROJECT, 'main');
    put(clone, '.claude/settings.json');
    git(clone, 'add', '-A', '-f');
    git(clone, 'commit', '-q', '-m', 'of another ticket');
    git(clone, 'checkout', '-q', 'feat/KAN-3-x');
    git(clone, 'merge', '-q', '--no-edit', PROJECT);
    git(clone, 'push', '-q', 'origin', PROJECT, 'feat/KAN-3-x');
    host.fetch();
    assert.equal(changesClaudeLoads(host, PROJECT, 'feat/KAN-3-x', 'main'), null);
  });

  // The project left main before main changed its settings, and the ticket brings main in.
  function mainBroughtIn(change: (clone: string) => void, onMain: (clone: string) => void) {
    const { host, clone } = cardRepo({ files: { 'README.md': '# a repo\n', '.claude/old.json': '{}\n' } });
    const commitAll = (branch: string, message: string) => {
      git(clone, 'add', '-A', '-f');
      git(clone, 'commit', '-q', '--allow-empty', '-m', message);
      git(clone, 'push', '-q', 'origin', branch);
    };
    git(clone, 'checkout', '-q', '-b', PROJECT);
    commitAll(PROJECT, 'of the project');
    git(clone, 'checkout', '-q', 'main');
    onMain(clone);
    commitAll('main', 'of main');
    git(clone, 'checkout', '-q', '-b', 'feat/KAN-3-x', PROJECT);
    git(clone, 'merge', '-q', '--no-edit', 'main');
    change(clone);
    commitAll('feat/KAN-3-x', 'work');
    host.fetch();
    return host;
  }

  test("main's own files, one that main deleted too, are not the ticket's", () => {
    const onMain = (clone: string) => {
      put(clone, '.claude/settings.json');
      rmSync(join(clone, '.claude/old.json'));
    };
    const host = mainBroughtIn(() => {}, onMain);
    assert.equal(changesClaudeLoads(host, PROJECT, 'feat/KAN-3-x', 'main'), null);
    const changed = mainBroughtIn((clone) => put(clone, '.claude/settings.json', '{"a":1}\n'), onMain);
    assert.equal(changesClaudeLoads(changed, PROJECT, 'feat/KAN-3-x', 'main'), '.claude/settings.json');
  });

  test('so many files unlike main that git is cut off: every file counts', () => {
    const many = (clone: string, text: string) => {
      for (let i = 0; i < 1000; i += 1) put(clone, `.claude/${'long-name-'.repeat(8)}${i}.json`, text);
    };
    const host = mainBroughtIn(
      (clone) => many(clone, 'other\n'),
      (clone) => many(clone, 'main\n'),
    );
    assert.match(changesClaudeLoads(host, PROJECT, 'feat/KAN-3-x', 'main')!, /^\.claude/);
  });

  test('a branch brings main in only while its base lacks what it has of main', () => {
    const { mirror } = mainBroughtIn(
      () => {},
      (clone) => put(clone, 'main.txt'),
    );
    assert.equal(bringsIn(mirror, 'main', 'feat/KAN-3-x', PROJECT), true);
    assert.equal(bringsIn(mirror, 'main', PROJECT, 'feat/KAN-3-x'), false);
    assert.equal(bringsIn(mirror, 'main', PROJECT, PROJECT), false);
    assert.deepEqual([hasTwoParents(mirror, 'feat/KAN-3-x'), hasTwoParents(mirror, PROJECT)], [false, false]);
  });
});
