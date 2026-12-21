import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { keyNames } from '../lib/keys.ts';
import { cloneDir, shareDir, statePaths, trashDir } from '../lib/paths.ts';
import { lockHolder } from '../lib/vm/lock.ts';
import { main } from '../lib/vm/main.ts';
import { timerPath, unitPath, updateUnitPath, watchdogUnitPath } from '../lib/vm/service.ts';
import { Cancelled } from '../lib/vm/terminal.ts';
import { DOCKER, cloner, git, onAnotherDisk } from './helpers/clones.ts';
import { GONE, fakeVm, installed } from './helpers/fake-vm.ts';
import { botFile, json, refusal, repoBody, saveBot, web } from './helpers/fake-web.ts';
import type { Route } from './helpers/fake-web.ts';
import { stopAfter } from './helpers/stop-after.ts';
import { holdLock, temperProcess } from './helpers/temper-process.ts';
// @ts-expect-error plain JavaScript
import { sealProcessEnv } from './helpers/hermetic.mjs';

process.env.TZ = 'UTC';
sealProcessEnv();

const LINKS = 'gatebolt/links';
const OURS = keyNames(os.hostname());
const THEIRS = keyNames(`${os.hostname()}-2`);
const SESSION = '0a1b2c3d-0000';

type Options = Parameters<typeof fakeVm>[0] & { github?: Route; kaneo?: Route; wrong?: string[] };

// Every path under `dir`, links not followed.
function pathsUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const at = join(dir, name);
    return [at, ...(lstatSync(at).isDirectory() ? pathsUnder(at) : [])];
  });
}

// A VM that temper was set up on and that has built cards: a running watcher, a clone, transcripts, two keys in Kaneo.
function vm({ github, kaneo, wrong, programs, ...options }: Options = {}) {
  const onGithub = new Set<string>();
  const keys = [
    OURS.watcher(Date.UTC(2026, 11, 17)),
    OURS.session('LINK-12', SESSION),
    THEIRS.watcher(Date.UTC(2026, 11, 17)),
    'my laptop',
  ].map((name, n) => ({ id: `key-${n}`, name, start: 'kan' }));
  // What the service was when a key was deleted.
  const during: string[] = [];
  const net = web({
    repos: [LINKS],
    wrong,
    kaneo: (path, body) => {
      const given = kaneo?.(path, body);
      if (given) return given;
      if (path.startsWith('/api/auth/api-key/list')) return json({ apiKeys: keys, total: keys.length });
      if (path !== '/api/auth/api-key/delete') return undefined;
      during.push(t.state.active);
      keys.splice(
        keys.findIndex((k) => k.id === body?.keyId),
        1,
      );
      return json({ success: true });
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
  // The user's own, which no command may touch.
  for (const file of ['notes.txt', '.config/gh/hosts.yml', '.local/share/mine/a', '.local/state/mine/b']) {
    mkdirSync(dirname(join(t.home, file)), { recursive: true });
    writeFileSync(join(t.home, file), 'mine');
  }
  const docker = (...projects: string[]) =>
    writeFileSync(join(t.home, 'docker'), projects.map((p) => `${p}\n`).join(''));
  docker();
  mkdirSync(join(t.home, '.claude', 'projects'), { recursive: true });
  const own = pathsUnder(t.home);
  installed(t.home);
  t.state.enabled = true;
  t.state.active = 'active';
  saveBot(t.home);
  const { state, events } = statePaths(t.home);
  t.report({ version: '0.18.0', current: null, watcherPaused: null });
  writeFileSync(events, 'x'.repeat(5000));
  for (const id of ['a', 'b']) {
    mkdirSync(join(state, 'transcripts', 'LINK-12'), { recursive: true });
    writeFileSync(join(state, 'transcripts', 'LINK-12', `${id}.jsonl`), 'x'.repeat(10_000));
  }
  const repos = cloner(t.home, onGithub);
  repos.clone(LINKS);
  return {
    ...t,
    ...repos,
    asked: net.asked,
    open: net.open,
    keys: () => keys.map((k) => k.name),
    during,
    docker,
    dockerLeft: () => readFileSync(join(t.home, 'docker'), 'utf8').split('\n').slice(0, -1),
    own,
    state,
    service: t.state,
    share: shareDir(t.home),
    config: dirname(botFile(t.home)),
    uninstall: () => main(['uninstall'], t.vm),
  };
}
type World = ReturnType<typeof vm>;

// Runs `change` while the question on the files is open, then answers y.
function whileAsked(t: World, change: () => void) {
  const { confirm } = t.vm.term;
  t.vm.term.confirm = async (question) => {
    await confirm(question);
    t.vm.term.confirm = confirm;
    change();
    return true;
  };
  t.answers.unshift('y');
}

const gone = (t: World) => [t.state, t.share, t.config].map((dir) => !existsSync(dir));
const BUILDING = {
  version: '0.18.0',
  current: { ticket: 'LINK-20', phase: 'tests', startedAt: '2026-12-17T11:48:00.000Z' },
  watcherPaused: null,
};
const DELETE = '  Delete?';
const SIGN_IN_STAYS =
  "\n  AI Snr Dev's sign-in stays in ~/.config/temper/kaneo-bot. To delete it: rm ~/.config/temper/kaneo-bot\n";

describe('temper uninstall', { concurrency: 4 }, () => {
  test('y removes the service, the keys and every file of temper, and nothing else in the home folder', async () => {
    const t = vm({ answers: ['y'] });
    t.docker('temper-link-9-card', 'kaneo');
    writeFileSync(join(t.config, 'watch.json'), '{}');
    t.build(LINKS, 'feat/link-12-health', 'nowhere');
    t.build(LINKS, 'feat/link-13-x');
    assert.equal(await t.uninstall(), 0, t.output());
    const lines = t
      .output()
      .replace(/ +\d[\d.]* [KM]?B\b/g, ' SIZE')
      .replace(/(?<=\S) {3,}/g, '   ')
      .split('\n');
    assert.deepEqual(lines, [
      'Stopped the watcher and removed its service.',
      "Deleted the watcher's 2 keys in Kaneo.",
      'Looking for work that exists only on this VM…',
      '',
      "Delete temper's files too?",
      '  its state and logs SIZE   ~/.local/state/temper-watch',
      '  2 transcripts of card sessions SIZE   ~/.local/state/temper-watch/transcripts',
      '  its copies of your repos SIZE   ~/.local/share/temper-watch',
      "  AI Snr Dev's sign-in SIZE   ~/.config/temper/kaneo-bot",
      "  the watcher's settings SIZE   ~/.config/temper/watch.json",
      '  Docker containers, networks, volumes and images   size unknown   temper-link-9-card',
      '  ⚠ This exists only on this VM:',
      '    gatebolt/links: feat/link-12-health has 1 commit that was never pushed',
      '      see it: git -C ~/.local/share/temper-watch/repos/gatebolt/links log feat/link-12-health',
      DELETE,
      "Deleted temper's files and freed at least SIZE.",
      '',
      'Left in place: Node, git, gh and Claude Code.',
      '  gh still holds the GitHub token: gh auth logout, then delete it at https://github.com/settings/personal-access-tokens',
      "  AI Snr Dev's password still works: change it in Kaneo, or delete the account there if no other VM uses it.",
      "  Claude's plugins: claude plugin uninstall superpowers@claude-plugins-official",
      '                    claude plugin uninstall mattpocock-skills@claude-plugins-official',
      "  Claude keeps its own copies of the cards' transcripts, in ~/.claude/projects",
      "  The watcher's user stays on after logging out: loginctl disable-linger",
      'To remove temper itself: npm uninstall -g @gatebolt/temper',
    ]);
    assert.equal(existsSync(unitPath(t.home)), false);
    assert.deepEqual([t.service.enabled, t.service.active], [false, 'inactive']);
    assert.deepEqual(t.dockerLeft(), ['kaneo']);
    const folders = ['.config', '.config/systemd', '.config/systemd/user'].map((dir) => join(t.home, dir));
    assert.deepEqual(
      pathsUnder(t.home).filter((file) => !folders.includes(file)),
      t.own.filter((file) => !folders.includes(file)),
    );
    for (const name of ['claude', 'npm']) assert.deepEqual(t.calls(name), []);
    assert.ok(t.calls('gh').every(({ args }) => args.slice(0, 2).join(' ') === 'auth token'));
  });

  test('uninstall removes the timer whatever the setting', async () => {
    for (const setting of ['{"autoUpdate": "off"}', '{}']) {
      const t = vm({ answers: ['n'] });
      writeFileSync(join(t.config, 'watch.json'), setting);
      writeFileSync(timerPath(t.home), '[Timer]\n');
      writeFileSync(updateUnitPath(t.home), '[Service]\n');
      t.service.timer = 'enabled';
      assert.equal(await t.uninstall(), 0, t.output());
      assert.match(t.output(), /^Removed the nightly update timer\.\nStopped the watcher/, setting);
      assert.ok(!existsSync(timerPath(t.home)) && !existsSync(updateUnitPath(t.home)), setting);
      assert.equal(t.service.timer, 'disabled', setting);
    }
  });

  test('uninstall removes the watchdog unit and stops its service', async () => {
    const t = vm({ answers: ['n'] });
    writeFileSync(watchdogUnitPath(t.home), '[Service]\n');
    t.service.watchdog = 'enabled';
    assert.equal(await t.uninstall(), 0, t.output());
    assert.ok(!existsSync(watchdogUnitPath(t.home)));
    assert.equal(t.service.watchdog, 'disabled');
  });

  test('uninstall removes a watchdog unit left without its watcher', async () => {
    const t = vm({ answers: ['n'] });
    rmSync(unitPath(t.home));
    writeFileSync(watchdogUnitPath(t.home), '[Service]\n');
    t.service.watchdog = 'enabled';
    assert.equal(await t.uninstall(), 0, t.output());
    assert.ok(!existsSync(watchdogUnitPath(t.home)));
    assert.equal(t.service.watchdog, 'disabled');
  });

  test('uninstall removes the timer and update units even when nothing else is left', async () => {
    const t = vm({ answers: ['', 'y'] });
    await t.uninstall();
    await t.uninstall();
    writeFileSync(timerPath(t.home), '[Timer]\n');
    writeFileSync(updateUnitPath(t.home), '[Service]\n');
    t.service.timer = 'enabled';
    const before = t.output().length;
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(t.output().slice(before), /^\nRemoved the nightly update timer\./);
    assert.ok(!existsSync(timerPath(t.home)) && !existsSync(updateUnitPath(t.home)));
    assert.equal(t.service.timer, 'disabled');
  });

  test('Enter keeps the files, and says how to go on or delete them later', async () => {
    const t = vm({ answers: [''] });
    const before = pathsUnder(t.share).length;
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(
      t.output(),
      /\n {2}Delete\?\nThe files stay: temper install carries on where it was\. To delete them later, run temper uninstall again\.\n/,
    );
    assert.ok(t.output().split('Left in place')[1].includes(SIGN_IN_STAYS), t.output());
    assert.match(t.output(), /npm uninstall -g @gatebolt\/temper$/);
    assert.equal(existsSync(unitPath(t.home)), false);
    assert.equal(pathsUnder(t.share).length, before);
    assert.ok(existsSync(botFile(t.home)));
    assert.equal(lockHolder(t.home), null);
  });

  test('a second run goes straight to the question, and a third finds nothing', async () => {
    const t = vm({ answers: ['', 'y'] });
    await t.uninstall();
    const first = t.output().length;
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(
      t.output().slice(first),
      /^\nLooking for work that exists only on this VM…\n\nDelete temper's files too\?\n/,
    );
    assert.deepEqual(gone(t), [true, true, true]);
    const second = t.output().length;
    assert.equal(await t.uninstall(), 0);
    assert.equal(
      t.output().slice(second),
      '\nNothing of temper is left to remove on this VM.\nTo remove temper itself: npm uninstall -g @gatebolt/temper',
    );
    assert.deepEqual(gone(t), [true, true, true]);
  });

  test('without a terminal the service goes and the files stay', async () => {
    const t = vm({ tty: false });
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(t.output(), /^Stopped the watcher and removed its service\.\n/);
    assert.match(
      t.output(),
      /\nThe files stay: temper install carries on where it was\. To delete them, run temper uninstall in a terminal\.\n/,
    );
    assert.ok(t.output().split('Left in place')[1].includes(SIGN_IN_STAYS), t.output());
    assert.deepEqual(gone(t), [false, false, false]);
    assert.equal(existsSync(unitPath(t.home)), false);
  });

  test('Ctrl-C at the question keeps the files and lets go of the lock', async () => {
    const t = vm({ answers: [new Cancelled()] });
    assert.equal(await t.uninstall(), 130);
    assert.deepEqual(gone(t), [false, false, false]);
    assert.equal(lockHolder(t.home), null);
  });

  test('is refused while another command is at work, and holds the lock itself at the question', async (ctx) => {
    const t = vm();
    const other = await temperProcess(ctx, 'update');
    holdLock(t.home, 'update', other.pid);
    assert.equal(await t.uninstall(), 1);
    assert.equal(t.output(), `temper update is running (pid ${other.pid}). Try again when it ends.`);
    assert.equal(t.service.active, 'active');
    await other.end();
    const same = await temperProcess(ctx, 'uninstall');
    holdLock(t.home, 'uninstall', same.pid);
    assert.equal(await t.uninstall(), 1);
    assert.match(t.output(), new RegExp(`temper uninstall is running \\(pid ${same.pid}\\)`));
    await same.end();
    let holder;
    whileAsked(t, () => (holder = lockHolder(t.home)?.by));
    assert.equal(await t.uninstall(), 0, t.output());
    assert.equal(holder, 'uninstall');
    assert.deepEqual(gone(t), [true, true, true]);
  });
});

describe('a card being built', { concurrency: 4 }, () => {
  const ASKS =
    'LINK-20 is being built and will be cut off. Use temper pause to let it finish. Uninstall the watcher now?';

  test('is named first, and anything but y changes nothing', async () => {
    const t = vm({ answers: [''] });
    t.report(BUILDING);
    const before = pathsUnder(t.home);
    assert.equal(await t.uninstall(), 1);
    assert.equal(t.output(), `${ASKS}\nNothing was removed: the watcher is still running.`);
    assert.deepEqual(pathsUnder(t.home), before);
    assert.equal(t.service.active, 'active');
    assert.equal(t.keys().length, 4);
  });

  test('is cut off after y, and then the files are asked about', async () => {
    const t = vm({ answers: ['y', ''] });
    t.report(BUILDING);
    assert.equal(await t.uninstall(), 0, t.output());
    assert.ok(
      t
        .output()
        .startsWith(
          `${ASKS}\nStopped the watcher and removed its service.\n` +
            'LINK-20 was cut off, and stays where it is on its board in Kaneo.\n',
        ),
      t.output(),
    );
  });

  test('is not cut off without a terminal', async () => {
    const t = vm({ tty: false });
    t.report({ ...BUILDING, current: { ...BUILDING.current, phase: 'land' } });
    assert.equal(await t.uninstall(), 1);
    assert.equal(
      t.output(),
      "LINK-20's pull request is being opened and would be cut off. Use temper pause to let it finish, or run temper uninstall in a terminal.",
    );
    assert.equal(t.service.active, 'active');
    assert.ok(existsSync(unitPath(t.home)));
  });
});

describe("the watcher's keys in Kaneo", { concurrency: 4 }, () => {
  test("only this host's go, once the watcher is off, whatever is answered, and the session ends", async () => {
    for (const options of [{ answers: ['y'] }, { answers: [''] }, { tty: false }]) {
      const t = vm(options);
      assert.equal(await t.uninstall(), 0, t.output());
      assert.deepEqual(t.keys(), [THEIRS.watcher(Date.UTC(2026, 11, 17)), 'my laptop']);
      assert.deepEqual(t.during, ['inactive', 'inactive']);
      assert.equal(t.open(), 0);
      assert.doesNotMatch(t.output(), /bot-password-1/);
    }
  });

  test('a Kaneo that is out of reach or refuses is said, and stops nothing', async () => {
    const list = (path: string) => path.startsWith('/api/auth/api-key/list');
    for (const [options, why] of [
      [{ kaneo: () => new TypeError('fetch failed') }, "can't reach Kaneo at https://kaneo.test"],
      [{ wrong: ['bot-password-1'] }, 'Kaneo refused the sign-in as .*: the email or the password is wrong'],
      [{ kaneo: (path) => (list(path) ? refusal(403, 'FORBIDDEN') : undefined) }, 'Kaneo at .* has a problem: .*403'],
    ] as [Options, string][]) {
      const t = vm({ answers: ['y'], ...options });
      assert.equal(await t.uninstall(), 0, t.output());
      const says = `\\nThe watcher's keys in Kaneo couldn't be deleted: ${why}.*\\. They end by themselves within a day\\.\\n`;
      assert.match(t.output(), new RegExp(says));
      assert.deepEqual(gone(t), [true, true, true]);
      assert.equal(t.open(), 0);
    }
  });

  test('a sign-in that is missing or unreadable is said, and stops nothing', async () => {
    const t = vm({ answers: ['y'] });
    chmodSync(botFile(t.home), 0o644);
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(t.output(), /keys in Kaneo couldn't be deleted: ~\/\.config\/temper\/kaneo-bot is mode 0644/);
    assert.equal(existsSync(botFile(t.home)), false);
    const none = vm({ answers: [''] });
    renameSync(botFile(none.home), join(none.home, 'elsewhere'));
    assert.equal(await none.uninstall(), 0);
    assert.match(none.output(), /keys in Kaneo couldn't be deleted: .*kaneo-bot, and it is missing/);
  });

  test('Ctrl-C while Kaneo answers leaves no session, and the next run goes on from there', async () => {
    const t = vm({
      kaneo: (path) => {
        if (path.startsWith('/api/auth/api-key/list')) t.cancel();
        return undefined;
      },
    });
    assert.equal(await t.uninstall(), 130);
    assert.equal(t.open(), 0);
    assert.equal(existsSync(unitPath(t.home)), false);
    assert.deepEqual(gone(t), [false, false, false]);
  });
});

describe('what is said before the files go', { concurrency: 4 }, () => {
  test('each branch, stash, worktree and trash item with work only here', async () => {
    const t = vm({ answers: [''] });
    const dir = cloneDir(t.home, LINKS);
    writeFileSync(join(t.build(LINKS, 'feat/link-1-a'), 'new.txt'), '');
    writeFileSync(join(dir, 'README.md'), 'changed');
    git(dir, 'stash');
    mkdirSync(join(dir, '.claude', 'worktrees', 'link-2-b', 'in'), { recursive: true });
    mkdirSync(join(trashDir(t.home), 'moved-abcdef'), { recursive: true });
    writeFileSync(join(trashDir(t.home), 'mine.txt'), '');
    assert.equal(await t.uninstall(), 0, t.output());
    const at = '~/.local/share/temper-watch';
    for (const line of [
      `gatebolt/links: feat/link-1-a has uncommitted changes\n      see them: git -C ${at}/repos/gatebolt/links/.claude/worktrees/link-1-a status`,
      `gatebolt/links has a stash\n      see it: git -C ${at}/repos/gatebolt/links stash list`,
      `gatebolt/links has a folder that git doesn't know: ${at}/repos/gatebolt/links/.claude/worktrees/link-2-b`,
      `moved-abcdef was moved to ${at}/pruned/moved-abcdef by a cut-off prune`,
      `mine.txt isn't a folder that temper made: ${at}/pruned/mine.txt`,
    ]) {
      assert.ok(t.output().includes(`\n    ${line}\n`), `${line}\n\n${t.output()}`);
    }
    assert.match(t.output(), /⚠ These exist only on this VM:\n/);
  });

  test('each file and folder there that temper did not make', async () => {
    const t = vm({ answers: [''] });
    const mirrors = join(t.share, 'mirrors');
    const repos = join(t.share, 'repos');
    const mine = [
      join(t.state, 'notes.txt'),
      join(t.state, 'backup', 'a'),
      join(t.share, 'todo.md'),
      join(t.share, 'old', 'a'),
      join(repos, 'list.txt'),
      join(repos, 'gatebolt', 'x.patch'),
      join(repos, 'gatebolt', 'my work', 'a'),
      join(mirrors, 'readme'),
      join(mirrors, 'gatebolt', 'plain', 'a'),
      join(mirrors, 'gatebolt', 'links.git.bak'),
    ];
    for (const file of mine) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, 'mine');
    }
    // temper's own.
    for (const name of ['boards', 'keys', 'land', 'upkeep', 'safety-net']) mkdirSync(join(t.state, name));
    for (const name of [
      'prs.json',
      'status.json.123.tmp',
      'prs.json.corrupt',
      'card.gitconfig',
      'watch.pid.takeover',
    ]) {
      writeFileSync(join(t.state, name), '{}');
    }
    for (const name of ['bin', 'hooks']) mkdirSync(join(t.share, name));
    mkdirSync(join(repos, 'gatebolt', 'links.new-AbC123'));
    assert.equal(await t.uninstall(), 0, t.output());
    const named = [...t.output().matchAll(/^ {4}(.+) isn't something temper made: (.+)$/gm)].map((m) => m[2]);
    const shown = mine.map((file) => (file.endsWith('/a') ? dirname(file) : file)).map((f) => f.replace(t.home, '~'));
    assert.deepEqual(
      named.map((at) => at.replace(/^'(.*)'$|^"(.*)"$/, '$1$2').replace(t.home, '~')).toSorted(),
      shown.toSorted(),
    );
  });

  test('that files which git ignores go as well, when there are some outside node_modules', async () => {
    const t = vm({ answers: [''] });
    const dir = cloneDir(t.home, LINKS);
    writeFileSync(join(dir, '.git', 'info', 'exclude'), 'node_modules\n.env\n');
    mkdirSync(join(dir, 'app', 'node_modules', 'x'), { recursive: true });
    writeFileSync(join(dir, 'app', 'node_modules', 'x', '.env'), '');
    const tree = t.build(LINKS, 'feat/link-1-a');
    await t.uninstall();
    assert.doesNotMatch(t.output(), /git ignores/);
    writeFileSync(join(tree, '.env'), 'SECRET=1');
    t.answers.push('');
    await t.uninstall();
    assert.match(
      t.output(),
      /\n {2}Files that git ignores, as a \.env often is, go as well: there are some in gatebolt\/links\.\n/,
    );
  });

  test("a mirror or a worktree that can't be looked into is not said to hold work", async () => {
    const t = vm({ answers: [''] });
    const mirror = join(t.share, 'mirrors', 'gatebolt', 'links.git');
    renameSync(mirror, join(t.home, 'mirror'));
    symlinkSync(join(t.home, 'mirror'), mirror);
    renameSync(cloneDir(t.home, LINKS), join(t.home, 'moved'));
    await t.uninstall();
    assert.match(
      t.output(),
      /⚠ temper can't look into these, [^\n]+:\n {4}gatebolt\/links: its mirror is reached through [^\n]+, a symlink, not a folder\n {2}Delete/,
    );
  });

  test('a commit that only a mirror has, when its clone is gone', async () => {
    const t = vm({ answers: [''] });
    const tree = t.build(LINKS, 'feat/link-1-a', 'nowhere');
    const mirror = join(t.share, 'mirrors', 'gatebolt', 'links.git');
    git(mirror, 'fetch', '-q', tree, '+refs/heads/feat/link-1-a:refs/temper/incoming/feat/link-1-a');
    renameSync(cloneDir(t.home, LINKS), join(t.home, 'moved'));
    await t.uninstall();
    assert.match(t.output(), /gatebolt\/links: its mirror's feat\/link-1-a has 1 commit that was never pushed\n/);
  });

  test('that GitHub gives no answer, and for which branches', async () => {
    const t = vm({ answers: [''], github: () => new TypeError('fetch failed') });
    t.build(LINKS, 'feat/link-1-a');
    t.build(LINKS, 'feat/link-2-b');
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(
      t.output(),
      /\n {2}⚠ temper can't tell whether GitHub has these \(can't reach GitHub\):\n {4}gatebolt\/links: feat\/link-1-a\n {6}see them: .+\n {4}gatebolt\/links: feat\/link-2-b\n/,
    );
    assert.doesNotMatch(t.output(), /exists? only on this VM:/);
  });

  test("the user's own Kaneo key, and what else lies in that folder, stays", async () => {
    const t = vm({ answers: ['y'] });
    for (const name of ['kaneo', 'other']) writeFileSync(join(t.config, name), 'url=https://kaneo.test\nkey=own-key\n');
    assert.equal(await t.uninstall(), 0, t.output());
    assert.deepEqual(readdirSync(t.config), ['kaneo', 'other']);
    assert.match(
      t.output(),
      /\n {2}Your own Kaneo key, which \/temper:work kaneo may use here: rm ~\/\.config\/temper\/kaneo\n/,
    );
    const done = t.output().length;
    assert.equal(await t.uninstall(), 0);
    assert.match(t.output().slice(done), /^\nNothing of temper is left/);
  });

  test("that Docker doesn't answer", async () => {
    const t = vm({ answers: ['y'], programs: { docker: 'echo "Cannot connect" >&2; exit 1' } });
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(t.output(), /\n {2}Docker gives no answer, so what temper's cards made there may be left\.\n/);
    const none = vm({ answers: ['y'], programs: { docker: GONE } });
    assert.equal(await none.uninstall(), 0, none.output());
    assert.doesNotMatch(none.output(), /Docker/);
  });

  test('work that is new since the question opened stops it, and it asks again', async () => {
    const t = vm({ answers: [''] });
    whileAsked(t, () => t.build(LINKS, 'feat/link-30-late', 'nowhere'));
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(
      t.output(),
      /\nNothing was deleted yet: there is something new since the question\.\n\nDelete temper's files too\?\n[^]*feat\/link-30-late has 1 commit/,
    );
    assert.equal(t.output().match(/^ {2}Delete\?$/gm)?.length, 2);
    assert.deepEqual(gone(t), [false, false, false]);
  });
});

describe('links and disks', { concurrency: 4 }, () => {
  test('a folder that is a link: the link goes, what it leads to stays, and that is said', async () => {
    const t = vm({ answers: ['y'] });
    const elsewhere = join(t.home, 'elsewhere');
    mkdirSync(elsewhere);
    const moved = [t.state, t.share, t.config].map((dir, n) => {
      const to = join(elsewhere, String(n));
      renameSync(dir, to);
      symlinkSync(to, dir);
      return to;
    });
    const before = moved.map((dir) => pathsUnder(dir).filter((file) => !/command\.(pid|json)/.test(file)));
    assert.equal(await t.uninstall(), 0, t.output());
    for (const to of moved) {
      assert.ok(t.output().includes(`is a link: it goes, and ~${to.slice(t.home.length)} stays`), t.output());
    }
    assert.ok(
      t
        .output()
        .includes(
          "\n  AI Snr Dev's sign-in stays in ~/elsewhere/2/kaneo-bot. To delete it: rm ~/elsewhere/2/kaneo-bot\n",
        ),
      t.output(),
    );
    for (const dir of [t.state, t.share, t.config]) {
      assert.equal(lstatSync(dir, { throwIfNoEntry: false }), undefined);
    }
    assert.deepEqual(moved.map(pathsUnder), before);
  });

  test("a link to a folder with the user's own key stays, as that key would be out of reach", async () => {
    const t = vm({ answers: ['y'] });
    const to = join(t.home, 'dotfiles');
    renameSync(t.config, to);
    symlinkSync(to, t.config);
    writeFileSync(join(to, 'kaneo'), 'url=https://kaneo.test\nkey=own-key\n');
    assert.equal(await t.uninstall(), 0, t.output());
    assert.ok(existsSync(join(t.config, 'kaneo-bot')));
    const stays = "AI Snr Dev's sign-in stays in ~/dotfiles/kaneo-bot. To delete it: rm ~/dotfiles/kaneo-bot";
    assert.ok(t.output().includes(`\n  ${stays}\n`), t.output());
    const first = t.output().length;
    assert.equal(await t.uninstall(), 0);
    assert.ok(t.output().slice(first).startsWith(`\nNothing of temper is left to remove on this VM.\n${stays}\n`));
  });

  test('a link further down is deleted, never followed', async () => {
    const t = vm({ answers: ['y'] });
    const outside = join(t.home, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'mine'), 'mine');
    symlinkSync(outside, join(t.share, 'bin'));
    symlinkSync(outside, join(t.state, 'cards'));
    assert.equal(await t.uninstall(), 0, t.output());
    assert.ok(existsSync(join(outside, 'mine')));
    assert.deepEqual(gone(t), [true, true, true]);
  });

  test('what is mounted inside stays, and that is said', async () => {
    const t = vm({ answers: ['y'] });
    const disk = join(t.share, 'repos');
    onAnotherDisk(disk);
    assert.equal(await t.uninstall(), 1, t.output());
    assert.match(
      t.output(),
      /\n {2}~\/\.local\/share\/temper-watch stays: ~\/\.local\/share\/temper-watch\/repos is on another disk\n/,
    );
    assert.ok(existsSync(cloneDir(t.home, LINKS)));
    assert.deepEqual(gone(t), [true, false, true]);
  });
});

describe('what fails', { concurrency: 4 }, () => {
  test("a file that can't be deleted is named, the rest goes, exit 1, and the next run offers what is left", async () => {
    const t = vm({ answers: ['y', 'y'] });
    const shut = join(t.share, 'repos', 'gatebolt', 'links', 'shut');
    mkdirSync(shut);
    writeFileSync(join(shut, 'a'), '');
    writeFileSync(join(shut, 'b'), '');
    chmodSync(shut, 0o555);
    assert.equal(await t.uninstall(), 1);
    assert.match(
      t.stderr(),
      /^~\/\.local\/share\/temper-watch was only partly deleted: EACCES: permission denied, unlink .*shut\/a'.* \(and 1 more\)\.$/m,
    );
    assert.match(t.output(), /Run temper uninstall again to delete the rest\./);
    assert.deepEqual(gone(t), [true, false, true]);
    assert.deepEqual(readdirSync(t.share), ['repos']);
    chmodSync(shut, 0o755);
    const first = t.output().length;
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(t.output().slice(first), /Delete temper's files too\?\n {2}its copies of your repos/);
    assert.doesNotMatch(t.output().slice(first), /its state and logs/);
    assert.deepEqual(gone(t), [true, true, true]);
  });

  test("a folder that can't be read is no reason to stop: it is offered, and named when it stays", async () => {
    const t = vm({ answers: ['y'] });
    const shut = join(t.state, 'transcripts', 'LINK-12');
    chmodSync(shut, 0);
    assert.equal(await t.uninstall(), 1, t.output());
    chmodSync(shut, 0o755);
    assert.match(t.stderr(), /^~\/\.local\/state\/temper-watch was only partly deleted: EACCES/m);
    assert.deepEqual(gone(t), [false, true, true]);
    assert.equal(lockHolder(t.home), null);
  });

  test('another command that begins as the state folder goes keeps its lock', async () => {
    const t = vm({ answers: ['y'] });
    const { rmSync: remove } = fs;
    const pid = join(t.state, 'command.pid');
    (fs as { rmSync: typeof remove }).rmSync = (file, options) => {
      remove(file, options);
      if (file === pid) writeFileSync(pid, '1\n');
    };
    syncBuiltinESMExports();
    assert.equal(await t.uninstall(), 1, t.output());
    assert.equal(readFileSync(pid, 'utf8'), '1\n');
    assert.match(t.stderr(), /^~\/\.local\/state\/temper-watch was only partly deleted: ENOTEMPTY/m);
  });

  test('Docker that keeps a container is named, and the files go', async () => {
    const t = vm({ answers: ['y'] });
    t.docker('temper-link-9-card');
    writeFileSync(join(t.home, 'docker-stuck'), '');
    assert.equal(await t.uninstall(), 1);
    assert.match(t.stderr(), /^Docker still has temper-link-9-card\.$/m);
    assert.deepEqual(gone(t), [true, true, true]);
  });

  test('Ctrl-C while deleting stops it, and the next run finishes', async () => {
    const t = vm({ answers: ['y'] });
    for (let n = 0; n < 3000; n++) writeFileSync(join(t.share, `f${n}`), 'x');
    const cancel = setInterval(() => !existsSync(join(t.share, 'f0')) && t.cancel(), 1);
    assert.equal(await t.uninstall(), 130, t.output());
    clearInterval(cancel);
    assert.match(t.output(), /Run temper uninstall again to delete the rest\./);
    assert.ok(existsSync(t.state));
    assert.equal(lockHolder(t.home), null);
  });
});

describe('a half-broken VM', { concurrency: 4 }, () => {
  test('systemd that gives no answer: refused, with a unit file or without', async () => {
    for (const hasUnit of [true, false]) {
      const t = vm();
      if (!hasUnit) renameSync(unitPath(t.home), join(t.home, 'unit'));
      t.service.fail = 'Failed to connect to bus';
      assert.equal(await t.uninstall(), 1);
      assert.match(t.output(), /^temper: systemd can't say whether the watcher runs: Failed to connect to bus/);
      assert.deepEqual(gone(t), [false, false, false]);
      assert.equal(t.keys().length, 4);
    }
  });

  test('a service that runs on though its file is gone is stopped', async () => {
    const t = vm({ answers: [''] });
    renameSync(unitPath(t.home), join(t.home, 'unit'));
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(t.output(), /^Stopped the watcher, whose service file was gone already\.\n/);
    assert.equal(t.service.active, 'inactive');
  });

  test('a watcher that runs outside its service: refused, with the way to stop it', async (ctx) => {
    const t = vm();
    t.service.active = 'inactive';
    const other = await temperProcess(ctx, 'run');
    writeFileSync(statePaths(t.home).pid, `${other.pid}\n`);
    assert.equal(await t.uninstall(), 1);
    assert.match(t.output(), new RegExp(`runs outside its service.*Nothing was removed\\. .*kill ${other.pid}`));
    assert.ok(existsSync(unitPath(t.home)));
    await other.end();
  });

  test('a watcher started by hand, over which the service keeps starting again: its files and its keys stay', async (ctx) => {
    const t = vm();
    t.service.active = 'activating';
    const other = await temperProcess(ctx, 'run');
    writeFileSync(statePaths(t.home).pid, `${other.pid}\n`);
    assert.equal(await t.uninstall(), 1);
    assert.equal(
      t.output(),
      'Stopped the watcher and removed its service.\n' +
        `A watcher still runs outside its service (pid ${other.pid}), so the rest stays. First stop it: kill ${other.pid}\n` +
        'Then run temper uninstall again.',
    );
    assert.equal(t.keys().length, 4);
    assert.deepEqual(gone(t), [false, false, false]);
    await other.end();
  });

  test('a watcher started by hand while the question is open keeps its files', async (ctx) => {
    const t = vm();
    const other = await temperProcess(ctx, 'run');
    whileAsked(t, () => writeFileSync(statePaths(t.home).pid, `${other.pid}\n`));
    assert.equal(await t.uninstall(), 1);
    assert.match(t.output(), new RegExp(`so the rest stays\\. First stop it: kill ${other.pid}\nThen run temper`));
    assert.deepEqual(gone(t), [false, false, false]);
    await other.end();
  });

  test('a service that is still stopping is waited for by the user, not killed', async () => {
    const t = vm();
    t.service.active = 'deactivating';
    writeFileSync(statePaths(t.home).pid, `${process.ppid}\n`);
    assert.equal(await t.uninstall(), 1);
    assert.equal(
      t.output(),
      'The watcher is still stopping, so nothing was removed. Run temper uninstall again in a minute or two.',
    );
  });

  test("a card session's file that can't be read stops nothing, and is said", async () => {
    for (const shut of ['cards', 'cards/LINK-9.pid']) {
      const t = vm({ answers: [''] });
      mkdirSync(statePaths(t.home).cards);
      writeFileSync(join(t.state, 'cards/LINK-9.pid'), '1 abc');
      chmodSync(join(t.state, shut), 0);
      assert.equal(await t.uninstall(), 0, t.output());
      chmodSync(join(t.state, shut), 0o755);
      const what = `\nA card session may still run: ~/.local/state/temper-watch/${shut} can't be read (EACCES`;
      assert.ok(t.output().includes(what), t.output());
      assert.equal(t.keys().length, 2);
      assert.match(t.output(), /\n {2}Delete\?\n/);
    }
  });

  describe('a state folder that can not take the lock', () => {
    const NO_LOCK =
      /\ntemper can't lock its state folder \(E\w+: .+\)\. Don't run another temper command until this one ends\.\n/;

    test('a link to a place that is gone is deleted, and the lock is taken', async () => {
      const t = vm({ answers: ['y'] });
      const to = join(t.home, 'state');
      renameSync(t.state, join(t.home, 'elsewhere'));
      symlinkSync(to, t.state);
      assert.equal(await t.uninstall(), 0, t.output());
      assert.match(
        t.output(),
        /^Deleted ~\/\.local\/state\/temper-watch, a link to ~\/state, which is gone\.\nStopped the/,
      );
      assert.deepEqual(gone(t), [true, true, true]);
      assert.equal(lstatSync(t.state, { throwIfNoEntry: false }), undefined);
      assert.equal(existsSync(to), false);
    });

    test('a file in its place: it goes on without the lock, names the file, and deletes it after y', async () => {
      const t = vm({ answers: ['y'] });
      renameSync(t.state, join(t.home, 'elsewhere'));
      writeFileSync(t.state, 'mine');
      assert.equal(await t.uninstall(), 0, t.output());
      assert.match(`\n${t.output()}`, NO_LOCK);
      assert.match(t.output(), /\n {2}a file in the place of its state folder +4 B +~\/\.local\/state\/temper-watch\n/);
      assert.equal(t.keys().length, 2);
      assert.deepEqual(gone(t), [true, true, true]);
    });

    test('one that takes no new file, as on a full disk: the service, the keys and the rest go', async () => {
      const t = vm({ answers: ['y'] });
      chmodSync(t.state, 0o555);
      assert.equal(await t.uninstall(), 1);
      chmodSync(t.state, 0o755);
      assert.match(`\n${t.output()}`, NO_LOCK);
      assert.equal(existsSync(unitPath(t.home)), false);
      assert.equal(t.keys().length, 2);
      assert.deepEqual(gone(t), [false, true, true]);
    });

    test(
      'another temper command is then found by its process',
      { skip: !existsSync('/proc/self/cmdline') },
      async (ctx) => {
        const t = vm();
        chmodSync(t.state, 0o555);
        const other = await temperProcess(ctx, 'prune', { HOME: t.home });
        const elsewhere = await temperProcess(ctx, 'update', { HOME: '/home/other' });
        assert.equal(await t.uninstall(), 1);
        assert.equal(t.output(), `temper prune is running (pid ${other.pid}). Try again when it ends.`);
        assert.equal(t.service.active, 'active');
        await elsewhere.end();
        await other.end();
      },
    );
  });

  test('a card session that a killed watcher left running is ended', async (ctx) => {
    const t = vm({ answers: [''] });
    const { cards } = statePaths(t.home);
    mkdirSync(cards);
    const env = { ...process.env, TEMPER_RUN_ID: 'abcdef012345' };
    const session = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], {
      detached: true,
      stdio: 'ignore',
      env,
    });
    stopAfter(ctx, session);
    const ended = once(session, 'exit');
    writeFileSync(join(cards, 'LINK-9.pid'), `${session.pid} abcdef012345\n`);
    assert.equal(await t.uninstall(), 0, t.output());
    assert.equal((await ended)[1], 'SIGTERM');
    assert.match(t.output(), /\nStopped the card session of LINK-9, which still ran\.\n/);
  });

  test('a stopped service, and the unit of another copy or of an old temper-watch', async () => {
    for (const script of ['/opt/other/bin/temper', '/home/watcher/.claude/plugins/temper/bin/temper-watch']) {
      const t = vm({ answers: ['y'] });
      writeFileSync(unitPath(t.home), `[Service]\nExecStart="/usr/bin/node" "${script}" "run"\n`);
      Object.assign(t.service, { active: 'inactive', enabled: false });
      assert.equal(await t.uninstall(), 0, t.output());
      assert.ok(
        t
          .output()
          .startsWith(
            `Removed the watcher's service, which was stopped.\nIt ran another copy of temper, which stays: ${script}\n`,
          ),
        t.output(),
      );
      assert.deepEqual(gone(t), [true, true, true]);
    }
  });

  test('no files, gh, Docker or lingering: what does not apply is not said', async () => {
    const none = fakeVm({
      programs: { gh: GONE, docker: GONE, loginctl: "echo 'Linger=no'", claude: GONE, npm: GONE },
    });
    installed(none.home);
    assert.equal(await main(['uninstall'], none.vm), 0, none.output());
    assert.equal(existsSync(unitPath(none.home)), false);
    assert.doesNotMatch(none.output(), /Delete|gh auth|linger|plugin uninstall|password still works|transcripts/);
    assert.match(none.output(), /npm uninstall -g @gatebolt\/temper$/);
    assert.equal(existsSync(statePaths(none.home).state), false);
  });

  test("the user's own sign-in in gh is not said to be on the page of tokens", async () => {
    const t = vm({ answers: ['y'], programs: { gh: 'echo gho_made_up' } });
    assert.equal(await t.uninstall(), 0, t.output());
    assert.match(t.output(), /\n {2}gh is still signed in to GitHub: gh auth logout\n/);
    assert.doesNotMatch(t.output(), /gho_made_up|personal-access-tokens/);
  });

  test('a sign-in alone is asked about, and Enter leaves nothing new behind', async () => {
    const t = fakeVm({ answers: [''], fetch: web().fetch });
    saveBot(t.home);
    assert.equal(await main(['uninstall'], t.vm), 0, t.output());
    assert.match(t.output(), /Delete temper's files too\?\n {2}AI Snr Dev's sign-in/);
    assert.equal(existsSync(statePaths(t.home).state), false);
  });
});

test("without git it says that it can't look at the clones", async () => {
  const t = vm({ answers: ['y'] });
  const { PATH } = process.env;
  process.env.PATH = '/nonexistent';
  try {
    assert.equal(await t.uninstall(), 0, t.output());
  } finally {
    process.env.PATH = PATH;
  }
  assert.match(
    t.output(),
    /\n {2}⚠ temper can't look into these, which may hold work that exists only on this VM:\n {4}gatebolt\/links can't be looked at: git isn't installed\n {2}Delete/,
  );
  assert.deepEqual(gone(t), [true, true, true]);
});
