import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  bash, CODE, commit, FOLLOWS_PROJECT, GATE, HANG, report, teamScript, writeFile,
} from './helpers/build-rig.mjs';
import {
  finishedProject, inReview, inRemote, moveToOtherProject, movesOf, openedPullRequest, poll, polls, PROJECT, push, recordOf, restart,
  setPullRequest, takeOutOfProject,
} from './helpers/finished-project.mjs';
import { session } from './helpers/fix-sessions.mjs';
import { goToNewComputer } from './helpers/new-computer.mjs';
import { choresOf, claimAgain, claimNothing, fileOn, hasAllOfMain, parentsOf } from './helpers/project-with-main.mjs';
import { pullRequests, rolesThatRan } from './helpers/team-watcher.mjs';
import { pollUntil } from './helpers/typed-cards.mjs';
import { atEachWrite } from './helpers/each-write.mjs';
import { BOT_PASSWORD, fake, git, ID, leaveOut, leaveToLanding, sessionTickets } from './helpers/watch-setup.mjs';

const BRANCH = 'feat/KAN-4-bring-main-into-the-project';
const SLUG = 'kan-4-bring-main-into-the-project';
const BOTH = 'a link, short\n';
const OUT_OF_PROJECT = /\[KAN-4: Bring main into the project\]\(\S+\) is to bring main into this project, but is not a part of it any more/;
const tipOf = (t, branch = PROJECT) => t.onRemote(`refs/heads/${branch}`);
const short = (sha) => sha.slice(0, 12);

// The project has `link.txt` too, with other words in it.
const conflictWithMain = (t, text = 'a short link\n') => push(t, { 'link.txt': text }, 'main');

async function withChore(started) {
  const t = await started;
  claimNothing(t);
  conflictWithMain(t);
  await poll(t);
  const [chore, ...others] = await choresOf(t);
  assert.deepEqual(others, []);
  t.tasks.chore = Object.assign(fake.state.tasks.find(({ id }) => id === chore.id), { projectId: t.kan.project.id });
  return t;
}

describe('main and the project conflict', () => {
  test('one Chore under the Initiative names the files, and the last QA card has its turn again after it', async () => {
    const t = await withChore(finishedProject());
    const tip = tipOf(t);
    await polls(t, 2);
    const [chore, ...others] = await choresOf(t);
    const { ticket, type, column, parentId } = chore;
    assert.deepEqual({ ticket, type, column, parentId },
      { ticket: 'KAN-4', type: 'chore', column: 'Ready', parentId: t.tasks.init.id });
    assert.deepEqual(others, []);
    assert.match(chore.description, new RegExp(`^Main into KAN-1, at ${short(tipOf(t, 'main'))}\n`));
    assert.match(chore.description, /## Files in conflict\n\n- `link\.txt`\n/);
    const qaCard = await t.card('lastQa');
    assert.deepEqual([qaCard.column, qaCard.blockedBy.includes(chore.id)], ['Ready', true]);
    assert.deepEqual([tipOf(t), pullRequests(t), t.needsYou('init')], [tip, [], []]);
  });

  test('a secret in the name of a file is not on the Chore', async () => {
    const t = await finishedProject();
    push(t, { [`${BOT_PASSWORD}.txt`]: 'of the project\n' }, PROJECT);
    push(t, { [`${BOT_PASSWORD}.txt`]: 'of main\n' }, 'main');
    await withChore(t);
    const [{ description }] = await choresOf(t);
    assert.ok(description.includes('- `***.txt`\n- `link.txt`\n'), description);
  });

  test('while the last pull request is open: it is a draft until the Chore is Done', async () => {
    const t = await withChore(inReview());
    assert.deepEqual([pullRequests(t)[0].draft, recordOf(t).phase, t.columnNow('init')], [true, 'building', 'In Progress']);
    assert.match(movesOf(t), /is not finished: .*\[KAN-4: Bring main into the project\]/);
  });

  test('main moves on, temper starts again, or is on a new computer: no second Chore', async () => {
    const t = await withChore(openedPullRequest());
    conflictWithMain(t, 'the shortest link\n');
    await polls(t, 2);
    restart(t);
    await polls(t, 2);
    await goToNewComputer(t);
    claimNothing(t);
    await polls(t, 2);
    assert.equal((await choresOf(t)).length, 1);
    assert.deepEqual([pullRequests(t).length, pullRequests(t)[0].draft], [1, true]);
  });

  test('main moves on, and one list lacks the Chore: no second one', async () => {
    const t = await withChore(finishedProject());
    conflictWithMain(t, 'the shortest link\n');
    await t.move('lastQa', 'Done');
    leaveOut(t, 'chore', 3);
    await poll(t);
    assert.equal((await choresOf(t)).length, 1);
  });

  test('one list lacks the last QA card: it still has its turn after the Chore', async () => {
    const t = await finishedProject();
    claimNothing(t);
    conflictWithMain(t);
    leaveOut(t, 'lastQa');
    await poll(t);
    const [chore] = await choresOf(t);
    const qaCard = await t.card('lastQa');
    assert.deepEqual([chore.column, qaCard.column, qaCard.blockedBy.includes(chore.id)], ['Ready', 'Ready', true]);
  });

  for (const [how, instead] of [
    ['does nothing', async () => { throw new TypeError('ECONNREFUSED'); }],
    ['does it, and the answer is lost', async (...request) => {
      await globalThis.fetch(...request);
      throw new TypeError('socket hang up');
    }],
  ]) {
    test(`at each write Kaneo ${how}, and main moves on: one Chore`, async () => {
      const t = await finishedProject();
      claimNothing(t);
      atEachWrite(t, instead);
      let tries = 0;
      while (!(await choresOf(t)).some(({ column }) => column === 'Ready')) {
        tries += 1;
        assert.ok(tries < 20, 'it never ends');
        conflictWithMain(t, `link ${tries}\n`);
        await poll(t).catch(() => {});
        if (tries % 3 === 0) restart(t);
      }
      t.fetch = globalThis.fetch;
      await polls(t, 2);
      const [chore, ...others] = await choresOf(t);
      assert.deepEqual([others, chore.type, chore.parentId], [[], 'chore', t.tasks.init.id]);
      const qaCard = await t.card('lastQa');
      assert.deepEqual([qaCard.column, qaCard.blockedBy.includes(chore.id)], ['Ready', true]);
    });
  }
});

function mergeMainByHand(t) {
  const { seed } = t.repos['o/app'];
  git(['-C', seed, 'fetch', '-q', 'origin']);
  git(['-C', seed, 'checkout', '-q', '--detach', `origin/${PROJECT}`]);
  git([...ID, '-C', seed, 'merge', '-q', '-X', 'ours', '-m', 'merge main', 'origin/main']);
  git(['-C', seed, 'push', '-q', 'origin', `HEAD:refs/heads/${PROJECT}`]);
}

const writeAbove = (t) =>
  t.kan.board.rewriteDescription(t.tasks.chore, (text) => `Take care of the short link.\n\n${text}`);

describe('the user changes the Chore by hand', () => {
  test('writes above its text: no second one', async () => {
    const t = await withChore(finishedProject());
    await writeAbove(t);
    await polls(t, 2);
    assert.equal((await choresOf(t)).length, 1);
  });

  test('takes it out of the project: it stays out, and at the end the user is asked', async () => {
    const t = await withChore(finishedProject());
    takeOutOfProject(t, 'chore');
    await polls(t, 2);
    assert.deepEqual([(await choresOf(t)).map(({ parentId }) => parentId), t.needsYou('init')], [[null], []]);
    await t.move('lastQa', 'Done');
    await polls(t, 2);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init').length, (await choresOf(t)).length], ['Blocked', 1, 1]);
    const [asked] = t.needsYou('init');
    assert.match(asked, OUT_OF_PROJECT);
    assert.match(asked, /1\. Put that card back under this one, or merge main into `project\/KAN-1-ship-it` and push it\n/);
  });

  test('moves it to another project: it stays there, there is no second one, and at the end the user is asked', async () => {
    const t = await withChore(finishedProject());
    const other = moveToOtherProject(t, 'chore');
    await t.move('lastQa', 'Done');
    await polls(t, 3);
    assert.deepEqual((await choresOf(t)).map(({ parentId }) => parentId), [other]);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init').length, pullRequests(t)], ['Blocked', 1, []]);
    assert.match(t.needsYou('init')[0], OUT_OF_PROJECT);
  });

  test('moves it to another project, and main conflicts again once the last pull request is ready: the user is asked', async () => {
    const t = await withChore(finishedProject());
    moveToOtherProject(t, 'chore');
    mergeMainByHand(t);
    await t.move('lastQa', 'Done');
    await poll(t);
    setPullRequest(t, 1, { checks: ['pass'] });
    await polls(t, 2);
    assert.deepEqual([pullRequests(t)[0].draft, t.columnNow('init'), t.needsYou('init')], [false, 'In Review', []]);
    conflictWithMain(t, 'no link\n');
    await polls(t, 3);
    assert.deepEqual([(await choresOf(t)).length, t.columnNow('init'), t.needsYou('init').length], [1, 'Blocked', 1]);
    assert.match(t.needsYou('init')[0], OUT_OF_PROJECT);
  });

  test('to Backlog: it stays there, and there is no second one', async () => {
    const t = await withChore(finishedProject());
    await t.move('chore', 'Backlog');
    await polls(t, 3);
    assert.deepEqual([(await choresOf(t)).length, t.columnNow('chore')], [1, 'Backlog']);
  });

  test('to Done: no second one, and at the end the user is asked', async () => {
    const t = await withChore(finishedProject());
    await t.move('chore', 'Done');
    await polls(t, 2);
    assert.deepEqual([(await choresOf(t)).length, t.needsYou('init')], [1, []]);
    await t.move('lastQa', 'Done');
    await polls(t, 2);
    assert.deepEqual([(await choresOf(t)).length, t.columnNow('init'), t.needsYou('init').length], [1, 'Blocked', 1]);
    const [asked] = t.needsYou('init');
    assert.match(asked, /\[KAN-4: Bring main into the project\]\(\S+\) is Done, but main still does not go into this project:\n```text\nlink\.txt\n/);
    assert.match(asked, /1\. Merge main into `project\/KAN-1-ship-it`, and push it\n/);
  });
});

const FILE_IN_CONFLICT = 'link.txt';
const DESIGN_OF_CHORE = [
  writeFile(`.scratch/${SLUG}/design.md`, `## Files\n\n- ${FILE_IN_CONFLICT} — change — says what both say\n- ${CODE} — new — reads it`),
  commit(`.scratch/${SLUG}/design.md`), report(FOLLOWS_PROJECT),
];
const PLAN_OF_CHORE = [
  writeFile(`.scratch/${SLUG}/plan.md`, `### Task 1: Bring the words together
- Model: Sonnet — an ordinary change
- Files: ${FILE_IN_CONFLICT}, ${CODE}
- Tests: none
- Proof: none
- Criteria: C1, C2`),
  commit(`.scratch/${SLUG}/plan.md`), report(),
];
const BRINGS_BACK = [
  bash(GATE), writeFile(FILE_IN_CONFLICT, BOTH.trim()), writeFile(CODE, 'export const link = 1;'), bash(GATE),
  commit(FILE_IN_CONFLICT, CODE),
  report(1, ['- node --test test/export-csv.test.ts — 3 pass', `- ${GATE} — it runs`]),
];
const TEAM_OF_CHORE = teamScript('KAN-4', {
  work: {
    'architect card': session(...DESIGN_OF_CHORE),
    'tech-lead card': session(...PLAN_OF_CHORE),
    'engineer 1': session(...BRINGS_BACK),
  },
});

describe('the team settles the conflict', () => {
  test('from a merge that keeps the words of the project, and a new computer merges it with a merge commit', async () => {
    const t = await withChore(finishedProject({ gates: GATE, script: TEAM_OF_CHORE }));
    const [ofMain, ofProject] = [tipOf(t, 'main'), tipOf(t)];
    claimAgain(t);
    await pollUntil(t, () => pullRequests(t)[0]?.draft === false, 'the Chore to be built');
    const first = inRemote(t, 'rev-list', '--reverse', '--first-parent', `${PROJECT}..${BRANCH}`).split('\n')[0];
    assert.equal(inRemote(t, 'log', '-1', '--format=%P', first), `${ofProject} ${ofMain}`);
    assert.equal(inRemote(t, 'log', '-1', '--format=%B', first), [
      'chore(KAN-4): merge main', '', `Kept as on ${PROJECT}, where main conflicts:`, '- link.txt', '', 'Temper-Card: KAN-4',
    ].join('\n'));
    assert.equal(fileOn(t, first, FILE_IN_CONFLICT), 'a link');
    await goToNewComputer(t);
    claimNothing(t);
    setPullRequest(t, 1, { checks: ['pass'] });
    await pollUntil(t, () => t.columnNow('chore') === 'Done', 'the Chore to be merged');
    assert.equal(pullRequests(t)[0].how, 'merge');
    assert.deepEqual([hasAllOfMain(t), fileOn(t, PROJECT, FILE_IN_CONFLICT)], [true, BOTH.trim()]);
    assert.deepEqual([t.needsYou('chore'), t.needsYou('init')], [[], []]);
  });

  test('a secret in the name of a file is not in the message of that merge', async () => {
    const t = await finishedProject({ script: { '*': [HANG] } });
    push(t, { [`${BOT_PASSWORD}.txt`]: 'of the project\n' }, PROJECT);
    push(t, { [`${BOT_PASSWORD}.txt`]: 'of main\n' }, 'main');
    await withChore(t);
    claimAgain(t);
    await pollUntil(t, () => rolesThatRan(t).length === 1, 'the Architect to start');
    const message = git(['-C', t.clone(), 'log', '-1', '--format=%B', BRANCH]);
    assert.match(message, /where main conflicts:\n- \*\*\*\.txt\n- link\.txt\n/);
  });

  test('its first role starts from main and the project together, also when the user wrote above its text', async () => {
    const t = await withChore(finishedProject({ script: { '*': [HANG] } }));
    await writeAbove(t);
    claimAgain(t);
    await pollUntil(t, () => rolesThatRan(t).length === 1, 'the Architect to start');
    assert.deepEqual(sessionTickets(t), ['KAN-4']);
    git(['-C', t.clone(), 'merge-base', '--is-ancestor', tipOf(t, 'main'), BRANCH]);
  });
});

// As the team leaves it: a merge of main that has the words of both.
async function leaveMerged(t, files = {}) {
  git(['-C', t.clone(), 'fetch', '-q', t.repos['o/app'].remote, '+refs/heads/*:refs/remotes/origin/*']);
  await leaveToLanding(t, 'chore', BRANCH, { [FILE_IN_CONFLICT]: BOTH, ...files }, { from: PROJECT, merge: 'main' });
  await poll(t);
}

for (const [where, goThere] of [['here', () => {}], ['after a restart', restart]]) {
  test(`its pull request is merged with a merge commit, so main is in and does not conflict again: ${where}`, async () => {
    const t = await withChore(finishedProject());
    await leaveMerged(t);
    await goThere(t);
    claimNothing(t);
    setPullRequest(t, 1, { checks: ['pass'] });
    await pollUntil(t, () => t.columnNow('chore') === 'Done', 'the Chore to be merged');
    await polls(t, 2);
    assert.deepEqual([pullRequests(t)[0].how, hasAllOfMain(t), parentsOf(t).length], ['merge', true, 2]);
    assert.deepEqual([(await choresOf(t)).length, t.needsYou('chore'), t.needsYou('init')], [1, [], []]);
  });
}

test('the user merges main while the Chore is only half made: it is let go, and the project goes on', async () => {
  const t = await finishedProject();
  claimNothing(t);
  conflictWithMain(t);
  // Kaneo fails at the last step, the move of the Chore to Ready.
  t.fetch = async (url, init) => {
    const chore = fake.state.tasks.find(({ title }) => title.startsWith('Bring main'));
    if (init?.method === 'PUT' && String(url).endsWith(`/task/status/${chore?.id}`)) throw new TypeError('ECONNREFUSED');
    return globalThis.fetch(url, init);
  };
  await poll(t).catch(() => {});
  assert.deepEqual((await choresOf(t)).map(({ column }) => column), ['Backlog']);
  t.fetch = globalThis.fetch;
  mergeMainByHand(t);
  await poll(t);
  assert.deepEqual((await choresOf(t)).map(({ column }) => column), ['Done']);
  await t.move('lastQa', 'Done');
  await polls(t, 2);
  assert.deepEqual([pullRequests(t).length, t.needsYou('init')], [1, []]);
});

test('a second conflict later makes a second Chore', async () => {
  const t = await withChore(finishedProject());
  await leaveMerged(t);
  setPullRequest(t, 1, { checks: ['pass'] });
  await poll(t);
  assert.deepEqual([t.columnNow('chore'), hasAllOfMain(t)], ['Done', true]);
  conflictWithMain(t, 'no link\n');
  await t.move('lastQa', 'Done');
  await poll(t);
  assert.deepEqual((await choresOf(t)).map(({ column }) => column), ['Done', 'Ready']);
});

test("main's own change in .scratch/ is not undone by the last pull request", async () => {
  const NOTES = '.scratch/notes.md';
  const t = await finishedProject({ files: { [NOTES]: 'old\n' } });
  push(t, { [NOTES]: 'new\n' }, 'main');
  await withChore(t);
  // As landing leaves it, which puts the folder back as the project has it.
  await leaveMerged(t, { [NOTES]: 'old\n' });
  setPullRequest(t, 1, { checks: ['pass'] });
  await poll(t);
  assert.deepEqual([t.columnNow('chore'), fileOn(t, PROJECT, NOTES)], ['Done', 'old']);
  await t.move('lastQa', 'Done');
  await poll(t);
  assert.deepEqual([pullRequests(t).length, fileOn(t, PROJECT, NOTES)], [2, 'new']);
});

describe("main's own change of what Claude Code loads", () => {
  const SETTINGS = '.claude/settings.json';
  const chore = async (files) => {
    const t = await finishedProject();
    push(t, { [SETTINGS]: '{}\n' }, 'main');
    await withChore(t);
    await leaveMerged(t, files);
    setPullRequest(t, 1, { checks: ['pass'] });
    await poll(t);
    return t;
  };

  test('comes in with the Chore, and temper merges it', async () => {
    const t = await chore();
    assert.deepEqual([t.columnNow('chore'), fileOn(t, PROJECT, SETTINGS)], ['Done', '{}']);
  });

  test("the Chore's own change of it is left to the user, who is told to keep the merge commit", async () => {
    const t = await chore({ [SETTINGS]: '{"a":1}\n' });
    assert.equal(t.columnNow('chore'), 'In Review');
    const why = `it changes ${SETTINGS}, which Claude Code loads and runs. Use "Create a merge commit" there, not a squash`;
    assert.ok(movesOf(t, 'chore').includes(why), movesOf(t, 'chore'));
  });
});
