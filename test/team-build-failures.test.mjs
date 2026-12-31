import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync, renameSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { UploadRefused } from '../lib/board.ts';
import { KaneoError } from '../lib/kaneo.ts';
import { landCard } from '../lib/land.ts';
import { keepPullHeads } from './helpers/git-fixture.mjs';
import { prStore } from '../lib/prs.ts';
import { upkeepPr } from '../lib/upkeep.ts';
import { cardSpeaker } from '../lib/watch/card-speaker.ts';
import { alive } from './helpers/alive.mjs';
import {
  architectAboutToFail, assertStopped, claimed, containersWereLookedFor, count, refuseEdits, rewriteOnGithub, sessionIds,
  tickAlone, WHY,
} from './helpers/build-checks.mjs';
import { BRANCH, closeBuildRigs, DONE, HANG, openBuildRigs, rolesThatRan } from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { choiceText, MOVE_TO_READY } from './helpers/needs-you-choices.mjs';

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

  test('takes the last commits to GitHub when the card was deleted', async () => {
    const t = await architectAtWork();
    commitInWorktree(t, 'one');
    t.fake.state.tasks = [];
    assert.equal(await tickAlone(t), 'finished');
    assert.equal(git(t.host.remote, 'rev-parse', BRANCH), git(t.worktree, 'rev-parse', 'HEAD'));
    assert.doesNotMatch(t.posts.join('\n'), ONLY_IN_THE_CLONE);
  });

  test('that fails for a deleted card is in the log', async () => {
    const t = await architectAtWork();
    commitInWorktree(t, 'one');
    t.fake.state.tasks = [];
    t.takeGithubDown();
    assert.equal(await tickAlone(t), 'finished');
    assert.match(t.posts.join('\n'), /KAN-1 watch: note — deleted from the board.* The newest commits are only in temper's clone, not on GitHub: .*remote\.git/);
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
    assert.match(t.needsYou()[0], /Move the card to Ready\n\nThen: temper goes on where it stopped\./);
    assert.doesNotMatch(t.needsYou()[0], ONLY_IN_THE_CLONE);
    t.github.setState({ fail: {} });
    await goesOnAfterRestart(t);
    await t.pollUntil(() => prStore(t.o.paths.prs).get(t.task.id) !== null, 'the pull request to be there');
  });
});

// Only what is on the card and in the clone is left of the build.
async function goesOnAfterRestart(t) {
  t.m.stoppedCards.clear();
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  assert.notEqual(await t.claim(), null);
  await t.pollUntil(() => rolesThatRan(t).length === 2, 'the Architect to go on');
  assert.deepEqual(rolesThatRan(t), ['architect card', 'architect card']);
}

describe('the last push of a build that stops after somebody else pushed', { concurrency: 2 }, () => {
  async function stopped(spoil = () => {}) {
    const t = await architectAtWork();
    commitInWorktree(t, 'one');
    await t.poll();
    commitInWorktree(t, 'two');
    rewriteOnGithub(t);
    const folder = realpathSync(t.worktree);
    spoil(t);
    await t.build.stop(t.ctx, WHY);
    return { t, needsYou: t.needsYou()[0], folder };
  }

  test("says why it stopped, with advice that keeps everybody's commits, and goes on after it", async () => {
    const { t, needsYou, folder } = await stopped();
    assert.match(needsYou, /The watcher was told to stop\./);
    const keepBoth = "**A (recommended): Keep everybody's commits, and go on**\n"
      + `1. On the watcher's machine, as the watcher's user, go to the card's worktree \`${folder}\``;
    assert.ok(needsYou.includes(keepBoth), needsYou);
    assert.doesNotMatch(needsYou, /delete/);
    assert.match(needsYou, /\n5\. Move the card to Ready\n\nThen: temper goes on where it stopped\./);
    assert.match(needsYou, new RegExp(`\\*\\*C: Finish it yourself\\*\\*\\n1\\. Do steps 1 to 4 of A\\n`
      + `2\\. Finish the work on the branch ${BRANCH} in your own clone`));
    // A new card is only offered once both sides' commits are kept.
    assert.match(needsYou, /\*\*D: Start again with a new card\*\*\n1\. Do steps 1 to 4 of A\n/);
    git(folder, 'pull', '--no-rebase', 'origin', BRANCH);
    git(folder, 'push', 'origin', BRANCH);
    const both = git(folder, 'rev-parse', 'HEAD');
    await goesOnAfterRestart(t);
    assert.equal(git(folder, 'merge-base', 'HEAD', both), both);
    assert.equal(t.needsYou().length, 1);
  });

  test('names no worktree that a role put something else in the place of', async () => {
    const { needsYou, folder } = await stopped((t) => {
      renameSync(t.worktree, `${t.worktree}-moved`);
      symlinkSync(`${t.worktree}-moved`, t.worktree);
    });
    assert.ok(!needsYou.includes(folder), needsYou);
    assert.match(needsYou, /make a worktree of \S+ in temper's clone, and go there/);
  });
});

describe('commits that no push took to GitHub are kept when the pull request ends', { concurrency: 3 }, () => {
  const recordOf = (t) => prStore(t.o.paths.prs).get(t.task.id);
  const atWork = (t) => ({ board: t.ctx.board, host: t.ctx.host, clone: t.ctx.clone, prs: prStore(t.o.paths.prs),
    home: t.o.home, secrets: t.o.secrets, ...cardSpeaker(t.o, t.m, t.ctx) });
  const tipInClone = (t) => git(t.ctx.clone, 'rev-parse', `refs/heads/${BRANCH}`);
  const endPullRequest = (t, state) => {
    keepPullHeads(t.host.remote, t.github.state().prs);
    t.github.setState({ prs: t.github.state().prs.map((pr) => ({ ...pr, state })) });
  };

  for (const state of ['MERGED', 'CLOSED']) {
    test(`${state} after the watcher was killed during the build`, async () => {
      const t = await architectAtWork();
      commitInWorktree(t, 'one');
      await t.poll();
      commitInWorktree(t, 'two');
      const tip = tipInClone(t);
      endPullRequest(t, state);
      await upkeepPr({ rec: recordOf(t), ...atWork(t) });
      assert.equal(tipInClone(t), tip);
    });
  }

  test('MERGED by the user, who finished a card that waits in Blocked: the card moves to Done', async () => {
    const t = await architectAtWork();
    commitInWorktree(t, 'one');
    await t.poll();
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Blocked');
    endPullRequest(t, 'MERGED');
    assert.equal(await upkeepPr({ rec: recordOf(t), ...atWork(t) }), 'done');
    assert.equal(await t.column(), 'Done');
  });

  test('CLOSED after the build was handed over while GitHub was out of reach', async () => {
    const t = await claimed();
    await t.untilRunning('check card');
    const back = t.takeGithubDown();
    await t.finish();
    assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
    const card = await t.ctx.board.getCard(t.task.id);
    const landed = await landCard({ card, target: 'main', projectId: t.ctx.projectId, version: null, ...atWork(t) });
    assert.equal(landed.skip, true);
    back();
    const tip = tipInClone(t);
    assert.notEqual(git(t.host.remote, 'rev-parse', BRANCH), tip);
    endPullRequest(t, 'CLOSED');
    await upkeepPr({ rec: recordOf(t), ...atWork(t) });
    assert.equal(tipInClone(t), tip);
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
    const { t, letItFail } = await architectAboutToFail();
    const { upload } = t.ctx.board;
    const seen = [];
    t.ctx.board.upload = async (...args) => {
      seen.push([now(t), ...(await t.labels())]);
      return upload(...args);
    };
    letItFail();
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

  test('an error with a secret of several lines, of which the card shows none', async () => {
    const t = await claimed();
    t.m.secrets.push('BEGIN KEY\nabcdef\nEND KEY');
    t.ctx.board.upload = async () => {
      throw new KaneoError({ status: 403, code: undefined, message: 'no room for BEGIN KEY\nabcdef\nEND KEY' });
    };
    await assertStopped(t, /start-message\.md is not attached: no room for \*\*\*/);
    assert.equal([...t.comments(), ...t.posts].join('\n').includes('BEGIN KEY'), false);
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

  test('has the name and id of the key it was given in REPORTS', async () => {
    const t = await claimed();
    const { sessionKey } = t.o.keys;
    const given = [];
    t.o.keys.sessionKey = async (session) => {
      const { record } = await sessionKey(session);
      given.push(record);
      throw new Error('no room on the disk');
    };
    await assertStopped(t, /The Architect could not be started/);
    const [{ name, id }] = given;
    assert.ok(t.comment('REPORTS').includes(`keys: ${name} (id ${id})`), t.comment('REPORTS'));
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
  const { t, letItFail } = await architectAboutToFail();
  t.ctx.board.assign = async () => {
    throw FORBIDDEN;
  };
  letItFail();
  await assertStopped(t, /stopped before it was done/);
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
  await assertStopped(t, /The card has reached its cost limit:\n```text\ncost \$0\.00 of \$0\.00/);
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
    assert.match(t.comment('STATUS'), /The Architect: was stopped by temper \(cost unknown\)/);
    assert.equal(t.uploads().filter(isArchitectsLog).length, 1);
    // Nothing besides what happened: an `also` would be a paragraph of its own before what is built.
    assert.match(t.needsYou()[0], /[^\n]\n\*\*Built so far:\*\*/);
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
    assert.match(t.needsYou()[0],
      /\n\n[^\n]*temper could not put all of the history of the Architect on the card: too large; its log is kept at [^\n]*\n\n\*\*Built so far:\*\*/);
  });

  // As the watcher stops a build when it ends itself: it has no listing to look the card up in.
  const stopWithoutListing = (t) => t.build.stop({ ...t.ctx, cards: [] }, WHY);

  function assertKeptOnTheVm(t, dockerCallsBefore) {
    const lines = readFileSync(t.o.paths.sessions, 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(lines.map(({ session }) => session), sessionIds(t));
    assert.match(lines[0].outcome, /^the Architect: stopped by temper$/);
    assert.ok(existsSync(keptLog(t)));
    assert.ok(containersWereLookedFor(t.dockerCalls().slice(dockerCallsBefore)));
    assert.equal(t.build.isRunning(), false);
  }

  test('and one failed request for its column: the history is saved, and the card is Blocked', async () => {
    const t = await architectAtWork();
    const dockerCallsBefore = t.dockerCalls().length;
    const { columnOf } = t.ctx.board;
    t.ctx.board.columnOf = async () => {
      t.ctx.board.columnOf = columnOf;
      throw NO_ANSWER;
    };
    await stopWithoutListing(t);
    assertKeptOnTheVm(t, dockerCallsBefore);
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /The watcher was told to stop\./);
    assert.match(t.comment('REPORTS'), /exit: .*stopped by temper/);
    assert.equal(t.uploads().filter(isArchitectsLog).length, 1);
    assert.deepEqual(await t.labels(), ['type:story']);
  });

  test('and no column to be read: a card that the user moved meanwhile stays there', async () => {
    const t = await architectAtWork();
    const { columnOf } = t.ctx.board;
    t.ctx.board.columnOf = async () => {
      t.ctx.board.columnOf = columnOf;
      throw NO_ANSWER;
    };
    await t.usersBoard.moveCard(t.task.id, 'Backlog');
    await stopWithoutListing(t);
    assert.equal(await t.column(), 'Backlog');
    assert.deepEqual(t.needsYou(), []);
    assert.match(t.comment('REPORTS'), /exit: .*stopped by temper/);
  });

  test('and no listing while Kaneo is down throughout: all is kept, and the next claim writes the report', async () => {
    const t = await architectAtWork();
    const dockerCallsBefore = t.dockerCalls().length;
    const { request } = t.o.client;
    t.o.client.request = async () => {
      throw NO_ANSWER;
    };
    await assert.rejects(stopWithoutListing(t), /socket hang up/);
    assertKeptOnTheVm(t, dockerCallsBefore);
    t.o.client.request = request;
    assert.equal(await t.claim(), null);
    assert.equal(await t.column(), 'Blocked');
    assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
    assert.match(t.comment('REPORTS'), /exit: .*stopped by temper/);
    assert.match(t.comment('REPORTS'), /Attached: .*\.log\.md\]/);
    assert.equal(t.uploads().filter(isArchitectsLog).length, 1);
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

  test('of a card that has no branch yet: NEEDS YOU says nothing of a branch', async () => {
    const t = await claimed(ARCHITECT_HANGS);
    const back = t.takeGithubDown();
    await assert.rejects(t.finish(), { name: 'HostError' });
    back();
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /The watcher was told to stop\./);
    assert.ok(t.needsYou()[0].includes(choiceText('A (recommended)', 'Build it with temper', ['Put that right', MOVE_TO_READY],
      'temper starts on the card.')), t.needsYou()[0]);
    assert.doesNotMatch(t.needsYou()[0], /branch/);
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

test('a card let go of while it waits to be Blocked is not Blocked any more', async () => {
  const { t, letItFail } = await architectAboutToFail();
  const { moveCard } = t.ctx.board;
  t.ctx.board.moveCard = async () => {
    throw NO_ANSWER;
  };
  letItFail();
  await assert.rejects(t.finish(), /socket hang up/);
  t.ctx.board.moveCard = moveCard;
  await t.build.letGo(t.ctx, 'its pull request was closed');
  assert.equal(t.build.isOver(), true);
  assert.equal(await t.column(), 'In Progress');
  assert.deepEqual(t.needsYou(), []);
  assert.equal(now(t), 'temper has stopped, as its pull request was closed');
});

test('a role label that Kaneo refuses for good to take off does not keep the card from being Blocked', async () => {
  const { t, letItFail } = await architectAboutToFail();
  t.ctx.board.unlabel = async () => {
    throw new KaneoError({ status: 400, code: 'BAD_REQUEST', message: 'no such label' });
  };
  letItFail();
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.match(t.needsYou()[0], /stopped before it was done/);
  assert.match(t.comment('REPORTS'), /from the Architect/);
  assert.ok(t.posts.some((line) => /KAN-1 watch: note — .*label role:architect.*no such label/.test(line)));
});

test('a role label that Kaneo refused to take off is tried again when the next role ends', async () => {
  const t = await claimed({ work: { 'tech-lead card': [HANG] } });
  const { unlabel } = t.ctx.board;
  t.ctx.board.unlabel = async () => {
    throw new KaneoError({ status: 400, code: 'BAD_REQUEST', message: 'no such label' });
  };
  await t.untilRunning('tech-lead card');
  assert.deepEqual(await t.labels(), ['type:story', 'role:architect', 'role:tech-lead']);
  t.ctx.board.unlabel = unlabel;
  await t.build.stop(t.ctx, WHY);
  assert.deepEqual(await t.labels(), ['type:story']);
});

test('a card deleted while its history is uploaded ends the build with a note, and nobody is asked anything', async () => {
  const { t, letItFail } = await architectAboutToFail();
  const { upload } = t.ctx.board;
  t.ctx.board.upload = async (...args) => {
    t.fake.state.tasks = [];
    return upload(...args);
  };
  letItFail();
  await t.finish();
  assert.ok(t.posts.some((line) => /KAN-1 watch: note — deleted from the board/.test(line)), t.posts.join('\n'));
  assert.deepEqual(t.needsYou(), []);
  assert.equal(t.build.isOver(), true);
});

test('a role whose log folder cannot be read is saved without its log, and the card is Blocked', async () => {
  const spoilLogFolder = { sh: 'rm -rf "$HOME/.claude/projects" && touch "$HOME/.claude/projects"' };
  const t = await claimed({ work: { 'architect card': [{ transcript: null }, spoilLogFolder, DONE] } });
  await assertStopped(t, /could not check its report:\n```text\nENOTDIR/);
  assert.match(t.comment('REPORTS'), /, from the Architect:[^]*exit: code 0/);
  assert.match(t.comment('STATUS'), /\.jsonl is not attached: ENOTDIR/);
  assert.ok(t.posts.some((line) => /KAN-1 watch: note — the log of session \S+ cannot be looked for: ENOTDIR/.test(line)), t.posts.join('\n'));
});
