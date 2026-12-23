import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { UploadRefused } from '../lib/board.ts';
import { KaneoError } from '../lib/kaneo.ts';
import { alive } from './helpers/alive.mjs';
import { assertStopped, claimed, count, refuseEdits, sessionIds, WHY } from './helpers/build-checks.mjs';
import { BRANCH, closeBuildRigs, DONE, HANG, openBuildRigs, rolesThatRan } from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { waitFor } from './helpers/wait-for.mjs';

const ARCHITECT_HANGS = { work: { 'architect card': [HANG] } };
const ONLY_IN_THE_CLONE = /newest commits are only in temper's clone, not on GitHub: /;
const NO_ANSWER = new KaneoError({ status: 0, code: 'NETWORK', message: 'Kaneo request failed: socket hang up' });
const FORBIDDEN = new KaneoError({ status: 403, code: 'MISSING_PERMISSION', message: 'You do not have permission' });
const TOO_LARGE = new KaneoError({ status: 413, code: 'TOO_LARGE', message: 'too large' });

before(openBuildRigs);
after(closeBuildRigs);

const now = (t) => /\*\*Now:\*\* (.*)\. \*\*Next:\*\*/.exec(t.comment('STATUS'))?.[1];
const commitInWorktree = (t, message) => git(t.worktree, 'commit', '-q', '--allow-empty', '-m', message);
const writes = (t) => t.fake.requests.filter(({ method, path }) => method !== 'GET' && !path.includes('/auth/')).length;

async function architectAtWork(options = ARCHITECT_HANGS) {
  const t = await claimed(options);
  await t.untilRunning('architect card');
  return t;
}

// The board is read, and then the build works: nothing is pushed in between.
async function tickAlone(t) {
  t.ctx.cards = await t.ctx.board.listCards();
  return t.build.tick(t.ctx);
}

function rewriteOnGithub(t) {
  t.pushFiles({ 'other.txt': 'x' }, 'other');
  git(t.host.remote, 'update-ref', `refs/heads/${BRANCH}`, 'refs/heads/other');
}

const deleteBranch = (t) => {
  git(t.worktree, 'checkout', '-q', '--detach');
  git(t.worktree, 'branch', '-q', '-D', BRANCH);
};

describe('the last push', { concurrency: 4 }, () => {
  test('takes the last commits to GitHub when the user moved the card, and STATUS has the pull request', async () => {
    const t = await architectAtWork();
    commitInWorktree(t, 'one');
    await t.usersBoard.moveCard(t.task.id, 'Backlog');
    assert.equal(await tickAlone(t), 'finished');
    assert.equal(git(t.host.remote, 'rev-parse', BRANCH), git(t.worktree, 'rev-parse', 'HEAD'));
    assert.match(t.comment('STATUS'), /\*\*Pull request:\*\* https:\/\/github\.com\/o\/r\/pull\/1/);
    assert.doesNotMatch(t.comment('STATUS'), ONLY_IN_THE_CLONE);
  });

  for (const [what, spoil, reason] of [
    ['GitHub is out of reach', (t) => t.takeGithubDown(), /remote\.git/],
    ['GitHub refuses it', rewriteOnGithub, /rejected/],
    ['the branch is gone', deleteBranch, /feat\/KAN-1-export-csv/],
  ]) {
    test(`that fails as ${what} is in NEEDS YOU when the card is Blocked`, async () => {
      const t = await architectAtWork();
      commitInWorktree(t, 'one');
      await t.poll();
      commitInWorktree(t, 'two');
      spoil(t);
      await t.build.stop(t.ctx, WHY);
      const [needsYou] = t.needsYou();
      assert.match(needsYou, /The watcher was told to stop\./);
      assert.match(needsYou, ONLY_IN_THE_CLONE);
      assert.match(needsYou, reason);
    });

    test(`that fails as ${what} is a step on STATUS when the user moved the card`, async () => {
      const t = await architectAtWork();
      commitInWorktree(t, 'one');
      await t.poll();
      commitInWorktree(t, 'two');
      spoil(t);
      await t.usersBoard.moveCard(t.task.id, 'Backlog');
      await t.finish();
      assert.equal(await t.column(), 'Backlog');
      assert.deepEqual(t.needsYou(), []);
      assert.equal(count(t.comment('STATUS'), 'newest commits are only in temper'), 1);
      assert.match(t.comment('STATUS'), reason);
    });
  }

  test('whose commits arrive while the pull request does not says only that', async () => {
    const t = await architectAtWork();
    commitInWorktree(t, 'one');
    t.github.setState({ fail: { 'pr create': 'HTTP 502' } });
    await t.build.stop(t.ctx, WHY);
    assert.match(t.needsYou()[0], /The commits are on GitHub, but their draft pull request is not there yet: HTTP 502/);
    assert.doesNotMatch(t.needsYou()[0], ONLY_IN_THE_CLONE);
  });
});

describe('a tick that waits says on the ticket what for', { concurrency: 4 }, () => {
  test('when storage does not answer as a role ends: nobody is at work, and later all is there once', async () => {
    const t = await claimed({ work: { 'tech-lead card': [HANG] } });
    await t.untilRunning('architect card');
    t.fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await waitFor(() => t.poll().then(() => false, (err) => /storage did not answer/.test(err.message)), 'the tick to wait');
    assert.match(now(t), /^temper waits for Kaneo, and tries again at every poll: Kaneo's storage did not answer the upload of /);
    assert.deepEqual(await t.labels(), ['type:story']);
    const before = writes(t);
    await assert.rejects(t.poll(), /storage did not answer/);
    // Asking for the upload's address is the only write.
    assert.equal(writes(t), before + 1);
    t.fetch = fetch;
    await t.untilRunning('tech-lead card');
    assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
    assert.equal(count(t.comment('STATUS'), 'The Architect: Designed'), 1);
  });

  test('while its history is being saved, a role that ended is not said to be at work', async () => {
    const t = await claimed({ work: { 'architect card': [DONE] } });
    await t.untilRunning('architect card');
    const { upload } = t.ctx.board;
    const seen = [];
    t.ctx.board.upload = async (...args) => {
      seen.push([now(t), ...(await t.labels())]);
      return upload(...args);
    };
    await t.finish();
    assert.deepEqual(seen[0], ['the Architect has ended, and temper is saving its history', 'type:story']);
  });

  test('when no session key can be made: nobody is at work, and STATUS and label are right once it starts', async () => {
    const t = await claimed(ARCHITECT_HANGS);
    const { sessionKey } = t.o.keys;
    t.o.keys.sessionKey = async () => {
      throw NO_ANSWER;
    };
    await assert.rejects(t.finish(), /socket hang up/);
    assert.match(now(t), /^temper waits for Kaneo, .*: Kaneo request failed: socket hang up$/);
    assert.deepEqual(await t.labels(), ['type:story']);
    const before = writes(t);
    await assert.rejects(t.poll(), /socket hang up/);
    assert.equal(writes(t), before);
    t.o.keys.sessionKey = sessionKey;
    await t.untilRunning('architect card');
    await t.poll();
    assert.equal(now(t), 'the Architect is at work');
    assert.deepEqual(await t.labels(), ['type:story', 'role:architect']);
    assert.equal(count(t.comment('NOTES'), 'to the Architect'), 1);
  });

  test('when the label itself cannot be made: it is made once Kaneo is back', async () => {
    const t = await claimed(ARCHITECT_HANGS);
    const { label, unlabel } = t.ctx.board;
    const down = async () => {
      throw NO_ANSWER;
    };
    Object.assign(t.ctx.board, { label: down, unlabel: down });
    await assert.rejects(t.finish(), /socket hang up/);
    Object.assign(t.ctx.board, { label, unlabel });
    await t.untilRunning('architect card');
    assert.deepEqual(await t.labels(), ['type:story', 'role:architect']);
  });

  test('when GitHub is out of reach', async () => {
    const t = await claimed(ARCHITECT_HANGS);
    const back = t.takeGithubDown();
    await assert.rejects(t.poll(), { name: 'HostError' });
    assert.match(now(t), /^temper waits for GitHub, and tries again at every poll: /);
    back();
    await t.untilRunning('architect card');
    assert.equal(now(t), 'the Architect is at work');
  });

  test('and when that cannot be written either, the first error is the one that is thrown', async () => {
    const t = await claimed(ARCHITECT_HANGS);
    await t.poll();
    t.fetch = async () => {
      t.fake.state.commentRefusal = 503;
      throw new TypeError('fetch failed');
    };
    await assert.rejects(t.poll(), /storage did not answer/);
    t.fake.state.commentRefusal = null;
  });
});

describe('what only a person can put right stops the card', { concurrency: 2 }, () => {
  test('an upload that Kaneo forbids', async () => {
    const t = await claimed();
    t.ctx.board.upload = async (_card, { name }) => {
      throw new UploadRefused(name, 403);
    };
    await assertStopped(t, /start-message\.md is not attached: the upload of .* was refused \(403\)/);
  });

  test("a mirror that holds what temper didn't write", async () => {
    const t = await architectAtWork();
    git(t.ctx.host.mirror, 'config', 'http.proxy', 'http://elsewhere');
    await assertStopped(t, /The card's commits could not be pushed to GitHub:\n```text\nmirror .*remove the mirror/);
  });
});

describe('where the card is', { concurrency: 3 }, () => {
  test('is read again just before it is Blocked: a card that the user moved stays there', async () => {
    const t = await architectAtWork();
    t.ctx.cards = await t.ctx.board.listCards();
    await t.usersBoard.moveCard(t.task.id, 'Backlog');
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Backlog');
    assert.deepEqual(t.needsYou(), []);
    assert.match(now(t), /^temper has stopped, as the card was moved to Backlog$/);
  });

  test('is asked of the card itself when the listing leaves it out: the role works on', async () => {
    const t = await architectAtWork();
    t.ctx.cards = [];
    assert.equal(await t.build.tick(t.ctx), 'working');
    assert.equal(alive(t.ran()[0].pid), true);
    assert.equal(t.build.isRunning(), true);
  });
});

test('a card whose hand-over went through without an answer is finished, wherever landing took it', async () => {
  const t = await claimed();
  await t.untilRunning('check card');
  const { label } = t.ctx.board;
  t.ctx.board.label = async (id, name) => {
    await label(id, name);
    if (name === 'ready-to-land') throw NO_ANSWER;
  };
  await assert.rejects(t.finish(), /socket hang up/);
  await t.usersBoard.moveCard(t.task.id, 'In Review');
  assert.equal(await t.poll(), 'finished');
  assert.equal(await t.column(), 'In Review');
  assert.equal(now(t), 'the team is done, and temper runs the gates');
  assert.match(t.comment('STATUS'), /\*\*Next:\*\* you merge the pull request/);
  assert.deepEqual(t.needsYou(), []);
});

describe('a role that cannot be started', { concurrency: 2 }, () => {
  async function withoutRoom() {
    const t = await claimed();
    const starts = [];
    t.o.keys.sessionKey = async ({ sessionId }) => {
      starts.push(sessionId);
      throw new Error('no room on the disk');
    };
    return { t, starts };
  }
  const saysItFailed = (text) => text.includes('could not be started');

  test('is tried once, however often the ticket has to be written', async () => {
    const { t, starts } = await withoutRoom();
    const kaneoIsBack = refuseEdits(t, NO_ANSWER, saysItFailed);
    await assert.rejects(t.finish(), /socket hang up/);
    await assert.rejects(t.poll(), /socket hang up/);
    kaneoIsBack();
    await assertStopped(t, /The Architect could not be started:\n```text\nno room on the disk/);
    assert.equal(starts.length, 1);
    assert.equal(count(t.comment('STATUS'), 'The Architect could not be started: no room on the disk'), 1);
    assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
  });

  test('keeps its reason when the ticket refuses the text for good', async () => {
    const { t } = await withoutRoom();
    refuseEdits(t, TOO_LARGE, saysItFailed);
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /The Architect could not be started:\n```text\nno room on the disk/);
  });
});

test('a card that cannot be handed back is Blocked once, with a note', async () => {
  const t = await claimed({ work: { 'architect card': [DONE] } });
  await t.untilRunning('architect card');
  t.ctx.board.assign = async () => {
    throw FORBIDDEN;
  };
  await assertStopped(t, /ended without writing a report/);
  assert.ok(t.posts.some((line) => /KAN-1 watch: note — could not hand the card back: You do not have permission/.test(line)));
});

test('a link to the pull request that Kaneo refuses for good does not end the role', async () => {
  const t = await architectAtWork();
  const kaneoTakesIt = refuseEdits(t, TOO_LARGE, (text) => text.includes('/pull/1'));
  commitInWorktree(t, 'one');
  assert.equal(await t.poll(), 'working');
  assert.equal(alive(t.ran()[0].pid), true);
  assert.ok(t.posts.some((line) => /KAN-1 watch: note — its comments are not up to date: too large/.test(line)));
  kaneoTakesIt();
  assert.equal(await t.poll(), 'working');
  assert.match(t.comment('STATUS'), /\/pull\/1/);
});

test('a cost limit that is reached stops the card before the first role', async () => {
  const t = await claimed({ limits: { cardCostLimitUsd: 0 } });
  await assertStopped(t, /The card has reached its cost limit: cost \$0\.00 of \$0\.00/);
  assert.deepEqual(rolesThatRan(t), []);
});

describe('a stop with something unsaved', { concurrency: 3 }, () => {
  const isArchitectsLog = (name) => name.endsWith('.log.md');
  const keptLog = (t) => join(t.o.paths.state, 'transcripts', 'KAN-1', `${sessionIds(t)[0]}.jsonl`);

  test('saves the whole history although the label could not be taken off', async () => {
    const t = await architectAtWork();
    const { unlabel } = t.ctx.board;
    t.ctx.board.unlabel = async (...args) => {
      t.ctx.board.unlabel = unlabel;
      await unlabel(...args);
      throw NO_ANSWER;
    };
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.comment('REPORTS'), /exit: .*stopped by temper/);
    assert.match(t.comment('STATUS'), /The Architect: was stopped by temper cost unknown/);
    assert.equal(t.uploads().filter(isArchitectsLog).length, 1);
    assert.doesNotMatch(t.needsYou()[0], /Also:/);
    assert.deepEqual(await t.labels(), ['type:story']);
  });

  test('with a report that one failed write kept off the ticket, writes it as it closes', async () => {
    const t = await architectAtWork();
    let isRefused = true;
    refuseEdits(t, NO_ANSWER, (text) => {
      const isFirstReport = isRefused && text.includes('was stopped by temper');
      if (isFirstReport) isRefused = false;
      return isFirstReport;
    });
    await t.build.stop(t.ctx, WHY);
    assert.equal(isRefused, false);
    assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
    assert.equal(count(t.comment('STATUS'), 'The Architect: was stopped by temper'), 1);
    assert.doesNotMatch(t.needsYou()[0], /history of the Architect/);
  });

  test('that the ticket refuses for good says in NEEDS YOU what is missing', async () => {
    const t = await architectAtWork();
    refuseEdits(t, TOO_LARGE, (text) => text.includes('was stopped by temper'));
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /Also:.* temper could not put all of the history of the Architect on the card, and keeps its log at /);
  });

  test('and Kaneo down throughout: the log is where the note says, and the next claim writes the report', async () => {
    const t = await architectAtWork();
    const { request } = t.o.client;
    t.o.client.request = async () => {
      throw NO_ANSWER;
    };
    await assert.rejects(t.build.stop(t.ctx, WHY), /socket hang up/);
    assert.equal(t.build.isRunning(), false);
    assert.ok(t.posts.some((line) => line.includes('history of the Architect') && line.includes(keptLog(t))), t.posts.join('\n'));
    assert.ok(existsSync(keptLog(t)));
    t.o.client.request = request;
    assert.equal(await t.claim(), null);
    assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
  });

  test('of a role that waits to start: STATUS says that it was not started', async () => {
    const t = await claimed(ARCHITECT_HANGS);
    t.o.keys.sessionKey = async () => {
      throw NO_ANSWER;
    };
    await assert.rejects(t.finish(), /socket hang up/);
    await t.build.stop(t.ctx, WHY);
    assert.match(t.needsYou()[0], /The watcher was told to stop\./);
    assert.match(t.comment('STATUS'), /The Architect starts, on Opus.*\n.*The Architect was not started, as the build ended first/);
    assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
  });
});

test('a role label that Kaneo refuses for good to take off does not keep the card from being Blocked', async () => {
  const t = await claimed({ work: { 'architect card': [DONE] } });
  await t.untilRunning('architect card');
  t.ctx.board.unlabel = async () => {
    throw new KaneoError({ status: 400, code: 'BAD_REQUEST', message: 'no such label' });
  };
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.match(t.needsYou()[0], /ended without writing a report/);
  assert.match(t.comment('REPORTS'), /from the Architect/);
  assert.ok(t.posts.some((line) => /KAN-1 watch: note — .*label role:architect.*no such label/.test(line)));
});

test('a role whose log folder cannot be read is saved without its log, and the card is Blocked', async () => {
  const spoilLogFolder = { sh: 'rm -rf "$HOME/.claude/projects" && touch "$HOME/.claude/projects"' };
  const t = await claimed({ work: { 'architect card': [{ transcript: null }, spoilLogFolder, DONE] } });
  await assertStopped(t, /could not check its report:\n```text\nENOTDIR/);
  assert.match(t.comment('REPORTS'), /, from the Architect:[^]*exit: code 0/);
  assert.match(t.comment('STATUS'), /\.jsonl is not attached: ENOTDIR/);
  assert.ok(t.posts.some((line) => /KAN-1 watch: note — the log of session \S+ cannot be looked for: ENOTDIR/.test(line)), t.posts.join('\n'));
});
