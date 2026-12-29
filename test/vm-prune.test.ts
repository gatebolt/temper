import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { cloneDir, mirrorDir, shareDir, statePaths } from '../lib/paths.ts';
import { writeSessionSettings } from '../lib/settings.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { composeProjects, workOnlyHere } from '../lib/vm/leftovers.ts';
import { measure, mountIn } from '../lib/vm/files.ts';
import { lockHolder } from '../lib/vm/lock.ts';
import { main } from '../lib/vm/main.ts';
import { readPause, writePause } from '../lib/vm/pause.ts';
import { unitPath } from '../lib/vm/service.ts';
import { Cancelled } from '../lib/vm/terminal.ts';
import { isElsewhere, moveAside } from '../lib/vm/trash.ts';
import { DOCKER, cloner, git, onAnotherDisk } from './helpers/clones.ts';
import { GH, GONE, NOON, fakeVm, installed, knows } from './helpers/fake-vm.ts';
import { SIGN_IN, json, refusal, repoBody, saveBot, web } from './helpers/fake-web.ts';
import type { Route } from './helpers/fake-web.ts';
import { stopAfter } from './helpers/stop-after.ts';
// @ts-expect-error plain JavaScript
import { makeRepo } from './helpers/git-fixture.mjs';
// @ts-expect-error plain JavaScript
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';

process.env.TZ = 'UTC';
sealProcessEnv();

type Card = { n: number; column: string; labels?: string[] };
type Board = { key: string; repo: string | null; line?: string; cards?: Card[]; broken?: boolean; data?: object };

const LINKS = 'gatebolt/links';
const card = (n: number, column: string, labels: string[] = []): Card => ({ n, column, labels });
const links = (...cards: Card[]): Board => ({ key: 'link', repo: LINKS, cards });

// A session id can end in digits alone, as a ticket does.
const sessionOf = (ticket: string) => `0f8fad5b-d9cb-469f-a165-${ticket.replace(/\D/g, '').padStart(12, '0')}`;

type Options = Parameters<typeof fakeVm>[0] & { github?: Route; kaneo?: Route };

// A VM whose boards, GitHub and clones the test fills in. GitHub and Kaneo can change while the command runs.
function vm(boards: Board[], { github, kaneo, programs, ...options }: Options = {}) {
  // What GitHub has beside its branches: the commits of pull requests.
  const onGithub = new Set<string>();
  const net = web({
    repos: [],
    kaneo: (path) => {
      const given = kaneo?.(path);
      if (given) return given;
      if (path === '/api/workspace') return json([{ id: 'ws1' }]);
      if (path.startsWith('/api/project?')) {
        const project = (b: Board, n: number) => ({
          id: `p${n}`,
          name: `${b.key} board`,
          slug: b.key,
          description: b.line ?? (b.repo && `GitHub: ${b.repo}`),
        });
        return json(boards.map(project));
      }
      const [, what, id] =
        /^\/api\/(project|task\/tasks|task-relation\/project)\/p(\d+)(?:\?page=1&relatedPage=1)?$/.exec(path) ?? [];
      const board = boards[Number(id)];
      if (!board) return undefined;
      if (what === 'project') {
        const description = board.line ?? (board.repo && `GitHub: ${board.repo}`);
        return json({ id: `p${id}`, slug: board.key, description });
      }
      if (what === 'task-relation/project') return json([]);
      if (board.broken) return json({ message: 'it broke' }, 500);
      const columns = [...new Set((board.cards ?? []).map((c) => c.column))].map((name) => ({
        name,
        tasks: board
          .cards!.filter((c) => c.column === name)
          .map((c) => ({
            id: `p${id}-${c.n}`,
            number: c.n,
            title: 'a card',
            labels: (c.labels ?? []).map((l) => ({ id: l, name: l })),
          })),
      }));
      return json({ data: { columns, ...board.data } });
    },
    github: (path) => {
      const given = github?.(path);
      if (given) return given;
      const [, repo, sha] = /^\/repos\/([^/]+\/[^/]+)(?:\/commits\/(\w+))?$/.exec(path) ?? [];
      if (!repo) return undefined;
      if (!sha) return json(repoBody(repo));
      return onGithub.has(sha) ? new Response(sha) : json({ message: `No commit found for SHA: ${sha}` }, 422);
    },
  });
  const t = fakeVm({ fetch: net.fetch, programs: { docker: DOCKER, ...programs }, ...options });
  saveBot(t.home);

  const { clone, build, commit } = cloner(t.home, onGithub);
  const cardFiles = (ticket: string) => {
    const { cards } = statePaths(t.home);
    mkdirSync(cards, { recursive: true });
    writeFileSync(join(cards, `${ticket}.json`), JSON.stringify({ sessions: [sessionOf(ticket)] }));
    for (const name of [`${ticket}.story.json`, `${ticket}.install.stderr.log`]) writeFileSync(join(cards, name), '{}');
    for (const end of ['stderr.log', 'start-message.md']) {
      writeFileSync(join(cards, `${sessionOf(ticket)}.${end}`), '{}');
    }
  };
  const docker = (...projects: string[]) =>
    writeFileSync(join(t.home, 'docker'), projects.map((p) => `${p}\n`).join(''));
  return {
    ...t,
    boards,
    asked: net.asked,
    open: net.open,
    onGithub,
    clone,
    build,
    commit,
    cardFiles,
    docker,
    dockerLeft: () => readFileSync(join(t.home, 'docker'), 'utf8').split('\n').slice(0, -1),
    cardsLeft: () => readdirSync(statePaths(t.home).cards),
    branches: (repo: string) => git(cloneDir(t.home, repo), 'branch', '--format=%(refname:short)').split('\n'),
    runs: (current: object | null, pause: object | null = null) => {
      installed(t.home);
      t.state.enabled = true;
      t.state.active = 'active';
      t.report({ version: '0.17.0', current, watcherPaused: pause });
    },
    prune: () => main(['prune'], t.vm),
  };
}
type World = ReturnType<typeof vm>;

// Runs `change` while the question is open, then answers y.
function whileAsked(t: World, change: () => void) {
  const { confirm } = t.vm.term;
  t.vm.term.confirm = async (question) => {
    await confirm(question);
    change();
    return true;
  };
  t.answers.push('y');
}

const LIST = 'Can be deleted:';
const LINK_20 = { ticket: 'LINK-20', phase: 'tests', startedAt: '2026-12-17T11:48:00.000Z' };

describe('what is offered', { concurrency: 4 }, () => {
  test('lists as agreed, keeps what exists only here, and y deletes exactly the list', async () => {
    const t = vm([links(card(12, 'Done'), card(9, 'Done'), card(15, 'Done'))], { answers: ['y'] });
    const dir = t.clone(LINKS);
    const done = t.build(LINKS, 'feat/link-12-health');
    const gone = t.build(LINKS, 'feat/link-7-old');
    const kept = t.build(LINKS, 'feat/link-15-export', 'nowhere');
    t.commit(kept, 'more');
    const old = t.clone('gatebolt/old-app');
    t.docker('temper-link-9-card', 'temper-link-9-land', 'kaneo');
    t.cardFiles('LINK-12');
    t.cardFiles('LINK-15');
    assert.equal(await t.prune(), 0, t.output());
    const lines = t
      .output()
      .replace(/ +\d[\d.]* [KM]?B/g, ' SIZE')
      .split('\n')
      .map((line) => line.trimEnd());
    assert.deepEqual(lines, [
      'Checking Kaneo for finished cards…',
      '',
      LIST,
      '  LINK-7    deleted in Kaneo   code files SIZE',
      '  LINK-12   Done               code files SIZE',
      '  LINK-9    Done               Docker containers   size unknown',
      '  old-app   repo unlinked      its whole clone SIZE',
      '',
      'Keeping:',
      '  LINK-15   Done, but has 2 commits that were never pushed',
      '            see them: git -C ~/.local/share/temper-watch/repos/gatebolt/links log feat/link-15-export',
      '',
      'Delete 4 items and free at least SIZE?',
      'Deleted 4 items and freed at least SIZE.',
    ]);
    for (const path of [done, gone, old, mirrorDir(t.home, 'gatebolt/old-app')]) assert.equal(existsSync(path), false);
    for (const path of [dir, kept, mirrorDir(t.home, LINKS)]) assert.ok(existsSync(path), path);
    assert.deepEqual(t.branches(LINKS), ['feat/link-15-export', 'main']);
    assert.deepEqual(t.dockerLeft(), ['kaneo']);
    assert.deepEqual(t.cardsLeft().sort(), [
      `${sessionOf('LINK-15')}.start-message.md`,
      `${sessionOf('LINK-15')}.stderr.log`,
      'LINK-15.install.stderr.log',
      'LINK-15.json',
      'LINK-15.story.json',
    ]);
    assert.equal(git(dir, 'worktree', 'list', '--porcelain').match(/^worktree /gm)!.length, 2);
  });

  test('nothing to do says so', async () => {
    for (const t of [vm([links()]), vm([])]) {
      assert.equal(await t.prune(), 0, t.output());
      assert.match(t.output(), /\nNothing to delete\.$/);
      assert.equal(readPause(t.home), null);
    }
  });

  test('Enter deletes nothing', async () => {
    const t = vm([links(card(12, 'Done'))], { answers: [''] });
    t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    assert.equal(await t.prune(), 0);
    assert.match(t.output(), /Delete 1 item and free [\d.]+ \w+\?\nNothing was deleted\.$/);
    assert.ok(existsSync(tree));
  });

  test('without a terminal it lists, deletes nothing, and says to run it in one', async () => {
    const t = vm([links(card(12, 'Done'))], { tty: false });
    t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    assert.equal(await t.prune(), 0);
    assert.match(t.output(), /LINK-12 +Done[^]*\nRun temper prune in a terminal to delete these\.$/);
    assert.ok(existsSync(tree));
  });

  test('a card in any other column is never listed', async () => {
    const columns = ['Blocked', 'In Review', 'In Progress', 'Backlog', 'Ready', 'Testing', 'Released'];
    const t = vm([links(...columns.map((column, n) => card(n + 1, column)), card(30, 'Done', ['ready-to-land']))]);
    t.clone(LINKS);
    for (const n of [...columns.keys(), 29]) {
      t.build(LINKS, `feat/link-${n + 1}-x`);
      t.cardFiles(`LINK-${n + 1}`);
    }
    t.docker('temper-link-1-card', 'temper-link-30-land');
    assert.equal(await t.prune(), 0);
    assert.equal(t.output(), 'Checking Kaneo for finished cards…\n\nNothing to delete.');
  });

  test('a card that Kaneo keeps outside its columns is not taken for deleted', async () => {
    const t = vm([{ ...links(), data: { archivedTasks: [{ id: 'x', number: 4 }], plannedTasks: [{ number: 5 }] } }]);
    t.clone(LINKS);
    for (const n of [4, 5]) t.build(LINKS, `feat/link-${n}-x`);
    await t.prune();
    assert.match(t.output(), /Nothing to delete\.$/);
  });

  test('what finished cards left in the state folder alone is one line', async () => {
    const t = vm([links(card(1, 'Done'), card(2, 'Done'), card(3, 'Blocked'))], { answers: ['y'] });
    for (const n of [1, 2, 3]) t.cardFiles(`LINK-${n}`);
    writeFileSync(join(statePaths(t.home).cards, 'notes.txt'), 'mine');
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.output(), /\n {2}2 cards {3}finished {3}logs and settings {3}122 B\n/);
    assert.deepEqual(
      new Set(t.cardsLeft().map((f) => f.split('.')[0])),
      new Set(['LINK-3', sessionOf('LINK-3'), 'notes']),
    );
  });

  test('every file the watcher writes for a finished card is deleted', async () => {
    const t = vm([links(card(1, 'Done'))], { answers: ['y'] });
    const { cards } = statePaths(t.home);
    t.cardFiles('LINK-1');
    const files = roleSessionFiles({ paths: statePaths(t.home) }, sessionOf('LINK-1'));
    const clone = join(t.home, 'settings-clone');
    mkdirSync(clone, { recursive: true });
    const made = writeSessionSettings({
      out: files.settings,
      ...{
        clone,
        projectId: 'p1',
        kaneoUrl: 'https://kaneo.test',
        contextTokens: 200_000,
        stateDir: statePaths(t.home).state,
      },
      ...{ mirrorsDir: join(t.home, 'mirrors'), keyFile: join(t.home, 'key') },
      safetyNet: { dir: join(t.home, 'safety-net'), pkgDir: join(t.home, 'safety-net', 'pkg') },
      snapshots: { worktree: clone, file: files.snapshots },
    });
    for (const file of [files.stderr, files.snapshots, files.startMessage]) writeFileSync(file, 'x');
    for (const end of ['json.corrupt', 'json.77.tmp', 'story.json.corrupt', 'story.json.77.tmp']) {
      writeFileSync(join(cards, `LINK-1.${end}`), '{');
    }
    assert.equal(await t.prune(), 0, t.output());
    for (const file of Object.values(made)) assert.equal(existsSync(file), false, file);
    assert.deepEqual(t.cardsLeft(), []);
  });

  test('a finished card with a branch and no worktree is offered', async () => {
    const t = vm([links(card(12, 'Done'))], { answers: ['y'] });
    const dir = t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    rmSync(tree, { recursive: true });
    assert.equal(await t.prune(), 0, t.output());
    assert.deepEqual(t.branches(LINKS), ['main']);
    assert.deepEqual(
      readdirSync(join(dir, '.git', 'worktrees').replace(/worktrees$/, '')).includes('worktrees'),
      false,
    );
  });

  test('a worktree with a submodule that was never fetched, and one that Claude Code locked, go too', async () => {
    const t = vm([links(card(12, 'Done'), card(13, 'Done'))], { answers: ['y'] });
    const dir = t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    const locked = t.build(LINKS, 'feat/link-13-x');
    git(dir, 'worktree', 'lock', locked);
    git(tree, 'update-index', '--add', '--cacheinfo', `160000,${git(tree, 'rev-parse', 'HEAD')},sub`);
    git(tree, 'commit', '-q', '-m', 'sub');
    mkdirSync(join(tree, 'sub'));
    t.onGithub.add(git(tree, 'rev-parse', 'HEAD'));
    assert.equal(await t.prune(), 0, t.output());
    assert.deepEqual([tree, locked].map(existsSync), [false, false]);
    assert.deepEqual(t.branches(LINKS), ['main']);
  });

  test('a commit in a branch on GitHub needs no question to GitHub', async () => {
    const t = vm([links(card(12, 'Done'))], { answers: [''], programs: { gh: GONE } });
    t.clone(LINKS);
    t.build(LINKS, 'feat/link-12-health', 'branch');
    await t.prune();
    assert.match(t.output(), /LINK-12 +Done +code files/);
    assert.ok(!t.asked.some(({ url }) => url.includes('github')));
  });
});

describe('work that exists only here', { concurrency: 4 }, () => {
  const kept = async (t: World, says: RegExp) => {
    assert.equal(await t.prune(), 0, t.output());
    assert.doesNotMatch(t.output(), new RegExp(LIST));
    assert.match(t.output(), says);
  };
  const one = (options?: Options) => {
    const t = vm([links(card(12, 'Done'))], options);
    const dir = t.clone(LINKS);
    return { ...t, dir, tree: t.build(LINKS, 'feat/link-12-health') };
  };

  test('changed and untracked files', async () => {
    for (const file of ['work.txt', 'new.txt']) {
      const t = one();
      writeFileSync(join(t.tree, file), 'changed');
      const see =
        'see them: git -C ~/.local/share/temper-watch/repos/gatebolt/links/.claude/worktrees/link-12-health status';
      await kept(t, new RegExp(`LINK-12 {3}Done, but has uncommitted changes\n +${see}\n`));
    }
  });

  test('an ignored file does not count', async () => {
    const t = one({ answers: [''] });
    writeFileSync(join(t.dir, '.git', 'info', 'exclude'), 'node_modules\n');
    mkdirSync(join(t.tree, 'node_modules'));
    writeFileSync(join(t.tree, 'node_modules', 'x'), 'x');
    await t.prune();
    assert.match(t.output(), new RegExp(LIST));
  });

  test('one commit on top of a merged branch', async () => {
    const t = one();
    t.commit(t.tree, 'later');
    await kept(t, /Done, but has 1 commit that was never pushed\n/);
  });

  test('a stash of the card, a merge in progress, and a detached HEAD', async () => {
    const stashed = one();
    writeFileSync(join(stashed.tree, 'work.txt'), 'changed');
    git(stashed.tree, 'stash', '-q');
    await kept(stashed, /Done, but has a stash\n +see it: git -C \S+ stash list\n/);

    const merging = one();
    writeFileSync(join(merging.dir, '.git', 'worktrees', 'link-12-health', 'MERGE_HEAD'), '');
    await kept(merging, /Done, but is in the middle of a merge or rebase\n/);

    const detached = one();
    git(detached.tree, 'checkout', '-q', '--detach');
    const sha = detached.commit(detached.tree, 'later');
    await kept(detached, new RegExp(`Done, but has 1 commit that was never pushed\n +see it: git -C \\S+ log ${sha}`));
  });

  test("a repo inside the worktree, which temper doesn't look into", async () => {
    const t = one();
    const inner = makeRepo(join(t.tree, 'inner'));
    git(t.tree, 'add', 'inner');
    const sha = (git(t.tree, 'commit', '-q', '-m', 'inner'), git(t.tree, 'rev-parse', 'HEAD'));
    t.onGithub.add(sha);
    assert.ok(existsSync(inner));
    await kept(t, /Done, but holds another git repo/);
  });

  test("GitHub can't be asked: no token, no network, a rate limit, or a repo it doesn't show", async () => {
    const limited = () => json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0' });
    for (const [options, why] of [
      [
        { programs: { gh: knows({ ...GH, 'auth token --hostname github.com': 'exit 1' }) } },
        'gh holds no GitHub token',
      ],
      [{ github: () => new TypeError('fetch failed') }, "can't reach GitHub"],
      [{ github: limited }, "GitHub's rate limit is reached"],
      [{ github: () => json({ message: 'Not Found' }, 404) }, "GitHub doesn't show gatebolt/links to this token"],
    ] as [Options, string][]) {
      await kept(one(options), new RegExp(`Done, but temper can't tell whether GitHub has its commits: ${why}`));
    }
  });

  test("a branch name can't put a command into the line to copy", async () => {
    const t = vm([links(card(12, 'Done'))]);
    t.clone(LINKS);
    t.build(LINKS, 'feat/link-12-$(id)', 'nowhere');
    await kept(t, /links log "feat\/link-12-\\\$\(id\)"\n/);
  });

  test('a clone whose config or folders a session changed is left alone and named', async () => {
    const config = one();
    git(config.dir, 'config', 'core.fsmonitor', 'touch /tmp/ran');
    await kept(config, /gatebolt\/links: its clone wasn't looked at, as git config has core\.fsmonitor\.\n/);

    const link = one();
    const real = join(link.home, 'elsewhere');
    renameSync(join(link.dir, '.claude', 'worktrees'), real);
    symlinkSync(real, join(link.dir, '.claude', 'worktrees'));
    await kept(link, /gatebolt\/links: its clone wasn't looked at, as .*worktrees as a symlink/);
    assert.ok(existsSync(join(real, 'link-12-health', 'work.txt')));

    const admin = one();
    const entry = join(admin.dir, '.git', 'worktrees', 'link-12-health');
    renameSync(entry, join(admin.home, 'entry'));
    symlinkSync(join(admin.home, 'entry'), entry);
    await kept(admin, /its clone wasn't looked at, as .* is a symlink, not a folder/);
  });

  test("a worktree's .git file that leads to another repo is never followed", async () => {
    const t = one();
    const evil = makeRepo(join(t.home, 'evil'));
    git(evil, 'config', 'core.fsmonitor', `touch ${join(t.home, 'ran')}`);
    writeFileSync(join(t.tree, '.git'), `gitdir: ${join(evil, '.git')}\n`);
    await kept(t, /Done, but its \.git file leads out of the clone\n/);
    assert.equal(existsSync(join(t.home, 'ran')), false);
  });

  test('a symlink in place of a worktree is never followed', async () => {
    const t = one();
    const elsewhere = join(t.home, 'elsewhere');
    renameSync(t.tree, elsewhere);
    symlinkSync(elsewhere, t.tree);
    await kept(t, /Done, but its worktree is a symlink/);
    assert.ok(lstatSync(t.tree).isSymbolicLink());
    assert.ok(existsSync(join(elsewhere, 'work.txt')));
  });

  test('a worktree outside the clone stays', async () => {
    const t = one();
    git(t.dir, 'worktree', 'move', t.tree, join(t.home, 'outside'));
    await kept(t, /Done, but its worktree is outside the clone: ~\/outside\n/);
  });

  test("a worktree of no card, and a folder git doesn't know, are named", async () => {
    const t = vm([links()]);
    const dir = t.clone(LINKS);
    t.build(LINKS, 'feat/old-3-x');
    mkdirSync(join(dir, '.claude', 'worktrees', 'stray'));
    writeFileSync(join(dir, '.claude', 'worktrees', 'stray', 'x'), '');
    await kept(t, /old-3-x {3}belongs to no card of a board linked to gatebolt\/links\n/);
    assert.match(t.output(), /stray {5}is a folder in gatebolt\/links that git doesn't know\n/);
  });

  test('a card whose session may still run, or whose pull request temper follows, stays', async () => {
    // A session that no card's file names may be any card's.
    for (const running of [sessionOf('LINK-12'), 'LINK-12.install', sessionOf('LINK-99')]) {
      const session = one();
      session.cardFiles('LINK-12');
      writeFileSync(join(statePaths(session.home).cards, `${running}.pid`), '1 ab\n');
      await kept(session, /Done, but one of its roles or its install may still run\n/);
    }

    const other = one({ answers: ['y'] });
    for (const ticket of ['LINK-12', 'LINK-20']) other.cardFiles(ticket);
    writeFileSync(join(statePaths(other.home).cards, `${sessionOf('LINK-20')}.pid`), '1 ab\n');
    assert.equal(await other.prune(), 0, other.output());
    assert.equal(existsSync(other.tree), false, "another card's session does not keep it");

    const followed = one();
    mkdirSync(statePaths(followed.home).state, { recursive: true });
    const url = 'https://github.com/gatebolt/links/pull/3';
    writeFileSync(statePaths(followed.home).prs, JSON.stringify([{ cardId: 'p0-12', repo: LINKS, url }]));
    await kept(followed, /Done, but temper still follows its pull request\n +see it: https:\S+\/pull\/3\n/);
  });
});

describe("work that git status can't see", { concurrency: 4 }, () => {
  const one = (options?: Options) => {
    const t = vm([links(card(12, 'Done'))], options);
    const dir = t.clone(LINKS);
    return { ...t, dir, tree: t.build(LINKS, 'feat/link-12-health') };
  };
  const exclude = (dir: string, what: string) => writeFileSync(join(dir, '.git', 'info', 'exclude'), `${what}\n`);

  test('another worktree inside it, though the repo ignores that folder', async () => {
    const t = one();
    exclude(t.dir, '.claude/worktrees/');
    const inner = join(t.tree, '.claude', 'worktrees', 'agent-abc');
    git(t.dir, 'worktree', 'add', '-q', '--detach', inner, 'origin/main');
    writeFileSync(join(inner, 'new.txt'), 'only here');
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.output(), /LINK-12 +Done, but holds another git repo: \S+agent-abc\/\.git\n/);
    assert.doesNotMatch(t.output(), new RegExp(LIST));

    // Its folder is gone, but its entry can still be all that leads to a commit.
    rmSync(inner, { recursive: true });
    assert.equal(await t.prune(), 0);
    assert.match(t.output(), /Done, but holds another worktree: \S+agent-abc\n/);
  });

  test('an ignored repo at any depth, in a worktree or an unlinked clone, but not in node_modules', async () => {
    const t = one();
    exclude(t.dir, 'vendor/');
    makeRepo(join(t.tree, 'vendor', 'deep', 'lib'));
    const old = t.clone('gatebolt/old-app');
    exclude(old, 'vendor/');
    makeRepo(join(old, 'vendor', 'lib'));
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.output(), /LINK-12 +Done, but holds another git repo: \S+vendor\/deep\/lib\/\.git\n/);
    assert.match(t.output(), /old-app +repo unlinked, but main holds another git repo: \S+vendor\/lib\/\.git\n/);

    const modules = one({ answers: [''] });
    exclude(modules.dir, 'node_modules/');
    makeRepo(join(modules.tree, 'node_modules', 'lib'));
    await modules.prune();
    assert.match(modules.output(), new RegExp(LIST));
  });

  test('a file in the folder of a submodule that was never fetched', async () => {
    const t = one();
    git(t.tree, 'update-index', '--add', '--cacheinfo', `160000,${git(t.tree, 'rev-parse', 'HEAD')},sub`);
    git(t.tree, 'commit', '-q', '-m', 'sub');
    t.onGithub.add(git(t.tree, 'rev-parse', 'HEAD'));
    mkdirSync(join(t.tree, 'sub'));
    writeFileSync(join(t.tree, 'sub', 'notes.txt'), 'only here');
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.output(), /LINK-12 +Done, but has files in the folder of a submodule: \S+\/sub\n/);
  });

  test('a change to a file that git was told not to look at', async () => {
    for (const flag of ['--skip-worktree', '--assume-unchanged']) {
      const t = one({ answers: [''] });
      git(t.tree, 'update-index', flag, 'work.txt');
      writeFileSync(join(t.tree, 'work.txt'), 'only here');
      assert.equal(await t.prune(), 0, t.output());
      assert.match(t.output(), /LINK-12 +Done, but has a change that git status hides: \S+\/work\.txt\n/);

      const same = one({ answers: [''] });
      git(same.tree, 'update-index', flag, 'work.txt');
      await same.prune();
      assert.match(same.output(), new RegExp(LIST));
    }
  });

  test("a clone's own origin branches don't count as GitHub's", async () => {
    const t = vm([links(card(12, 'Done'))]);
    const dir = t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health', 'nowhere');
    git(dir, 'update-ref', 'refs/remotes/origin/feat/link-12-health', git(tree, 'rev-parse', 'HEAD'));
    await t.prune();
    assert.match(t.output(), /Done, but has 1 commit that was never pushed\n/);
  });

  test('a bare repo in an ignored folder', async () => {
    const t = one();
    exclude(t.dir, 'vendor/');
    const bare = join(t.tree, 'vendor', 'lib');
    mkdirSync(bare, { recursive: true });
    hermeticGit(['init', '-q', '--bare', bare]);
    await t.prune();
    assert.match(t.output(), /Done, but holds another git repo: \S+vendor\/lib\n/);
  });

  test('a file that differs from a tracked one by case only', async () => {
    const t = one({ answers: [''] });
    git(t.dir, 'config', 'core.ignorecase', 'true');
    writeFileSync(join(t.tree, 'WORK.txt'), 'only here');
    await t.prune();
    // A disk that ignores case has one file of the two.
    assert.match(t.output(), /Done, but has uncommitted changes\n/);
  });

  test('a staged change of a submodule', async () => {
    const t = one();
    const head = git(t.tree, 'rev-parse', 'HEAD');
    git(t.tree, 'update-index', '--add', '--cacheinfo', `160000,${head},sub`);
    git(t.tree, 'commit', '-q', '-m', 'sub');
    t.onGithub.add(git(t.tree, 'rev-parse', 'HEAD'));
    git(t.tree, 'update-index', '--cacheinfo', `160000,${git(t.tree, 'rev-parse', 'HEAD')},sub`);
    await t.prune();
    assert.match(t.output(), /Done, but has uncommitted changes\n/);
  });

  test('a folder from another disk, or mounted from the same one', () => {
    const t = vm([]);
    const dir = join(t.home, 'tree');
    const inner = join(dir, 'node_modules', 'data');
    mkdirSync(inner, { recursive: true });
    assert.equal(mountIn(dir, { mounts: [] }), null);
    const stat = (file: string) => ({ dev: file === inner ? 2 : 1 });
    assert.equal(mountIn(dir, { stat, mounts: [] }), inner);
    assert.equal(mountIn(dir, { mounts: ['/', `${dir}-other`, inner] }), inner);
  });

  test('a pick of several commits in progress', async () => {
    const t = one();
    mkdirSync(join(t.dir, '.git', 'worktrees', 'link-12-health', 'sequencer'));
    await t.prune();
    assert.match(t.output(), /Done, but is in the middle of a merge or rebase\n/);
  });
});

const trashOf = (t: World) => join(shareDir(t.home), 'pruned');
const inTrash = (t: World) => (existsSync(trashOf(t)) ? readdirSync(trashOf(t)) : []);

describe('a deletion that fails partway', { concurrency: 4 }, () => {
  // A file that can be deleted, then one that can't.
  const stick = (dir: string) => {
    const locked = join(dir, 'locked');
    mkdirSync(locked, { recursive: true });
    for (const file of [join(dir, 'a'), join(locked, 'x')]) writeFileSync(file, 'x');
    chmodSync(locked, 0o555);
  };
  const free = (t: World) => assert.equal(spawnSync('chmod', ['-R', 'u+w', trashOf(t)]).status, 0);

  test('a worktree: what is left lies in the trash, and the next run finishes it', async () => {
    const t = vm([links(card(12, 'Done'))], { answers: ['y', 'y'] });
    const dir = t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    writeFileSync(join(dir, '.git', 'info', 'exclude'), 'data/\n');
    t.cardFiles('LINK-12');
    stick(join(tree, 'data'));
    assert.equal(await t.prune(), 1);
    assert.match(
      t.stderr(),
      /LINK-12's code files were only partly deleted: EACCES.*\. Left: ~\/\.local\/share\/temper-watch\/pruned\/judged-\w+\.$/,
    );
    assert.doesNotMatch(t.output(), /Nothing was deleted|Deleted/);
    assert.match(t.stdout(), /\n1 item was partly deleted, which freed \d+ B\. Run temper prune again to finish it\.$/);
    assert.equal(existsSync(tree), false);
    assert.deepEqual(t.branches(LINKS), ['main']);
    assert.deepEqual(t.cardsLeft(), []);
    assert.equal(git(dir, 'worktree', 'list').split('\n').length, 1);
    free(t);
    // Its old path is in use again by then, and is none of this run's business.
    mkdirSync(tree, { recursive: true });
    writeFileSync(join(tree, 'mine'), '');
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.stdout(), /\n {2}LINK-12 {3}left by an earlier prune {3}code files {3}[\d.]+ K?B\n/);
    assert.match(t.stdout(), /Deleted 1 item and freed [^\n]+$/);
    assert.ok(existsSync(join(tree, 'mine')));
    assert.equal(existsSync(trashOf(t)), false);
  });

  test('a clone or its mirror: both paths are free, also for a repo that is linked again', async () => {
    const OLD = 'gatebolt/old-app';
    for (const at of ['data', '.claude/worktrees/old-1-x/data', '.git/data', 'mirror']) {
      const t = vm([links()], { answers: ['y', 'y'] });
      const dir = t.clone(OLD);
      t.build(OLD, 'feat/old-1-x');
      writeFileSync(join(dir, '.git', 'info', 'exclude'), 'data\n');
      stick(at === 'mirror' ? join(mirrorDir(t.home, OLD), 'data') : join(dir, at));
      assert.equal(await t.prune(), 1, at);
      assert.match(t.stderr(), /old-app's whole clone was only partly deleted: EACCES/, at);
      assert.equal(existsSync(dir) || existsSync(mirrorDir(t.home, OLD)), false, at);
      free(t);
      t.boards.push({ key: 'old', repo: OLD });
      mkdirSync(dir);
      assert.equal(await t.prune(), 0, `${at}\n${t.output()}`);
      assert.deepEqual(inTrash(t), [], at);
      assert.ok(existsSync(dir));
    }
  });

  test('Ctrl-C in a long deletion takes effect, and the next run finishes it', async () => {
    const t = vm([links(card(12, 'Done'))], { answers: ['y', 'y'] });
    const dir = t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    writeFileSync(join(dir, '.git', 'info', 'exclude'), 'data/\n');
    mkdirSync(join(tree, 'data'));
    for (let n = 0; n < 5000; n++) writeFileSync(join(tree, 'data', String(n)), 'x');
    const cancel = setInterval(() => inTrash(t).some((name) => name.startsWith('judged-')) && t.cancel(), 1);
    assert.equal(await t.prune(), 130, t.output());
    clearInterval(cancel);
    assert.match(
      t.stderr(),
      /LINK-12's code files were only partly deleted: it was stopped\. Left: ~\S+judged-\w+\.\n/,
    );
    assert.match(t.stdout(), /Run temper prune again to finish it\.$/);
    assert.equal(inTrash(t).length, 1);
    assert.equal(readPause(t.home), null);

    const again = vm(t.boards, { answers: ['y'] });
    mkdirSync(dirname(trashOf(again)), { recursive: true });
    renameSync(trashOf(t), trashOf(again));
    assert.equal(await again.prune(), 0, again.output());
    assert.deepEqual(inTrash(again), []);
  });
});

describe('what changes after it was judged', { concurrency: 4 }, () => {
  const OLD = 'gatebolt/old-app';
  // Calls `then` when GitHub is asked about this commit for the nth time: for the list, after the answer, in the trash.
  const onAsk = (nth: number, sha: () => string, then: () => void): Route => {
    let n = 0;
    return (path) => {
      if (path.endsWith(`/commits/${sha()}`) && ++n === nth) then();
      return undefined;
    };
  };

  test('a file written to its path while it is deleted is not lost', async (ctx) => {
    for (const repo of [LINKS, OLD]) {
      const t = vm([links(card(12, 'Done'))], { answers: ['y'] });
      const dir = t.clone(repo);
      const at = repo === LINKS ? t.build(LINKS, 'feat/link-12-health') : dir;
      writeFileSync(join(dir, '.git', 'info', 'exclude'), 'a\ndata/\n');
      writeFileSync(join(at, 'a'), '');
      mkdirSync(join(at, 'data'));
      for (let n = 0; n < 5000; n++) writeFileSync(join(at, 'data', String(n)), 'x');
      const script = 'while [ -e "$0/a" ]; do :; done; echo "only here" > "$0/NOTES.md"';
      const writer = spawn('sh', ['-c', script, at], { stdio: 'ignore' });
      stopAfter(ctx, writer);
      const ended = once(writer, 'exit');
      assert.equal(await t.prune(), 0, t.output());
      const [code] = await ended;
      assert.ok(code !== 0 || existsSync(join(at, 'NOTES.md')), `${repo}: it was written, and deleted`);
      assert.equal(existsSync(join(at, 'data')), false);
    }
  });

  test('a commit made while GitHub is asked about another branch keeps an unlinked clone', async () => {
    for (const nth of [1, 2]) {
      let second = '';
      let commit = () => {};
      const t = vm([links()], {
        answers: ['y'],
        github: onAsk(
          nth,
          () => second,
          () => commit(),
        ),
      });
      const dir = t.clone(OLD);
      const first = t.build(OLD, 'feat/old-1-x');
      second = git(t.build(OLD, 'feat/old-2-x'), 'rev-parse', 'HEAD');
      commit = () => void t.commit(first, 'only here');
      await t.prune();
      assert.ok(existsSync(join(first, 'work.txt')), `${nth}\n${t.output()}`);
      assert.equal(git(dir, 'log', '-1', '--format=%s', 'feat/old-1-x'), 'only here');
      assert.match(t.output(), /it has changed while it was looked at/);
    }
  });

  test('a commit made once it lies in the trash brings it back whole', async () => {
    let sha = '';
    let commit = () => {};
    const t = vm([links(card(12, 'Done'))], {
      answers: ['y'],
      github: onAsk(
        3,
        () => sha,
        () => commit(),
      ),
    });
    const dir = t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    sha = git(tree, 'rev-parse', 'HEAD');
    commit = () => {
      assert.equal(existsSync(tree), false);
      const later = git(dir, 'commit-tree', '-p', sha, '-m', 'only here', `${sha}^{tree}`);
      git(dir, 'update-ref', 'refs/heads/feat/link-12-health', later);
    };
    assert.equal(await t.prune(), 1);
    assert.match(t.stderr(), /LINK-12 was kept: it has changed while it was looked at now\./);
    assert.equal(git(tree, 'status', '--porcelain'), '');
    assert.equal(git(tree, 'log', '-1', '--format=%s'), 'only here');
    assert.deepEqual(inTrash(t), []);
  });

  test('when its old path is taken by then, it stays in the trash and is named, now and later', async () => {
    let sha = '';
    let change = () => {};
    const t = vm([links()], {
      answers: ['y'],
      github: onAsk(
        3,
        () => sha,
        () => change(),
      ),
    });
    const dir = t.clone(OLD);
    sha = git(t.build(OLD, 'feat/old-1-x'), 'rev-parse', 'HEAD');
    change = () => {
      const [moved] = inTrash(t);
      writeFileSync(join(trashOf(t), moved, '0', 'new.txt'), 'only here');
      mkdirSync(dir);
    };
    assert.equal(await t.prune(), 1);
    assert.match(
      t.stderr(),
      /old-app was kept: main has uncommitted changes now\. Its old place is taken, so it is in ~\S+/,
    );
    const [moved] = inTrash(t);
    assert.match(moved, /^moved-/);
    assert.ok(existsSync(join(trashOf(t), moved, '0', 'new.txt')));
    assert.ok((await workOnlyHere(t.vm)).some(({ what }) => what.includes(moved)));
    t.boards.push({ key: 'old', repo: OLD });
    rmSync(dir, { recursive: true });
    mkdirSync(dir);
    await t.prune();
    assert.match(t.output(), /old-app {3}was moved to ~\S+ by a prune that was cut off, and its old place is taken\n/);
  });

  test('a worktree made at its old path by then keeps its branch and what git has on it', async () => {
    let sha = '';
    let add = () => {};
    const t = vm([links(card(12, 'Done'))], {
      answers: ['y'],
      github: onAsk(
        3,
        () => sha,
        () => add(),
      ),
    });
    const dir = t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    sha = git(tree, 'rev-parse', 'HEAD');
    add = () => void git(dir, 'worktree', 'add', '-q', '-f', tree, 'feat/link-12-health');
    assert.equal(await t.prune(), 0, t.output());
    assert.equal(git(tree, 'symbolic-ref', '--short', 'HEAD'), 'feat/link-12-health');
    assert.equal(git(tree, 'rev-parse', 'HEAD'), sha);
    assert.deepEqual(inTrash(t), []);
  });

  test('what is found inside is named by the place it went back to', async () => {
    for (const repo of [LINKS, OLD]) {
      let sha = '';
      let change = () => {};
      const t = vm([links(card(12, 'Done'))], {
        answers: ['y'],
        github: onAsk(
          3,
          () => sha,
          () => change(),
        ),
      });
      const dir = t.clone(repo);
      const tree = t.build(repo, 'feat/link-12-a$b');
      sha = git(tree, 'rev-parse', 'HEAD');
      const at = repo === LINKS ? tree : dir;
      change = () => hermeticGit(['init', '-q', join(trashOf(t), inTrash(t)[0], '0', 'inner')]);
      assert.equal(await t.prune(), 1);
      const inner = join(at, 'inner', '.git');
      const shown = repo === LINKS ? `"${inner.replace('$', '\\$')}"` : inner.replace(t.home, '~');
      assert.ok(t.stderr().includes(`holds another git repo: ${shown} now.`), t.stderr());
      assert.ok(existsSync(join(at, 'inner')));
    }
  });

  test('what a killed run had moved and not judged goes back, and is judged', async () => {
    const t = vm([links(card(12, 'Done'))], { answers: [''] });
    t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    writeFileSync(join(tree, 'new.txt'), 'only here');
    const dir = join(trashOf(t), 'moved-abcdef');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'note.json'), JSON.stringify({ name: 'LINK-12', what: 'code files', from: [tree] }));
    renameSync(tree, join(dir, '0'));
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.output(), /LINK-12 {3}Done, but has uncommitted changes\n/);
    assert.ok(existsSync(join(tree, 'new.txt')));
    assert.deepEqual(inTrash(t), []);
  });

  test('a note in the trash can not send a folder anywhere else', async () => {
    const t = vm([links()]);
    const outside = join(t.home, 'outside');
    const dir = join(trashOf(t), 'moved-abcdef');
    mkdirSync(join(dir, '0'), { recursive: true });
    writeFileSync(join(dir, 'note.json'), JSON.stringify({ name: 'x', what: 'y', from: [outside] }));
    await t.prune();
    assert.match(t.output(), /a prune that was cut off, and its old place isn't one of temper's\n/);
    assert.equal(existsSync(outside), false);
    assert.ok(existsSync(join(dir, '0')));
  });
});

describe('what else lies in the trash', { concurrency: 4 }, () => {
  test('only a folder of its own counts there: a file or a link is kept and named, whatever its name', async () => {
    const t = vm([links()]);
    const outside = join(t.home, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'mine'), '');
    mkdirSync(trashOf(t), { recursive: true });
    for (const name of ['moved-a', 'judged-b', 'notes.txt']) writeFileSync(join(trashOf(t), name), 'only here');
    symlinkSync(outside, join(trashOf(t), 'moved-c'));
    assert.equal(await t.prune(), 0, t.output());
    for (const name of ['moved-a', 'judged-b', 'notes.txt', 'moved-c']) {
      const line = `${name} +isn't a folder that temper made: ~/.local/share/temper-watch/pruned/${name}\n`;
      assert.match(t.output(), new RegExp(line));
    }
    assert.match(t.output(), /Nothing to delete\.$/);
    assert.equal(inTrash(t).length, 4);
    assert.ok(existsSync(join(outside, 'mine')));
  });

  // As a run that was cut off leaves it.
  const moved = (t: World, name: string, from: string) => {
    const dir = join(trashOf(t), name);
    mkdirSync(join(dir, '0'), { recursive: true });
    writeFileSync(join(dir, '0', 'new.txt'), 'only here');
    writeFileSync(join(dir, 'note.json'), JSON.stringify({ name: from, what: 'code files', from: [from] }));
    return dir;
  };

  test('why one stays there is said: its note, or its old place', async () => {
    const t = vm([links()]);
    const dir = t.clone(LINKS);
    writeFileSync(join(moved(t, 'moved-note', dir), 'note.json'), '{');
    moved(t, 'moved-gone', join(dir, '..', 'gone', 'link-1-a'));
    moved(t, 'moved-taken', dir);
    writeFileSync(join(moved(t, 'moved-more', join(dir, '..', 'free')), 'more'), '');
    assert.equal(await t.prune(), 0, t.output());
    for (const [name, why] of [
      ['note', "its note can't be read"],
      ['gone', 'the folder it was in is gone'],
      ['taken', 'its old place is taken'],
      ['more', "it holds something that its note doesn't name"],
    ]) {
      const line = `was moved to ~/.local/share/temper-watch/pruned/moved-${name} by a prune that was cut off, and ${why}\n`;
      assert.ok(t.output().includes(line), `${name}\n${t.output()}`);
    }
  });

  test("a folder that can't be read or put back is kept and named, and the rest goes", async () => {
    const t = vm([links(card(12, 'Done'))], { answers: ['y'] });
    const dir = t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    const closed = moved(t, 'moved-closed', join(dir, '.claude', 'worktrees', 'link-1-a'));
    const owner = dirname(cloneDir(t.home, 'shut/app'));
    mkdirSync(owner);
    const stuck = moved(t, 'moved-stuck', join(owner, 'app'));
    chmodSync(closed, 0);
    chmodSync(owner, 0o555);
    const code = await t.prune();
    chmodSync(closed, 0o755);
    chmodSync(owner, 0o755);
    assert.equal(code, 0, t.output());
    const at = '~/.local/share/temper-watch/pruned';
    assert.match(
      t.output(),
      new RegExp(
        `moved-closed +was moved to ${at}/moved-closed by a prune that was cut off, and it can't be read: EACCES`,
      ),
    );
    assert.match(
      t.output(),
      new RegExp(`was moved to ${at}/moved-stuck by a prune that was cut off, and it can't be put back: EACCES`),
    );
    assert.equal(existsSync(tree), false);
    for (const kept of [closed, stuck]) assert.ok(existsSync(join(kept, '0', 'new.txt')));
  });
});

describe('clones on another disk than the trash', { concurrency: 4 }, () => {
  test('are said to be, and kept, instead of offered by every run', async () => {
    const t = vm([links(card(12, 'Done'), card(13, 'Done'))], { answers: ['y'] });
    const dir = t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-health');
    git(dir, 'branch', 'feat/link-13-x', 'origin/main');
    const old = t.clone('gatebolt/old-app');
    onAnotherDisk(dirname(dirname(dir)));
    assert.equal(await t.prune(), 0, t.output());
    const why = 'on another disk than ~/.local/share/temper-watch/pruned, so temper prune can.t delete it';
    assert.match(t.output(), new RegExp(`LINK-12 +Done, but is ${why}\\n`));
    assert.match(t.output(), new RegExp(`old-app +repo unlinked, but is ${why}\\n`));
    assert.match(t.stdout(), /Deleted 1 item/);
    assert.deepEqual(t.branches(LINKS), ['feat/link-12-health', 'main']);
    for (const kept of [tree, old]) assert.ok(existsSync(kept));
  });

  test('also when both are folders of one disk that is mounted twice', () => {
    const t = vm([]);
    mkdirSync(trashOf(t), { recursive: true });
    const repos = dirname(dirname(cloneDir(t.home, LINKS)));
    mkdirSync(join(repos, 'a'), { recursive: true });
    assert.equal(isElsewhere(t.home, repos, [t.home]), false);
    assert.equal(isElsewhere(t.home, repos, [t.home, repos]), true);
    assert.equal(isElsewhere(t.home, join(repos, 'a'), [repos, trashOf(t)]), true);
  });
});

test('when one of the folders to move to the trash is missing, those moved before it go back', () => {
  const t = vm([]);
  const clone = t.clone(LINKS);
  const from = [clone, mirrorDir(t.home, 'gatebolt/gone')];
  assert.throws(() => moveAside(t.home, { name: LINKS, what: 'repo', from }), { code: 'ENOENT' });
  assert.ok(existsSync(join(clone, 'README.md')));
  assert.equal(existsSync(trashOf(t)), false);
});

describe('which card a worktree belongs to', { concurrency: 4 }, () => {
  test("a Blocked card's folder with a Done card's branch in it stays", async () => {
    const t = vm([links(card(12, 'Done'), card(5, 'Blocked'))]);
    t.clone(LINKS);
    t.build(LINKS, 'feat/link-5-live');
    const done = t.build(LINKS, 'feat/link-12-health');
    const folder = join(dirname(done), 'link-5-live');
    git(cloneDir(t.home, LINKS), 'worktree', 'remove', done);
    git(folder, 'checkout', '-q', 'feat/link-12-health');
    await t.prune();
    assert.match(t.output(), /LINK-12 +Done, but its branch is checked out in LINK-5's folder\n/);
    assert.doesNotMatch(t.output(), new RegExp(LIST));
    assert.ok(existsSync(folder));
  });

  test("an entry rewritten to name another card's folder doesn't give that folder away", async () => {
    for (const folderName of ['link-5-live', 'plain']) {
      const t = vm([links(card(12, 'Done'), card(5, 'Blocked'))], { answers: ['y'] });
      const dir = t.clone(LINKS);
      t.build(LINKS, 'feat/link-12-health');
      const live = t.build(LINKS, `feat/${folderName}`);
      writeFileSync(join(dir, '.git', 'worktrees', 'link-12-health', 'gitdir'), `${join(live, '.git')}\n`);
      await t.prune();
      assert.doesNotMatch(t.output(), new RegExp(LIST), folderName);
      assert.ok(existsSync(join(live, 'work.txt')));
    }
  });

  test('a card whose worktrees folder is gone has only its branch left', async () => {
    const t = vm([links(card(12, 'Done'))], { answers: ['y'] });
    const dir = t.clone(LINKS);
    t.build(LINKS, 'feat/link-12-health');
    rmSync(join(dir, '.claude'), { recursive: true });
    assert.equal(await t.prune(), 0, t.output());
    assert.deepEqual(t.branches(LINKS), ['main']);
  });

  test("a folder's name can't add a row to the list", async () => {
    const t = vm([links(card(12, 'Done'))]);
    const dir = t.clone(LINKS);
    const fake = 'x\n  LINK-99   Done   code files   1 GB';
    const trees = join(dir, '.claude', 'worktrees');
    mkdirSync(join(trees, fake), { recursive: true });
    writeFileSync(join(trees, fake, 'x'), '');
    git(dir, 'worktree', 'move', t.build(LINKS, 'feat/link-12-health'), join(trees, `link-12-${fake}`));
    writeFileSync(join(trees, `link-12-${fake}`, 'new.txt'), '');
    await t.prune();
    assert.match(t.output(), /see them: .*LINK-99/);
    assert.doesNotMatch(t.output(), /\n {2}LINK-99/);
  });
});

describe('an unlinked repo', { concurrency: 4 }, () => {
  const OLD = 'gatebolt/old-app';
  const keeps = async (t: World, says: RegExp) => {
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.output(), says);
    assert.doesNotMatch(t.output(), new RegExp(LIST));
    assert.ok(existsSync(cloneDir(t.home, OLD)));
  };

  test('is kept for any branch, stash, change or tag that is only here', async () => {
    const branch = vm([links()]);
    branch.clone(OLD);
    const tree = branch.build(OLD, 'feat/old-1-x', 'nowhere');
    git(cloneDir(branch.home, OLD), 'worktree', 'remove', tree);
    await keeps(
      branch,
      /old-app {3}repo unlinked, but feat\/old-1-x has 1 commit that was never pushed\n +see it: git -C \S+ log feat\/old-1-x/,
    );

    const changed = vm([links()]);
    writeFileSync(join(changed.clone(OLD), 'README.md'), 'changed');
    await keeps(changed, /repo unlinked, but main has uncommitted changes\n/);

    const stash = vm([links()]);
    const dir = stash.clone(OLD);
    writeFileSync(join(dir, 'README.md'), 'changed');
    git(dir, 'stash', '-q');
    await keeps(stash, /repo unlinked, but it has a stash\n/);

    const tag = vm([links()]);
    const tagged = tag.clone(OLD);
    git(tagged, 'checkout', '-q', '--detach');
    tag.commit(tagged, 'later');
    git(tagged, 'tag', 'keep');
    git(tagged, 'checkout', '-q', 'main');
    await keeps(tag, /repo unlinked, but refs\/tags\/keep has 1 commit that was never pushed\n/);
  });

  test('a line that only changed case, or is written as a link, is still linked', async () => {
    for (const board of [
      { key: 'old', repo: 'GateBolt/Old-App' },
      { key: 'old', repo: OLD, line: `GitHub: https://github.com/${OLD}` },
    ]) {
      const t = vm([board]);
      t.clone(OLD);
      await keeps(t, /Nothing to delete\.$/);
    }
  });

  test("a line that can't be read keeps every repo that seems unlinked", async () => {
    const t = vm([{ key: 'old', repo: null, line: 'GitHub: the old app' }]);
    t.clone(OLD);
    await keeps(t, /repo unlinked, but the GitHub: line of the Kaneo project old board can't be read/);
  });

  test('one that GitHub moved to a linked repo is kept', async () => {
    const moved: Route = (path) => (path === `/repos/${OLD}` ? json(repoBody(LINKS)) : undefined);
    const t = vm([links()], { github: moved });
    t.clone(OLD);
    await keeps(t, /repo unlinked, but it is now gatebolt\/links on GitHub, which is linked\n/);
  });

  test('one that a linked repo is called now is kept too', async () => {
    const moved: Route = (path) => (path === `/repos/${LINKS}` ? json(repoBody(OLD)) : undefined);
    const t = vm([links()], { github: moved });
    t.clone(OLD);
    await keeps(t, /repo unlinked, but gatebolt\/links, which is linked, is now gatebolt\/old-app on GitHub\n/);

    const unshown: Route = (path) => (path === `/repos/${LINKS}` ? json({ message: 'Not Found' }, 404) : undefined);
    const unsure = vm([links()], { github: unshown });
    unsure.clone(OLD);
    await keeps(
      unsure,
      /repo unlinked, but temper can't tell whether it is gatebolt\/links under another name: GitHub/,
    );
  });

  test('a commit that only its mirror has is work', async () => {
    const t = vm([links()]);
    const dir = t.clone(OLD);
    const tree = t.build(OLD, 'feat/old-1-x', 'nowhere');
    const mirror = mirrorDir(t.home, OLD);
    git(mirror, 'fetch', '-q', dir, '+refs/heads/feat/old-1-x:refs/temper/incoming/feat/old-1-x');
    git(dir, 'worktree', 'remove', tree);
    git(dir, 'branch', '-q', '-D', 'feat/old-1-x');
    await keeps(
      t,
      /repo unlinked, but its mirror's feat\/old-1-x has 1 commit that was never pushed\n +see it: git --git-dir \S+old-app\.git log refs\/temper\/incoming\/feat\/old-1-x\n/,
    );
    assert.ok(existsSync(mirror));
  });

  test("one that GitHub doesn't show may be the last copy", async () => {
    const t = vm([links()], { github: () => json({ message: 'Not Found' }, 404) });
    t.clone(OLD);
    await keeps(t, /repo unlinked, but GitHub doesn't show gatebolt\/old-app to this token/);
  });

  test('a mirror alone is offered, and a symlink in its place or in its path is not', async () => {
    const t = vm([links()], { answers: ['y'] });
    rmSync(t.clone(OLD), { recursive: true });
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.output(), /old-app {3}repo unlinked {3}its mirror/);
    assert.equal(existsSync(mirrorDir(t.home, OLD)), false);

    for (const at of [mirrorDir, cloneDir, (home: string, repo: string) => dirname(cloneDir(home, repo))]) {
      const linked = vm([links()]);
      linked.clone(OLD);
      const path = at(linked.home, OLD);
      const elsewhere = join(linked.home, 'elsewhere');
      renameSync(path, elsewhere);
      symlinkSync(elsewhere, path);
      await keeps(linked, /repo unlinked, but .* is a symlink, not a folder\n/);
      assert.ok(readdirSync(elsewhere).length);
    }
  });
});

describe('two boards', { concurrency: 4 }, () => {
  const twice = (...cards: Card[]): Board => ({ key: 'link', repo: 'gatebolt/site', cards });

  test("with one key: a worktree is judged by its repo's board, Docker and state by both", async () => {
    const t = vm([links(), twice(card(7, 'In Progress'))], { answers: ['y'] });
    t.clone(LINKS);
    t.clone('gatebolt/site');
    const gone = t.build(LINKS, 'feat/link-7-a');
    const live = t.build('gatebolt/site', 'feat/link-7-b');
    t.cardFiles('LINK-7');
    t.docker('temper-link-7-card');
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.output(), /LINK-7 \(gatebolt\/links\) {3}deleted in Kaneo {3}code files/);
    assert.equal(existsSync(gone), false);
    assert.ok(existsSync(live));
    assert.equal(t.cardsLeft().length, 5);
    assert.deepEqual(t.dockerLeft(), ['temper-link-7-card']);
  });

  test("one that can't be read: its repo is left alone, and nothing counts as deleted", async () => {
    const t = vm([links(card(12, 'Done')), { ...twice(), key: 'site', broken: true }], { answers: ['y'] });
    t.clone(LINKS);
    t.clone('gatebolt/site');
    const done = t.build(LINKS, 'feat/link-12-a');
    const maybe = t.build(LINKS, 'feat/link-7-a');
    const unread = t.build('gatebolt/site', 'feat/site-1-a');
    t.docker('temper-site-1-card', 'temper-link-7-card');
    assert.equal(await t.prune(), 1, t.output());
    assert.match(
      t.output(),
      /gatebolt\/site: its board in Kaneo couldn't be read \(it broke\), so it was left alone\./,
    );
    assert.deepEqual([done, maybe, unread].map(existsSync), [false, true, true]);
    assert.equal(t.dockerLeft().length, 2);
  });
});

describe('Kaneo', { concurrency: 4 }, () => {
  test('out of reach, or with part of the list of projects failing: nothing is deleted, exit 1', async () => {
    const down: Route = () => new TypeError('fetch failed');
    const half: Route = (path) => {
      if (path === '/api/workspace') return json([{ id: 'ws1' }, { id: 'ws2' }]);
      return path.endsWith('=ws2') ? json({ message: 'it broke' }, 500) : undefined;
    };
    const none: Route = (path) => (path === '/api/workspace' ? json([]) : undefined);
    const refused: Route = (path) => (path === SIGN_IN ? refusal(401, 'INVALID_EMAIL_OR_PASSWORD') : undefined);
    for (const [kaneo, says] of [
      [down, /can't reach Kaneo/],
      [refused, /the email or the password is wrong\n {6}Fix: temper rotate kaneo/],
      [half, /it broke/],
      [none, /AI Snr Dev is in no workspace, so Kaneo can't say which repos are linked\./],
    ] as [Route, RegExp][]) {
      const t = vm([links(card(12, 'Done'))], { kaneo });
      t.clone(LINKS);
      const old = t.clone('gatebolt/old-app');
      const tree = t.build(LINKS, 'feat/link-12-a');
      assert.equal(await t.prune(), 1);
      assert.match(t.output(), says);
      assert.match(t.output(), /Nothing was deleted\.$/);
      assert.ok(existsSync(tree) && existsSync(old));
      assert.equal(readPause(t.home), null);
    }
  });

  test('each reading of Kaneo is one sign-in, which ends with it', async () => {
    const t = vm([links(card(12, 'Done')), { key: 'site', repo: 'gatebolt/site', broken: true }]);
    t.clone(LINKS);
    t.build(LINKS, 'feat/link-12-a');
    const signIns = () => t.asked.filter((a) => a.url.endsWith(SIGN_IN)).length;
    whileAsked(t, () => assert.deepEqual([signIns(), t.open()], [1, 0]));
    await t.prune();
    assert.deepEqual([signIns(), t.open()], [2, 0]);
  });

  test('a board that can not be read is no clean bill: exit 1', async () => {
    const t = vm([{ ...links(card(12, 'Done')), broken: true }]);
    t.clone(LINKS);
    t.build(LINKS, 'feat/link-12-a');
    assert.equal(await t.prune(), 1);
    assert.match(t.output(), /links: its board in Kaneo couldn't be read \(it broke\), so it was left alone\./);
    assert.doesNotMatch(t.output(), /Nothing to delete\./);
    for (const options of [{ tty: false }, { answers: [''] }] as Options[]) {
      const both = vm([links(card(12, 'Done')), { key: 'site', repo: 'gatebolt/site', broken: true }], options);
      both.clone(LINKS);
      both.build(LINKS, 'feat/link-12-a');
      assert.equal(await both.prune(), 1);
      assert.match(both.output(), new RegExp(LIST));
    }
  });

  test('a board that breaks while the question is open is said to', async () => {
    const t = vm([links(card(12, 'Done'))]);
    t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-a');
    whileAsked(t, () => (t.boards[0].broken = true));
    assert.equal(await t.prune(), 1);
    assert.match(t.stderr(), /LINK-12 was kept: Kaneo couldn't be read \(it broke\)\./);
    assert.ok(existsSync(tree));
  });

  test('out of reach once the question is answered: nothing is deleted, exit 1', async () => {
    let isDown = false;
    const t = vm([links(card(12, 'Done'))], { kaneo: () => (isDown ? new TypeError('fetch failed') : undefined) });
    t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-12-a');
    whileAsked(t, () => (isDown = true));
    assert.equal(await t.prune(), 1);
    assert.match(t.output(), /Nothing was deleted\.$/);
    assert.ok(existsSync(tree));
  });
});

describe('whether a repo is unlinked', { concurrency: 4 }, () => {
  const OLD = 'gatebolt/old-app';
  const NOT_SEEN =
    /\n {2}old-app {3}AI Snr Dev can't see its board: run \/temper:setup in that repo to invite it, or, if the board was deleted, remove its Board: line\n/;
  const md = (board: string) => `# temper\n\n- Gates: none\n- Board: ${board}\n- GitHub: ${OLD}\n`;
  const withCard = (t: ReturnType<typeof vm>) => {
    t.cardFiles('OLD-3');
    t.docker('temper-old-3-card');
  };

  test('not when its board is one that the bot can not see: it stays, as does what may be its cards', async () => {
    for (const status of [404, 403]) {
      const kaneo: Route = (path) => (path === '/api/project/p-hidden' ? json({}, status) : undefined);
      const t = vm([links(card(12, 'Done'))], { answers: ['y'], kaneo });
      t.clone(LINKS);
      const tree = t.build(LINKS, 'feat/link-12-a');
      const old = t.clone(OLD, md('kaneo project p-hidden'));
      withCard(t);
      assert.equal(await t.prune(), 0, t.output());
      assert.match(t.output(), NOT_SEEN);
      assert.doesNotMatch(t.output(), /unlinked|not in a linked Kaneo project/);
      assert.equal(existsSync(tree), false, 'what is known to be finished still goes');
      assert.ok(existsSync(old));
      assert.equal(t.cardsLeft().length, 5);
      assert.deepEqual(t.dockerLeft(), ['temper-old-3-card']);
    }
  });

  test('not when Kaneo fails to say, or the Board: line is not one temper writes', async () => {
    for (const [board, says] of [
      ['kaneo project p-broken', /old-app {3}its board can't be read: it broke\n/],
      ['trello 12', /old-app {3}its board can't be read: \.claude\/temper\.md names none that temper knows\n/],
    ] as [string, RegExp][]) {
      const kaneo: Route = (path) =>
        path === '/api/project/p-broken' ? json({ message: 'it broke' }, 500) : undefined;
      const t = vm([links()], { kaneo });
      const old = t.clone(OLD, md(board));
      withCard(t);
      assert.equal(await t.prune(), 0, t.output());
      assert.match(t.output(), says);
      assert.match(t.output(), /Nothing to delete\.$/);
      assert.ok(existsSync(old));
    }
  });

  test('when its board names another repo, or none, or it has no board at all', async () => {
    for (const [board, description] of [
      [md('kaneo project p-old'), 'GitHub: gatebolt/elsewhere'],
      [md('kaneo project p-old'), null],
      ['# temper\n\n- Gates: none\n', null],
      [undefined, null],
    ] as [string | undefined, string | null][]) {
      const kaneo: Route = (path) => (path === '/api/project/p-old' ? json({ id: 'p-old', description }) : undefined);
      const t = vm([links()], { answers: ['y'], kaneo });
      const old = t.clone(OLD, board);
      t.cardFiles('OLD-3');
      assert.equal(await t.prune(), 0, t.output());
      assert.match(t.output(), /old-app +repo unlinked +its whole clone/);
      assert.match(t.output(), /OLD-3 +not in a linked Kaneo project +logs and settings/);
      assert.equal(existsSync(old), false);
    }
  });

  test('not any more when the bot loses sight of its board while the question is open', async () => {
    let isGone = false;
    const kaneo: Route = (path) => {
      if (path !== '/api/project/p-old') return undefined;
      return isGone ? json({}, 404) : json({ id: 'p-old', description: 'GitHub: gatebolt/elsewhere' });
    };
    const t = vm([links()], { kaneo });
    const old = t.clone(OLD, md('kaneo project p-old'));
    whileAsked(t, () => (isGone = true));
    assert.equal(await t.prune(), 1);
    assert.match(t.stderr(), /old-app was kept: AI Snr Dev can't see its board/);
    assert.ok(existsSync(old));
  });
});

describe('a change while the question is open', { concurrency: 4 }, () => {
  const both = () => {
    const t = vm([links(card(1, 'Done'), card(2, 'Done'))]);
    t.clone(LINKS);
    return { ...t, first: t.build(LINKS, 'feat/link-1-a'), second: t.build(LINKS, 'feat/link-2-a') };
  };

  test('new work, or a card that left Done, is kept and named, and the rest goes', async () => {
    for (const [change, says] of [
      [(t) => writeFileSync(join(t.first, 'new.txt'), ''), /LINK-1 was kept: it has uncommitted changes now\./],
      [(t) => t.commit(t.first, 'later'), /LINK-1 was kept: it has 1 commit that was never pushed now\./],
      [(t) => (t.boards[0].cards![0].column = 'Ready'), /LINK-1 was kept: it isn't finished any more\./],
    ] as [(t: ReturnType<typeof both>) => void, RegExp][]) {
      const t = both();
      whileAsked(t, () => change(t));
      assert.equal(await t.prune(), 1);
      assert.match(t.stderr(), says);
      assert.match(t.stdout(), /Deleted 1 item and freed /);
      assert.deepEqual([t.first, t.second].map(existsSync), [true, false]);
    }
  });

  test('a symlink put in place of a worktree is not followed', async () => {
    const t = both();
    const elsewhere = join(t.home, 'elsewhere');
    whileAsked(t, () => {
      renameSync(t.first, elsewhere);
      symlinkSync(elsewhere, t.first);
    });
    assert.equal(await t.prune(), 1);
    assert.match(t.stderr(), /LINK-1 was kept: its worktree is a symlink now\./);
    assert.ok(existsSync(join(elsewhere, 'work.txt')));
    assert.equal(existsSync(t.second), false);
  });

  test('Ctrl-C while deleting ends with the item at work, which goes back or is gone', async () => {
    // GitHub is asked about each commit for the list, then for each card after the answer and once more in the trash.
    for (const [nth, says, left] of [
      [4, /\nNothing was deleted\.$/, [true, true]],
      [5, /\nDeleted 1 item and freed /, [false, true]],
    ] as [number, RegExp, boolean[]][]) {
      const t = both();
      t.answers.push('y');
      const { push } = t.asked;
      let commits = 0;
      t.asked.push = (...calls) => {
        if (calls[0].url.includes('/commits/') && ++commits === nth) t.cancel();
        return push.apply(t.asked, calls);
      };
      assert.equal(await t.prune(), 130);
      assert.match(t.stdout(), says);
      assert.deepEqual([t.first, t.second].map(existsSync), left);
      assert.deepEqual(inTrash(t), []);
      assert.equal(readPause(t.home), null);
    }
  });

  test('a land that began in the repo keeps it', async () => {
    const t = both();
    t.runs({ ticket: 'OTHER-1', phase: 'land' });
    t.boards.push({ key: 'other', repo: 'gatebolt/other', cards: [card(1, 'In Progress')] });
    whileAsked(t, () => t.report({ version: '0.17.0', current: { ...LINK_20, phase: 'land' }, watcherPaused: null }));
    t.boards[0].cards!.push(card(20, 'In Progress'));
    assert.equal(await t.prune(), 1);
    assert.match(t.stderr(), /LINK-1 was kept: gatebolt\/links is being built in now\./);
    assert.ok(existsSync(t.first) && existsSync(t.second));
  });

  test("one that can't be deleted is named, the rest goes, exit 1", async () => {
    const t = both();
    t.docker('temper-link-1-card');
    writeFileSync(join(t.home, 'docker-stuck'), '');
    t.answers.push('y');
    assert.equal(await t.prune(), 1);
    assert.match(t.stderr(), /^LINK-1's Docker containers couldn't be deleted: Docker still has some of them\.$/m);
    assert.match(t.stdout(), /Deleted 2 items and freed /);
  });

  test('Ctrl-C at the question deletes nothing and lifts the pause', async () => {
    const t = both();
    t.answers.push(new Cancelled() as never);
    assert.equal(await t.prune(), 130);
    assert.ok(existsSync(t.first));
    assert.equal(readPause(t.home), null);
    assert.equal(lockHolder(t.home), null);
  });
});

describe('Docker', { concurrency: 4 }, () => {
  test("lists only the names temper gives a card's projects", async () => {
    const t = vm([]);
    t.docker(
      'temper-link-9-card',
      'temper-link-9-land',
      'temper-link-9-card',
      'temper-kaneo',
      'links',
      'temper-link-9-x',
    );
    assert.deepEqual(await composeProjects(t.vm), ['temper-link-9-card', 'temper-link-9-land']);
  });

  test('finds a project of which only images are left, and no other image', async () => {
    const docker = `
case "$*" in
  'image ls -q --filter label=com.docker.compose.project') printf 'id-1\\nid-2\\nid-1\\n' ;;
  'image inspect --format {{index .Config.Labels "com.docker.compose.project"}} id-1 id-2')
    printf 'temper-link-9-card\\nkaneo\\n' ;;
  'ps '*|'network ls '*|'volume ls '*) ;;
  *) echo "fake docker: $*" >&2; exit 64 ;;
esac`;
    const t = vm([], { programs: { docker } });
    assert.deepEqual(await composeProjects(t.vm), ['temper-link-9-card']);
  });

  test('a project is matched by the name its card gives it, and one of no known card stays', async () => {
    const boards: Board[] = [
      { key: 'my.app', repo: LINKS, cards: [card(3, 'Done'), card(4, 'Blocked')] },
      { key: 'my-app', repo: 'gatebolt/site', cards: [card(5, 'Done')] },
    ];
    const t = vm(boards, { answers: ['y'] });
    const live = ['temper-my-app-4-card', 'temper-my-app-6-card', 'temper-other-1-card'];
    t.docker('temper-my-app-3-card', 'temper-my-app-5-land', ...live, 'temper-gone-2-card');
    t.cardFiles('GONE-2');
    assert.equal(await t.prune(), 0, t.output());
    assert.deepEqual(t.dockerLeft(), live);
  });

  test('missing, or without its daemon, is nothing to list', async () => {
    for (const docker of [GONE, 'exit 1']) {
      const t = vm([links(card(9, 'Done'))], { programs: { docker } });
      assert.equal(await t.prune(), 0);
      assert.match(t.output(), /Nothing to delete\.$/);
    }
  });

  test('alone it is offered without a size', async () => {
    const t = vm([links(card(9, 'Done'))], { answers: ['y'] });
    t.docker('temper-link-9-card');
    assert.equal(await t.prune(), 0);
    assert.match(t.output(), /size unknown\n\nDelete 1 item\?\nDeleted 1 item\.$/);
    assert.deepEqual(t.dockerLeft(), []);
  });
});

describe('beside a watcher', { concurrency: 4 }, () => {
  const busy = (...more: Board[]) => {
    const t = vm([links(card(20, 'In Progress'), card(12, 'Done')), ...more], { answers: ['y'] });
    t.clone(LINKS);
    return { ...t, tree: t.build(LINKS, 'feat/link-12-a') };
  };

  test("does not wait for the card being built, and leaves its repo and that card's Docker alone", async () => {
    const t = busy(
      { key: 'site', repo: 'gatebolt/site', cards: [card(1, 'Done')] },
      { key: 'more', repo: 'gatebolt/more' },
    );
    t.clone('gatebolt/site');
    const site = t.build('gatebolt/site', 'feat/site-1-a');
    t.docker('temper-link-20-card');
    t.cardFiles('LINK-12');
    t.runs(LINK_20);
    const { confirm } = t.vm.term;
    t.vm.term.confirm = async (question) => {
      assert.deepEqual(readPause(t.home), { since: new Date(NOON).toISOString(), by: 'prune', pid: process.pid });
      assert.equal(lockHolder(t.home)?.by, 'prune');
      return confirm(question);
    };
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.output(), /gatebolt\/links is being built in, so it was left alone\./);
    assert.doesNotMatch(t.output(), /LINK-12|LINK-20|Waiting/);
    assert.deepEqual([t.tree, site].map(existsSync), [true, false]);
    assert.equal(t.cardsLeft().length, 5);
    assert.deepEqual(t.dockerLeft(), ['temper-link-20-card']);
    assert.equal(readPause(t.home), null);
    assert.equal(lockHolder(t.home), null);
  });

  test('a current card that is on no board leaves every repo alone', async () => {
    const t = busy();
    t.clone('gatebolt/old-app');
    t.runs({ ...LINK_20, ticket: 'NEW-1' });
    assert.equal(await t.prune(), 0);
    assert.match(
      t.output(),
      /NEW-1 is being built, and Kaneo doesn't say in which repo, so every repo was left alone\./,
    );
    assert.match(t.output(), /Nothing to delete\.$/);
    assert.ok(existsSync(t.tree));
  });

  test('without a current card it waits until the watcher has seen the pause', async () => {
    const t = busy();
    t.runs(null);
    const { sleep } = t.vm;
    let naps = 0;
    t.vm.sleep = async (ms, options) => {
      assert.doesNotMatch(t.output(), /LINK-12/);
      if (++naps === 2)
        t.report({ version: '0.17.0', current: null, watcherPaused: { since: readPause(t.home)!.since } });
      return sleep(ms, options);
    };
    assert.equal(await t.prune(), 0, t.output());
    assert.equal(naps, 2);
    assert.equal(existsSync(t.tree), false);
  });

  test('a watcher that runs from another copy of temper is waited for all the same', async () => {
    const t = busy();
    t.runs(null);
    writeFileSync(unitPath(t.home), '[Service]\nExecStart="/old/node" "/old/copy/bin/temper" "run"\n');
    const { sleep } = t.vm;
    t.vm.sleep = async (ms, options) => {
      t.report({ version: '0.18.0', current: null, watcherPaused: { since: readPause(t.home)!.since } });
      return sleep(ms, options);
    };
    assert.equal(await t.prune(), 0, t.output());
    assert.match(t.output(), /^Waiting for the watcher to finish its round/);
    assert.equal(existsSync(t.tree), false);
  });

  test("a stopped watcher needs no wait, whatever it last reported, and the user's pause stays", async () => {
    const t = busy();
    t.runs(LINK_20);
    t.state.active = 'inactive';
    const pause = writePause(t.home, 'user', () => NOON - 60_000);
    assert.equal(await t.prune(), 0, t.output());
    assert.equal(existsSync(t.tree), false);
    assert.deepEqual(readPause(t.home), pause);
  });
});

describe('the helpers', { concurrency: 4 }, () => {
  test('workOnlyHere counts the commits GitHub lacks, and says so when it can not tell', async () => {
    const t = vm([]);
    t.clone(LINKS);
    const tree = t.build(LINKS, 'feat/link-1-a');
    assert.deepEqual(await workOnlyHere(t.vm), []);
    t.commit(tree, 'two');
    t.commit(tree, 'three');
    const work = (found: Awaited<ReturnType<typeof workOnlyHere>>) => found.map(({ branch, what }) => [branch, what]);
    assert.deepEqual(work(await workOnlyHere(t.vm)), [['feat/link-1-a', 'has 2 commits that were never pushed']]);
    const off = vm([], { github: () => new TypeError('fetch failed') });
    off.clone(LINKS);
    off.build(LINKS, 'feat/link-1-a');
    const [found, ...more] = await workOnlyHere(off.vm);
    assert.deepEqual(more, []);
    assert.equal(found.branch, 'feat/link-1-a');
    assert.match(found.what, /^temper can't tell whether GitHub has its commits: /);
    assert.ok(found.unsure);
  });

  test('measure adds up files, and follows no link', () => {
    const t = vm([]);
    const dir = join(t.home, 'sized');
    mkdirSync(join(dir, 'in'), { recursive: true });
    writeFileSync(join(dir, 'a'), 'x'.repeat(1000));
    writeFileSync(join(dir, 'in', 'b'), 'x'.repeat(500));
    writeFileSync(join(t.home, 'big'), 'x'.repeat(50_000));
    symlinkSync(join(t.home, 'big'), join(dir, 'link'));
    symlinkSync(t.home, join(dir, 'in', 'home'));
    assert.equal(measure(dir).bytes, 1500);
    writeFileSync(join(dir, 'shared'), 'x'.repeat(700));
    linkSync(join(dir, 'shared'), join(t.home, 'store'));
    assert.equal(measure(dir).bytes, 1500, 'deleting one name of a file frees nothing');
    assert.equal(measure(join(dir, 'link')).bytes, 0);
    assert.equal(measure(join(dir, 'missing')).bytes, 0);
  });

  test('workOnlyHere names every branch in every clone that exists only here', async () => {
    const t = vm([]);
    t.clone(LINKS);
    t.clone('gatebolt/site');
    t.build(LINKS, 'feat/link-1-a');
    t.build(LINKS, 'feat/link-2-a', 'nowhere');
    writeFileSync(join(t.build('gatebolt/site', 'fix/site-1-a', 'branch'), 'new.txt'), '');
    const found = await workOnlyHere(t.vm);
    assert.deepEqual(
      found.map(({ repo, branch, what }) => ({ repo, branch, what })),
      [
        { repo: LINKS, branch: 'feat/link-2-a', what: 'has 1 commit that was never pushed' },
        { repo: 'gatebolt/site', branch: 'fix/site-1-a', what: 'has uncommitted changes' },
      ],
    );
  });

  test("a folder that can't be opened counts as nothing", () => {
    const t = vm([]);
    const dir = join(t.home, 'closed');
    mkdirSync(dir);
    chmodSync(dir, 0);
    assert.equal(measure(dir).bytes, 0);
    chmodSync(dir, 0o700);
  });
});
