import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { SWAP_AFTER_MS } from '../lib/keys.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { ClaudeMissing } from '../lib/watch/refusals.ts';
import { alive } from './helpers/alive.mjs';
import {
  architectAboutToFail, assertStopped, claimed, containersWereLookedFor, count, refuseEdits, sessionIds, WHY,
} from './helpers/build-checks.mjs';
import {
  BRANCH, closeBuildRigs, COST, DESCRIPTION, DONE, FAILS, GOOD_WORK, HANG, openBuildRigs, report, rolesThatRan, SECRET, SKILLS,
  TWO_TASKS, workOnTwoTasks, TITLE,
} from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { goOnText } from './helpers/needs-you-choices.mjs';

const KANEO_DOWN = new KaneoError({ status: 503, code: undefined, message: 'comments are refused' });
const TEAM = [
  'architect card', 'tech-lead card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card',
];
before(openBuildRigs);
after(closeBuildRigs);

const localFilesOf = (t, sessionId) => readdirSync(t.o.paths.cards).filter((name) => name.startsWith(sessionId));

test('a whole Story: every role in turn, everything on the ticket, and the card ready to land', async () => {
  const t = await claimed();
  await t.finish();
  assert.deepEqual(rolesThatRan(t), TEAM);
  assert.deepEqual(t.needsYou(), []);
  assert.equal(await t.column(), 'In Progress');
  assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);

  const status = t.comment('STATUS');
  assert.match(status, /The Architect starts, on Opus: every later step builds on the design/);
  assert.match(status, /The Engineer \(task 1\): Added the CSV export; its tests failed first and now pass\. \$0\.25/);
  assert.match(status, /temper merged main into the branch/);
  assert.match(status, /\*\*Pull request:\*\* https:\/\/github\.com\/o\/r\/pull\/1/);
  assert.match(status, new RegExp(`\\*\\*Cost so far:\\*\\* \\$${(TEAM.length * COST).toFixed(2)}`));
  assert.match(status, /\*\*Next:\*\* you merge the pull request/);

  const [notes, reports] = [t.comment('NOTES'), t.comment('REPORTS')];
  for (const worker of ['the Architect', 'the Tech lead', 'the Engineer (task 1)', 'the Reviewer (task 1)', 'QA', 'the Check']) {
    assert.equal(count(notes, `, to ${worker}:`), 1, worker);
    assert.equal(count(reports, `, from ${worker}:`), 1, worker);
  }
  assert.match(notes, /, to QA: no note\n/);
  assert.match(reports, /summary: Ran every gate, all passed/);
  assert.equal(count(reports, 'exit: code 0'), TEAM.length);
  for (const id of sessionIds(t)) {
    for (const file of [`${id}.start-message.md`, `${id}.log.md`, `${id}.jsonl.gz`]) assert.ok(t.uploads().includes(file), file);
    assert.deepEqual(localFilesOf(t, id), []);
  }

  const description = await t.description();
  assert.ok(description.startsWith(DESCRIPTION.trimEnd()));
  assert.match(description, /## Review record\n\nWhat each task did:\n- The Engineer \(task 1, round 1\): Added the CSV export/);
  assert.match(description, /the test name does not say what it checks/);

  assert.equal(git(t.worktree, 'ls-tree', '-r', '--name-only', 'HEAD', '.scratch'), '');
  // Once before the Check, whose gates then see only real changes, and once for its own report.
  assert.equal(count(git(t.worktree, 'log', '--format=%s'), 'put .scratch/ back'), 2);
  assert.match(git(t.worktree, 'log', '--name-only', '--format=', '--', '.scratch'), /check\.r1/);
  assert.equal(t.build.isRunning(), false);
});

describe("temper's last commit, which takes the Check's report out", { concurrency: 2 }, () => {
  const headOnGithub = (t) => git(t.host.remote, 'rev-parse', BRANCH);

  test('is on GitHub before landing gets the card', async () => {
    const t = await claimed();
    const { label } = t.ctx.board;
    let onGithubByThen;
    t.ctx.board.label = async (id, name) => {
      if (name === 'ready-to-land') onGithubByThen = headOnGithub(t);
      return label(id, name);
    };
    await t.finish();
    assert.equal(onGithubByThen, git(t.worktree, 'rev-parse', 'HEAD'));
    assert.equal(git(t.host.remote, 'ls-tree', '-r', '--name-only', BRANCH, '.scratch'), '');
  });

  test('waits for the push at landing when GitHub is away, and the card is handed over', async () => {
    const t = await claimed();
    await t.untilRunning('check card');
    const back = t.takeGithubDown();
    await t.finish();
    back();
    assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
    assert.deepEqual(t.needsYou(), []);
    assert.notEqual(headOnGithub(t), git(t.worktree, 'rev-parse', 'HEAD'));
    assert.ok(t.posts.some((line) => /KAN-1 watch: note — The newest commits are only in temper's clone/.test(line)), t.posts.join('\n'));
  });
});

test('what a role wrote does nothing on GitHub, and a secret in it is still taken out', async () => {
  const summary = ['Added the CSV export', `Asked @octocat, closes #12, used ${SECRET}`];
  const t = await claimed({ work: { 'engineer 1': [...SKILLS, ...GOOD_WORK['engineer 1'].slice(0, -1), report(0, summary), DONE] } });
  t.m.secrets.push('@octocat, closes');
  await t.finish();
  assert.match(await t.description(), /round 1\): Asked \*\*\* #\u200B12, used \*\*\*/);
});

for (const [labels, first] of [
  [['type:bug'], 'the Investigator'],
  [['type:chore', 'docs-only'], 'the Tech writer'],
])
  test(`during the install of a card with ${labels.join(' and ')}, STATUS says that ${first} is next`, async () => {
    const t = await claimed({ card: { labels }, files: { '.claude/temper.md': '- Install: sleep 600\n- Gates: none\n' } });
    await t.pollUntil(() => t.comment('STATUS') !== '', 'the first STATUS');
    assert.ok(t.comment('STATUS').includes(`**Now:** temper is installing the packages. **Next:** ${first}.`), t.comment('STATUS'));
  });

test('a whole Story in a repo without gates is ready to land too', async () => {
  const t = await claimed({
    files: { '.claude/temper.md': '- Install: none\n- Gates: none\n' },
    work: { 'check card': [...SKILLS, report(0, ['gates:\n- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass\n', '']), DONE] },
  });
  await t.finish();
  assert.deepEqual(t.needsYou(), []);
  assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
  assert.deepEqual(rolesThatRan(t), TEAM);
});

test('a plan of two tasks: each has its own Engineer, and a Reviewer who gets only its commits', async () => {
  const t = await claimed({ work: { ...workOnTwoTasks(), 'tech-writer card': [HANG] } });
  await t.untilRunning('tech-writer card');
  assert.deepEqual(rolesThatRan(t), [
    'architect card', 'tech-lead card', 'engineer 1', 'reviewer 1', 'engineer 2', 'reviewer 2', 'tech-writer card',
  ]);
  const codeReviewedIn = (task) => {
    const [prompt] = t.ran().map(({ argv }) => argv[1]).filter((text) => text.includes(`/${task}.reviewer.r1.`));
    const [range] = /[0-9a-f]{40}\.\.[0-9a-f]{40}/.exec(prompt);
    return git(t.worktree, 'diff', '--name-only', range, '--', ':!.scratch').split('\n');
  };
  assert.deepEqual([codeReviewedIn(1), codeReviewedIn(2)], TWO_TASKS.map(({ code, test: testFile }) => [code, testFile]));
});

test("each session keeps its time entry, its line in sessions.jsonl and its place in the card's sessions", async () => {
  const t = await claimed({ work: { 'tech-lead card': [FAILS] } });
  await t.finish();
  const ids = sessionIds(t);
  assert.equal(ids.length, 2);
  const lines = readFileSync(t.o.paths.sessions, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines.map(({ session, ticket, costUsd, temper }) => ({ session, ticket, costUsd, temper })),
    ids.map((session) => ({ session, ticket: 'KAN-1', costUsd: COST, temper: '0.0.5' })));
  assert.match(lines[0].outcome, /^the Architect: /);
  const entries = t.fake.state.timeEntries.map(({ description, userId }) => ({ description, userId }));
  assert.deepEqual(entries, ids.map(() => ({ description: 'temper: card session — tokens in 5 / out 7, $0.25', userId: 'u_bot' })));
  const state = JSON.parse(readFileSync(join(t.o.paths.cards, 'KAN-1.json'), 'utf8'));
  assert.deepEqual(state.sessions, ids);
  assert.equal(state.costUsd, 2 * COST);
  assert.deepEqual(state.tokens, { input: 10, output: 14 });
  assert.equal(state.blocked, true);
});

test('events.log says when each role starts, how it ended and what it cost', async () => {
  const t = await claimed({ work: { 'tech-lead card': [FAILS] } });
  await t.finish();
  const said = t.posts.filter((line) => line.startsWith('KAN-1 watch: role '));
  assert.equal(said.length, 4, said.join('\n'));
  assert.match(said[0], /^KAN-1 watch: role started — the Architect, on \S+$/);
  assert.match(said[1], /^KAN-1 watch: role ended — the Architect: .+, \$0\.25$/);
  assert.match(said[2], /^KAN-1 watch: role started — the Tech lead, on \S+$/);
  assert.equal(said[3], 'KAN-1 watch: role ended — the Tech lead: stopped before it was done, $0.25');
  assert.match(t.needsYou()[0], /\n\*\*Built so far:\*\* the design\.\n/);
});

test('a role that crashes without a transcript ended at an unknown cost', async () => {
  const t = await claimed({ work: { 'architect card': [{ exit: 3 }] } });
  await t.finish();
  assert.ok(t.posts.includes('KAN-1 watch: role ended — the Architect: stopped before it was done, cost unknown'), t.posts.join('\n'));
});

test('a tick never waits on a running role, whose note, label and STATUS are on the card by then', async () => {
  const t = await claimed({ work: { 'architect card': [HANG] } });
  await t.untilRunning('architect card');
  assert.equal(await t.poll(), 'working');
  assert.equal(await t.poll(), 'working');
  assert.match(t.comment('STATUS'), /\*\*Now:\*\* the Architect is at work\. \*\*Next:\*\* the Tech lead\./);
  assert.match(t.comment('NOTES'), /to the Architect: no note\nAttached: \[[\w-]+\.start-message\.md\]\(http/);
  assert.deepEqual(await t.labels(), ['type:story', 'role:architect']);
  assert.equal(t.build.isRunning(), true);
  const { ticket, phase, startedAt } = t.build.current();
  assert.deepEqual({ ticket, phase }, { ticket: 'KAN-1', phase: 'the Architect' });
  assert.ok(Date.parse(startedAt) <= Date.now());
});

test('the pull request is on STATUS while the role that made the first commit still works', async () => {
  const t = await claimed({ work: { 'architect card': [...GOOD_WORK['architect card'].slice(0, 2), HANG] } });
  await t.pollUntil(() => t.comment('STATUS').includes('/pull/1'), 'the pull request to be on STATUS');
  assert.equal(t.github.state().prs[0].draft, true);
  assert.equal(t.build.isRunning(), true);
});

describe('Kaneo cannot be reached', { concurrency: 3 }, () => {
  test('when a role ends: no next role and nothing deleted, and later everything is there once', async () => {
    const t = await claimed({ work: { 'tech-lead card': [HANG] } });
    await t.untilRunning('architect card');
    const [architect] = sessionIds(t);
    const kaneoIsBack = refuseEdits(t, KANEO_DOWN, () => t.uploads().includes(`${architect}.log.md`));
    await waitFor(async () => {
      await t.poll().catch((err) => assert.equal(err.name, 'KaneoError'));
      return t.uploads().includes(`${architect}.log.md`);
    }, 'the log to be uploaded');
    await assert.rejects(t.poll(), { name: 'KaneoError' });
    assert.deepEqual(rolesThatRan(t), ['architect card']);
    assert.ok(existsSync(roleSessionFiles(t.o, architect).snapshots));
    kaneoIsBack();
    await t.untilRunning('tech-lead card');
    assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
    assert.equal(count(t.comment('STATUS'), 'The Architect: Designed'), 1);
    assert.deepEqual(t.uploads().filter((name) => name === `${architect}.log.md`), [`${architect}.log.md`]);
    assert.equal(t.fake.state.timeEntries.length, 1);
    assert.deepEqual(localFilesOf(t, architect), []);
  });

  test('before a role starts: it starts later, with one note and one start message', async () => {
    const t = await claimed({ work: { 'architect card': [HANG] } });
    t.fake.state.uploadFails = true;
    await assert.rejects(t.finish(), { name: 'KaneoError' });
    assert.deepEqual(t.ran(), []);
    t.fake.state.uploadFails = false;
    await t.untilRunning('architect card');
    assert.equal(count(t.comment('NOTES'), 'to the Architect'), 1);
    assert.equal(count(t.comment('STATUS'), 'The Architect starts'), 1);
    assert.deepEqual(t.uploads(), [`${sessionIds(t)[0]}.start-message.md`]);
  });

  test('its storage alone: tried again, not taken for a reason to stop', async () => {
    const t = await claimed({ work: { 'architect card': [HANG] } });
    t.fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await assert.rejects(t.finish(), { name: 'KaneoError', message: /storage did not answer/ });
    t.fetch = fetch;
    await t.untilRunning('architect card');
    assert.deepEqual(t.needsYou(), []);
  });

  test('while the card goes to Blocked: it is Blocked later, with one NEEDS YOU', async () => {
    const { t, letItFail } = await architectAboutToFail();
    const { moveCard } = t.ctx.board;
    // The move itself goes through, and its comment does not.
    t.ctx.board.moveCard = async (...args) => {
      t.fake.state.commentRefusal = 503;
      t.ctx.board.moveCard = moveCard;
      try {
        return await moveCard(...args);
      } finally {
        t.fake.state.commentRefusal = null;
      }
    };
    letItFail();
    await assert.rejects(t.finish(), { name: 'KaneoError' });
    assert.equal(await t.column(), 'Blocked');
    assert.deepEqual(t.needsYou(), []);
    await assertStopped(t, /stopped before it was done/);
  });
});

test('GitHub out of reach before the worktree is made: made at a later poll', async () => {
  const t = await claimed({ work: { 'architect card': [HANG] } });
  const back = t.takeGithubDown();
  await assert.rejects(t.poll(), { name: 'HostError' });
  assert.equal(existsSync(t.worktree), false);
  back();
  await t.untilRunning('architect card');
  assert.deepEqual(t.needsYou(), []);
});

test('a folder where the worktree would go stops the card, and NEEDS YOU says to leave it', async () => {
  const t = await claimed();
  const folder = join(t.ctx.clone, '.claude', 'worktrees', 'kan-1-export-csv');
  mkdirSync(folder, { recursive: true });
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  const link = `${t.o.kaneo.url}/dashboard/workspace/${t.ctx.workspaceId}/project/${t.ctx.projectId}/task/${t.task.id}`;
  assert.deepEqual(t.needsYou(), [
    [
      '🔀 temper: Moved to Blocked',
      '',
      '✋ **NEEDS YOU**',
      '',
      `**Card:** [KAN-1: ${TITLE}](${link})`,
      `**What happened:** temper did not make the card's worktree, as \`${folder}\` is already there. It may hold work, so leave it.`,
      '**Built so far:** Nothing yet.',
      '',
      '**What you can do:**',
      '',
      '**A (recommended): Build it from a new card**',
      '1. Make a new card with the same type and description, and with the label `docs-only` if this card has it',
      '2. Move the new card to Ready',
      '',
      'Then: temper builds the new card, which gets a folder of its own.',
      '',
      '**B: Build it yourself**',
      '1. Run /temper:work in your own clone',
      '',
      'Then: temper builds nothing on this card.',
    ].join('\n'),
  ]);
  assert.ok(existsSync(folder));
  assert.deepEqual(t.ran(), []);
});

test('a crash between saving the story and writing the ticket loses nothing', async () => {
  const t = await claimed();
  await t.untilRunning('architect card');
  const kaneoIsBack = refuseEdits(t, KANEO_DOWN, () => t.uploads().some((name) => name.endsWith('.log.md')));
  await waitFor(async () => {
    await t.poll().catch((err) => assert.equal(err.name, 'KaneoError'));
    return readFileSync(t.storyFile, 'utf8').includes('Designed the CSV export');
  }, 'the report to be in the story');
  assert.equal(t.comment('REPORTS').includes('from the Architect'), false);
  kaneoIsBack();
  assert.equal(await t.claim(), null);
  assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
  assert.match(t.comment('REPORTS'), /Designed the CSV export/);
  assert.equal(count(t.comment('NOTES'), 'to the Architect'), 1);
  assert.match(t.comment('STATUS'), /\*\*Now:\*\* temper has stopped/);
});

describe('Kaneo refuses a file for good', { concurrency: 2 }, () => {
  test('of a session that ended: Blocked, with the file and where it is kept', async () => {
    const t = await claimed();
    await t.untilRunning('architect card');
    t.fake.state.uploadLimit = 10;
    await t.finish();
    const [architect] = sessionIds(t);
    const kept = join(t.o.paths.state, 'transcripts', 'KAN-1', `${architect}.jsonl`);
    assert.ok(t.needsYou()[0].includes(`${architect}.log.md`));
    assert.ok(t.needsYou()[0].includes(kept));
    assert.ok(t.comment('STATUS').includes(`${architect}.log.md is not attached: file too large. It is kept at ${kept}`));
    assert.ok(existsSync(kept));
    assert.deepEqual(rolesThatRan(t), ['architect card']);
    assert.equal(await t.column(), 'Blocked');
  });

  test('the start message: Blocked, and the role never starts', async () => {
    const t = await claimed();
    t.fake.state.uploadLimit = 10;
    await assertStopped(t, /start-message\.md is not attached: file too large\. It is kept at /);
    assert.deepEqual(t.ran(), []);
  });
});

describe('a role that misbehaves stops the card with its reason', { concurrency: 4 }, () => {
  const architect = GOOD_WORK['architect card'];
  for (const [what, actions, reason] of [
    ['commits on another branch', [...SKILLS, { sh: 'git checkout -q -b elsewhere' }, ...architect, DONE],
      /After the Architect, the worktree is no longer on the branch feat\/KAN-1-export-csv/],
    ['leaves files behind', [...SKILLS, ...architect, { sh: 'echo x > left.txt && echo y >> README.md' }, DONE],
      /After the Architect, these files are changed but not committed:\n```text\nREADME\.md\nleft\.txt/],
    ['leaves a merge unfinished', [
      ...SKILLS, ...architect,
      { sh: 'git rev-parse HEAD~1 > "$(git rev-parse --git-dir)/MERGE_HEAD" && echo x > README.md && git add README.md' }, DONE,
    ], /these files are changed but not committed:\n```text\nREADME\.md/],
    ['dies', [{ stderr: `it broke with ${SECRET}` }, FAILS], /stopped before it was done:\n```text\nit broke with \*\*\*/],
    ['makes the git config unsafe', [...SKILLS, ...architect, { sh: 'git config filter.x.clean /bin/x' }, DONE],
      /git config has filter\.x\.clean/],
    ['is stuck', [
      { bash: 'false' }, report(0, ['design: .scratch/export-csv/design.md\nfiles: 4', 'command: false\nstuck: it exits 1']), DONE,
    ],
      /got stuck\. This is the command that failed, and its error:\n```text\ncommand: false/],
  ]) {
    test(what, async () => {
      const t = await claimed({ work: { 'architect card': actions } });
      await assertStopped(t, reason);
      assert.deepEqual(rolesThatRan(t), ['architect card']);
      assert.equal(count(t.comment('REPORTS'), 'How the session ended:'), 1);
      assert.ok(t.uploads().includes(`${sessionIds(t)[0]}.log.md`));
      assert.equal(JSON.stringify(t.fake.requests.map(({ body }) => body)).includes('hunter'), false);
    });
  }
});

test('a role that cannot be started for good stops the card, and says so on the ticket', async () => {
  const t = await claimed();
  t.o.keys.sessionKey = async () => {
    throw new Error(`no room on the disk for ${SECRET}`);
  };
  await assertStopped(t, /The Architect could not be started:\n```text\nno room on the disk for \*\*\*/);
  assert.deepEqual(t.ran(), []);
});

test('a missing claude stops the watcher, not the card', async () => {
  const t = await claimed();
  t.o.claude = join(t.base, 'no-claude');
  await assert.rejects(t.finish(), (err) => err instanceof ClaudeMissing);
  assert.equal(await t.column(), 'In Progress');
  assert.deepEqual(t.needsYou(), []);
  assert.match(t.comment('STATUS'), /\*\*Now:\*\* temper waits for the program claude, which is missing now\. /);
});

describe('the install', { concurrency: 3 }, () => {
  const withInstall = (command) => ({ files: { '.claude/temper.md': `- Install: ${command}\n- Gates: none\n` } });

  test('that leaves new files behind stops the card', async () => {
    const t = await claimed(withInstall('echo x > new.txt'));
    await assertStopped(t, /After the install, these files are changed but not committed:\n```text\nnew\.txt/);
    assert.deepEqual(t.ran(), []);
  });

  test('that leaves thousands of files behind still tells the user what to do', async () => {
    const t = await claimed(withInstall('mkdir node_modules && cd node_modules && seq -f a-file-with-a-long-name-%g 1500 | xargs touch'));
    await assertStopped(t, /\n… cut to fit\n```\n\nBefore you move the card to Ready, [^]*\n… cut to fit\n\n\*\*Built so far:\*\* Nothing yet\.\n\n\*\*What you can do:\*\*/);
  });

  test('that is at work is told, and stopped with the build', async () => {
    const t = await claimed(withInstall('sleep 600'));
    await t.pollUntil(() => t.build.isRunning(), 'the install to start');
    assert.equal(await t.poll(), 'working');
    assert.equal(t.build.current().phase, 'the install');
    assert.match(t.comment('STATUS'), /\*\*Now:\*\* temper is installing the packages\. \*\*Next:\*\* the Architect\./);
    await t.build.stop(t.ctx, WHY);
    assert.equal(t.build.isRunning(), false);
    assert.match(t.needsYou()[0], /The watcher was told to stop/);
  });

  test('that fails stops the card with its error', async () => {
    const t = await claimed(withInstall('echo error: no such package && false'));
    await assertStopped(t, /The install failed:\n```text\nerror: no such package/);
    assert.deepEqual(t.ran(), []);
  });

  test('that changes a tracked file stops the card, and no role is blamed', async () => {
    const t = await claimed(withInstall('echo x >> README.md'));
    await assertStopped(t, /After the install, these files are changed but not committed:\n```text\nREADME\.md/);
    assert.deepEqual(t.ran(), []);
  });

  test('that works is a step on STATUS, and the Architect follows', async () => {
    const t = await claimed({ ...withInstall('true'), work: { 'architect card': [HANG] } });
    await t.untilRunning('architect card');
    assert.match(t.comment('STATUS'), /temper installed the packages/);
  });
});

test('a cost limit reached between roles stops the card before the next one', async () => {
  const t = await claimed({ limits: { cardCostLimitUsd: 2 * COST } });
  await assertStopped(t, /The card has reached its cost limit:\n```text\ncost \$0\.50 of \$0\.50/);
  assert.deepEqual(rolesThatRan(t), ['architect card', 'tech-lead card']);
});

test('main that moved on while the Engineer worked is merged before QA, who has its files', async () => {
  const t = await claimed({ work: { 'qa card': [HANG] } });
  await t.untilRunning('engineer 1');
  t.pushFiles({ 'from-main.txt': 'somebody else\n' });
  await t.untilRunning('qa card');
  assert.equal(readFileSync(join(t.ran().at(-1).cwd, 'from-main.txt'), 'utf8'), 'somebody else\n');
  assert.match(t.comment('STATUS'), /temper merged main into the branch/);
});

describe('the user takes the card away while a role works', { concurrency: 3 }, () => {
  for (const column of ['Backlog', 'Done', 'Blocked']) {
    test(`by moving it to ${column}: it stays there, with the history on it`, async () => {
      const t = await claimed({ work: { 'architect card': [HANG] } });
      await t.untilRunning('architect card');
      const { pid } = t.ran()[0];
      await t.usersBoard.moveCard(t.task.id, column);
      await t.finish();
      assert.equal(alive(pid), false);
      assert.equal(await t.column(), column);
      assert.deepEqual(t.needsYou(), []);
      assert.match(t.comment('REPORTS'), /exit: .*stopped by temper/);
      assert.ok(t.uploads().includes(`${sessionIds(t)[0]}.log.md`));
      assert.match(t.comment('STATUS'), new RegExp(`\\*\\*Now:\\*\\* temper has stopped, as the card was moved to ${column}\\.`));
      assert.deepEqual(await t.labels(), ['type:story']);
      assert.notEqual(t.fake.state.tasks[0].assigneeId, 'u_bot');
    });
  }

  test('by deleting it: the role is stopped, its log is kept on the VM and nothing else is asked of Kaneo', async () => {
    const t = await claimed({ work: { 'architect card': [HANG] } });
    await t.untilRunning('architect card');
    const dockerCallsBefore = t.dockerCalls().length;
    const [{ pid }] = t.ran();
    t.fake.state.tasks = [];
    const writes = t.fake.requests.filter(({ method, path }) => method !== 'GET' && !path.includes('/auth/')).length;
    assert.equal(await t.poll(), 'finished');
    assert.equal(alive(pid), false);
    assert.equal(t.build.isRunning(), false);
    assert.equal(t.fake.requests.filter(({ method, path }) => method !== 'GET' && !path.includes('/auth/')).length, writes);
    assert.ok(existsSync(join(t.o.paths.state, 'transcripts', 'KAN-1', `${sessionIds(t)[0]}.jsonl`)));
    assert.ok(t.posts.some((line) => /KAN-1 watch: note — deleted from the board/.test(line)));
    assert.match(readFileSync(t.o.paths.sessions, 'utf8'), /deleted/);
    assert.ok(containersWereLookedFor(t.dockerCalls().slice(dockerCallsBefore)));
  });
});

describe('stop', { concurrency: 3 }, () => {
  test('ends the role, saves its history and Blocks the card with the reason given', async () => {
    const t = await claimed({ work: { 'architect card': [HANG] } });
    await t.untilRunning('architect card');
    const [{ pid }] = t.ran();
    await t.build.stop(t.ctx, WHY);
    assert.equal(alive(pid), false);
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /temper stopped while the Architect was at work:\n```text\nThe watcher was told to stop\.\n```\nDone and safe: nothing yet\./);
    assert.match(t.needsYou()[0], /Move the card to Ready\n\nThen: temper goes on where it stopped\./);
    assert.match(t.comment('REPORTS'), /stopped by temper/);
    assert.ok(t.uploads().includes(`${sessionIds(t)[0]}.log.md`));
    assert.equal(await t.poll(), 'finished');
    assert.equal(t.needsYou().length, 1);
  });

  test('Blocks the card even when the log cannot be uploaded, and then keeps the files', async () => {
    const t = await claimed({ work: { 'architect card': [{ bash: 'pwd' }, HANG] } });
    await t.untilRunning('architect card');
    const { snapshots } = roleSessionFiles(t.o, sessionIds(t)[0]);
    await waitFor(() => existsSync(snapshots), 'the role to run its command');
    t.fake.state.uploadFails = true;
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.comment('REPORTS'), /stopped by temper/);
    assert.match(t.comment('STATUS'), /history of the Architect is not attached: storage unavailable/);
    assert.ok(existsSync(snapshots));
  });

  test('of a card that was deleted asks nothing more of Kaneo', async () => {
    const t = await claimed({ work: { 'architect card': [HANG] } });
    await t.untilRunning('architect card');
    const [{ pid }] = t.ran();
    t.fake.state.tasks = [];
    t.ctx.cards = [];
    await t.build.stop(t.ctx, WHY);
    assert.equal(alive(pid), false);
    assert.equal(await t.build.tick(t.ctx), 'finished');
  });

  test('before the first tick leaves the card in Ready', async () => {
    const t = await claimed();
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Ready');
    assert.deepEqual(t.comments(), []);
  });

  test('ends the role even when Kaneo cannot be reached at all, and says it failed', async () => {
    const t = await claimed({ work: { 'architect card': [HANG] } });
    await t.untilRunning('architect card');
    const [{ pid }] = t.ran();
    t.fake.state.commentRefusal = 503;
    await assert.rejects(t.build.stop(t.ctx, WHY), { name: 'KaneoError' });
    assert.equal(alive(pid), false);
    assert.equal(t.build.isRunning(), false);
  });
});

describe('the backup', { concurrency: 3 }, () => {
  test("commits that somebody pushed stop the role and the card, with advice that keeps everybody's", async () => {
    const t = await claimed({ work: { 'architect card': [...GOOD_WORK['architect card'].slice(0, 2), HANG] } });
    await t.untilRunning('architect card');
    const [{ pid }] = t.ran();
    git(t.worktree, 'commit', '-q', '--allow-empty', '-m', 'one');
    await t.poll();
    t.pushFiles({ 'other.txt': 'x' }, 'other');
    git(t.host.remote, 'update-ref', `refs/heads/${BRANCH}`, 'refs/heads/other');
    git(t.worktree, 'commit', '-q', '--allow-empty', '-m', 'two');
    await t.finish();
    assert.equal(alive(pid), false);
    assert.equal(await t.column(), 'Blocked');
    const [needsYou, ...others] = t.needsYou();
    assert.deepEqual(others, []);
    assert.match(needsYou, /The card's commits could not be pushed to GitHub:\n```text\n.*rejected/);
    assert.ok(needsYou.includes(`\`${realpathSync(t.worktree)}\``), needsYou);
    assert.match(needsYou, /`git -c core\.hooksPath=\/dev\/null -c credential\.helper='!gh auth git-credential' pull /);
    assert.match(needsYou, new RegExp(`\\*\\*C: Finish it yourself\\*\\*\\n1\\. Do steps 1 to 4 of A\\n`
      + `2\\. Finish the work on the branch ${BRANCH} in your own clone`));
    assert.doesNotMatch(needsYou, /delete/);
  });

  test('a push that a rule on GitHub declines stops the card with the ordinary choice', async () => {
    const t = await claimed({ work: { 'architect card': [HANG] } });
    await t.untilRunning('architect card');
    fakeBin(join(t.host.remote, 'hooks'), 'pre-receive', '#!/bin/sh\nexit 1\n');
    git(t.worktree, 'commit', '-q', '--allow-empty', '-m', 'one');
    await assertStopped(t, /could not be pushed to GitHub:\n```text\n.*pre-receive hook declined/);
    assert.ok(t.needsYou()[0].includes(goOnText('temper')), t.needsYou()[0]);
  });

  test('a branch that a role deleted stops the card', async () => {
    const t = await claimed({ work: { 'architect card': [
      { sh: `git checkout -q --detach && git branch -q -D ${BRANCH}` }, HANG,
    ] } });
    await assertStopped(t, /The card's commits could not be pushed to GitHub:/);
  });

  test('GitHub out of reach never stops the role', async () => {
    const t = await claimed({ work: { 'architect card': [HANG] } });
    await t.untilRunning('architect card');
    const back = t.takeGithubDown();
    git(t.worktree, 'commit', '-q', '--allow-empty', '-m', 'one');
    assert.equal(await t.poll(), 'working');
    assert.ok(t.posts.some((line) => /KAN-1 watch: note — the newest commits are not on GitHub yet/.test(line)));
    back();
    await t.poll();
    assert.equal(git(t.host.remote, 'rev-parse', BRANCH), git(t.worktree, 'rev-parse', 'HEAD'));
  });
});

test('a card that the user moved is not Blocked, even when its history can no longer be written', async () => {
  const t = await claimed({ work: { 'architect card': [HANG] } });
  await t.untilRunning('architect card');
  await t.usersBoard.moveCard(t.task.id, 'Backlog');
  t.fake.state.commentRefusal = 413;
  await t.finish();
  assert.equal(await t.column(), 'Backlog');
  assert.deepEqual(await t.labels(), ['type:story']);
});

test("the card's containers are removed after each role", async () => {
  const t = await claimed({ work: { 'tech-lead card': [HANG] } });
  await t.untilRunning('architect card');
  const before = t.dockerCalls().length;
  await t.untilRunning('tech-lead card');
  const calls = t.dockerCalls().slice(before);
  assert.ok(calls.some((call) => call.includes('com.docker.compose.project=temper-kan-1-card')), calls.join('\n'));
});

test("a role's key is swapped when it is due, at the latest one poll after a look at it has started", async () => {
  const t = await claimed({ work: { 'architect card': [HANG], 'investigator card': [HANG] } });
  await t.untilRunning('architect card');
  t.clock.ahead = SWAP_AFTER_MS + 60_000;
  const isSwapped = () => t.posts.some((line) => /watch: key — swapped .* KAN-1 /.test(line));
  for (let polls = 0; polls < 2 && !isSwapped(); polls += 1) assert.equal(await t.poll(), 'working');
  assert.ok(isSwapped(), t.posts.join('\n'));
});

test('an older story of the same card is not written over the new build', async () => {
  const t = await claimed({ work: { 'architect card': [FAILS] } });
  await t.finish();
  await t.usersBoard.moveCard(t.task.id, 'Ready');
  git(t.clone, 'worktree', 'remove', '--force', t.worktree);
  git(t.clone, 'branch', '-D', BRANCH);
  // As after a restart: a card that temper holds goes on, and is not built anew.
  t.m.stoppedCards.clear();
  t.clock.ahead = 3_600_000;
  assert.notEqual(await t.claim(), null);
  await t.pollUntil(() => t.comments().filter((text) => text.includes('**REPORTS**')).length === 2, 'the second build to begin');
  assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
});

test('a Kaneo that takes no more comments for good still gets the card Blocked', async () => {
  const t = await claimed();
  await t.untilRunning('architect card');
  t.ctx.board.editComment = async () => {
    throw new KaneoError({ status: 413, code: 'TOO_LARGE', message: 'too large' });
  };
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.match(t.needsYou()[0], /too large/);
  assert.match(readFileSync(t.storyFile, 'utf8'), /Designed the CSV export/);
  assert.ok(existsSync(roleSessionFiles(t.o, sessionIds(t)[0]).snapshots));
});
