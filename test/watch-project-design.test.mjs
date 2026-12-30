import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { HostError } from '../lib/githost/host-error.ts';
import { readStopSteps } from '../lib/watch/stop-steps.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { bash, commit, FOLLOWS_PROJECT, GATE, HANG, report, writeFile } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { choiceText } from './helpers/needs-you-choices.mjs';
import { goToNewComputer } from './helpers/new-computer.mjs';
import { kill, pullRequests, rolesThatRan, stopWatchers, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { BOT_PASSWORD, fake, git, lastQaCard, MIN, sessionTickets, setup, story, uploadedText } from './helpers/watch-setup.mjs';

const PROJECT = 'project/KAN-1-ship-it';
const RUN = 'run/KAN-1-ship-it';
const DESIGN = '.scratch/kan-1-ship-it/design.md';
const designText = (secret) =>
  `# People\n\nPeople are kept in one file, not with ${secret}.\n\n## Files\n\n- src/people.js — new — keeps the people`;
const INITIATIVE = {
  key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it',
  description: 'greet remembers people.\n\n## Design\n\nPeople are kept in one file.\n',
};
const PROJECT_CARDS = [
  INITIATIVE, { key: 'epic', type: 'epic', parent: 'init' }, story({ parent: 'epic' }), lastQaCard(['epic'], { tests: ['s'] }),
];
const DESIGNS = session(writeFile(DESIGN, designText(BOT_PASSWORD)), commit(DESIGN), report());
const ASKS = session(asksUser('architect', 'One file, or a database?'));
const OURS = { tries: 150 };
const LATER = choiceText('B', 'Leave it for later', ['Move this card to Backlog'],
  'temper does nothing with this card until you move it to Ready.');
const GOES_ON = choiceText('A (recommended)', 'Go on with the card', ['Move the card to Ready'], 'temper goes on where it stopped.');

afterEach(stopWatchers);

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, OURS);
const restart = (t) => { t.opts = { ...t.opts }; };
const setClock = (t, ms) => writeFileSync(t.clockFile, String(ms));

const remoteOf = (t) => t.repos['o/app'].remote;
const inRemote = (t, ...args) => git(['--git-dir', remoteOf(t), ...args]);
const branchesOnGithub = (t) => inRemote(t, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').split('\n');
const designOnGithub = (t) => {
  try {
    return inRemote(t, 'show', `${PROJECT}:${DESIGN}`);
  } catch {
    return null;
  }
};
const commitsOfProject = (t) => inRemote(t, 'log', '--format=%s', `main..${PROJECT}`).split('\n').filter(Boolean);
const runBranches = (t) => git(['-C', t.clone(), 'branch', '--list', 'run/*']);
const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', 'kan-1-ship-it');
const isDesigned = (t) => t.labelsNow('init').includes('designed');
const ticketStarted = (t) => sessionTickets(t).includes('KAN-3');
const isAsked = (t, times = 1) => t.columnNow('init') === 'Blocked' && t.needsYou('init').length === times;

function push(t, files, to, from = 'main') {
  const { seed } = t.repos['o/app'];
  git(['-C', seed, 'fetch', '-q', 'origin']);
  git(['-C', seed, 'checkout', '-q', '--detach', `origin/${from}`]);
  if (Object.keys(files).length > 0) commitFiles(seed, files);
  git(['-C', seed, 'push', '-q', 'origin', `HEAD:refs/heads/${to}`]);
}

// `architect`: what the project's Architect does, one list for each start. The ticket's Architect starts and stays at work.
// A test can put its own `t.fetch` between the watcher and Kaneo.
async function projectOf({ architect = [DESIGNS], cards = PROJECT_CARDS, ...options } = {}) {
  const t = await setup({
    cards, gates: GATE, script: { 'KAN-1 architect card': architect, 'KAN-3 architect card': [HANG] }, ...options,
  });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  return t;
}
const removeLastQa = (t) =>
  fake.state.tasks.splice(fake.state.tasks.findIndex(({ id }) => id === t.tasks.lastQa.id), 1);
const withoutCard = (key) => PROJECT_CARDS.filter((card) => card.key !== key);

async function designed(options) {
  const t = await projectOf(options);
  await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
  return t;
}
async function asked(options) {
  const t = await projectOf({ architect: [ASKS, DESIGNS], ...options });
  await pollUntil(t, () => isAsked(t), "the Architect's question");
  return t;
}
const isLabelRequest = (init) => init?.method === 'POST' && String(init.body).includes('designed');

const refusingTheLabel = (status) => (url, init) =>
  isLabelRequest(init) ? Promise.resolve(Response.json({ message: `it is ${status}` }, { status })) : globalThis.fetch(url, init);

// The design is pushed, and Kaneo gives no answer about the label, until temper is killed.
async function killedBeforeTheLabel() {
  const t = await projectOf();
  t.fetch = (url, init) => {
    if (isLabelRequest(init)) throw new TypeError('ECONNREFUSED');
    return globalThis.fetch(url, init);
  };
  await waitFor(async () => {
    try {
      await poll(t);
    } catch {
      return designOnGithub(t) !== null;
    }
    return false;
  }, 'the design to be pushed', OURS);
  await kill(t);
  t.fetch = globalThis.fetch;
  assert.deepEqual([isDesigned(t), t.columnNow('init')], [false, 'In Progress']);
  return t;
}

describe('an Initiative is designed before its first ticket', { concurrency: 1 }, () => {
  test('one Architect works on it, and then the team on the ticket, though the project branch is there already', async () => {
    const t = await projectOf();
    push(t, {}, PROJECT);
    await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
    assert.deepEqual(sessionTickets(t), ['KAN-1', 'KAN-3']);
    assert.deepEqual(rolesThatRan(t), ['architect card', 'architect card']);
    assert.deepEqual([t.needsYou('init'), t.columnNow('init'), isDesigned(t)], [[], 'In Progress', true]);
    assert.doesNotMatch(t.comments('init').join('\n'), /Claimed: the team is building it/);
  });

  test('the project branch gets the design alone, without secrets, and the card has it too', async () => {
    const t = await designed({ files: { '.scratch/old/notes.md': 'of main\n' } });
    const listed = inRemote(t, 'ls-tree', '-r', '--name-only', PROJECT, '.scratch/').split('\n');
    assert.deepEqual(listed, [DESIGN, '.scratch/old/notes.md']);
    assert.equal(designOnGithub(t), designText('***'));
    assert.equal(inRemote(t, 'diff', '--name-only', 'main', PROJECT), DESIGN);
    assert.equal(inRemote(t, 'log', '-1', '--format=%s|%(trailers:key=Temper-Card,valueonly,separator=)', PROJECT),
      'chore(KAN-1): design the project|KAN-1');
    const [upload] = fake.state.uploads.filter(({ filename }) => filename === 'project-design.md');
    assert.equal(uploadedText(upload).trim(), designText('***'));
    assert.match(t.comment('init', 'REPORTS'), /\[project-design\.md\]\(/);
  });

  test("a ticket's own design is not attached as the project's", async () => {
    const ownDesign = '.scratch/kan-3-export-csv/design.md';
    const t = await designed({ script: {
      'KAN-1 architect card': [DESIGNS],
      'KAN-3 architect card': [session(writeFile(ownDesign, designText('x')), commit(ownDesign), report(FOLLOWS_PROJECT))],
      'KAN-3 tech-lead card': [HANG],
    } });
    await pollUntil(t, () => sessionTickets(t).length === 3, 'the Tech lead of the ticket to start');
    assert.equal(fake.state.uploads.filter(({ filename }) => filename === 'project-design.md').length, 1);
  });

  test('the run leaves nothing behind, and nothing of it was ever on GitHub', async () => {
    const t = await designed();
    assert.deepEqual([branchesOnGithub(t), pullRequests(t)], [['main', PROJECT], []]);
    assert.deepEqual([runBranches(t), existsSync(worktreeOf(t))], ['', false]);
    assert.equal(t.assignee('init'), 'u_owner');
  });

  test('the card says where the design is and what comes next', async () => {
    const t = await designed();
    const status = t.comment('init', 'STATUS');
    assert.ok(status.includes(`the project is designed: \`${DESIGN}\` on \`${PROJECT}\`, and attached to this card`), status);
    assert.match(status, /\*\*Next:\*\* temper builds the project's tickets/);
    assert.match(t.comment('init', 'PROGRESS'), /builds it as the design of a project[^]*now: temper, between two steps/);
  });

  test('without criteria, and in a repo without a QA file', async () => {
    const t = await projectOf();
    const { seed } = t.repos['o/app'];
    rmSync(join(seed, '.claude/skills/qa/SKILL.md'));
    git(['-C', seed, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qam', 'no QA file']);
    git(['-C', seed, 'push', '-q', 'origin', 'HEAD:main']);
    await pollUntil(t, () => isDesigned(t), 'the design');
    assert.deepEqual(t.needsYou('init'), []);
  });

  test("a branch of somebody's own with the Initiative's number changes nothing", async () => {
    const t = await asked();
    push(t, { 'mine.txt': 'mine\n' }, 'feat/KAN-1-try-out');
    git(['-C', t.clone(), 'branch', 'fix/KAN-1-only-here']);
    restart(t);
    await t.say('init', 'Answer: one file');
    await pollUntil(t, () => isDesigned(t), 'the design');
    assert.equal(t.needsYou('init').length, 1);
    assert.ok(branchesOnGithub(t).includes('feat/KAN-1-try-out'));
    assert.equal(git(['-C', t.clone(), 'branch', '--list', 'fix/*']).trim(), 'fix/KAN-1-only-here');
  });

  test('the Architect is told to keep to the approved design and to run the gates', async () => {
    const t = await projectOf({ architect: [[HANG]] });
    await pollUntil(t, () => sessionTickets(t).length === 1, 'the Architect to start');
    const [prompt] = t.prompts();
    assert.match(prompt, /When the card has a `## Design` section, the user has approved it/);
    assert.ok(prompt.includes(`run these gates: \`${GATE}\``), prompt);
  });

  test('with the label set by hand no Architect works on it', async () => {
    const cards = PROJECT_CARDS.map((card) => (card.key === 'init' ? { ...card, labels: ['designed'] } : card));
    const t = await designed({ cards });
    assert.deepEqual(sessionTickets(t), ['KAN-3']);
    assert.equal(designOnGithub(t), null);
    assert.doesNotMatch(t.prompts()[0], /project's design|project-design/);
  });
});

describe('temper ends in the middle of it', { concurrency: 1 }, () => {
  test('after the push and before the label: the label comes, and nothing runs again', async () => {
    const t = await killedBeforeTheLabel();
    await pollUntil(t, () => isDesigned(t), 'the label');
    assert.equal(t.columnNow('s'), 'In Progress', 'the ticket starts in the same poll');
    await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
    assert.deepEqual([sessionTickets(t), t.needsYou('init')], [['KAN-1', 'KAN-3'], []]);
    assert.deepEqual([commitsOfProject(t).length, runBranches(t), existsSync(worktreeOf(t))], [1, '', false]);
    assert.match(t.comment('init', 'STATUS'), /the project is designed/);
    assert.equal(t.assignee('init'), 'u_owner');
  });

  test('and Kaneo fails on the label then: it is tried again, and the card is not Blocked', async () => {
    const t = await killedBeforeTheLabel();
    let refusals = 0;
    t.fetch = (url, init) => {
      if (!isLabelRequest(init) || refusals === 2) return globalThis.fetch(url, init);
      refusals += 1;
      return Response.json({ message: 'it is 500' }, { status: 500 });
    };
    await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
    assert.deepEqual([refusals, sessionTickets(t), t.needsYou('init')], [2, ['KAN-1', 'KAN-3'], []]);
  });

  test('while the Architect works: the card says so, and Ready brings it on', async () => {
    const t = await projectOf({ architect: [[HANG], DESIGNS] });
    await pollUntil(t, () => sessionTickets(t).length === 1, 'the Architect to start');
    await kill(t);
    await pollUntil(t, () => isAsked(t), 'NEEDS YOU');
    const [needsYou] = t.needsYou('init');
    assert.match(needsYou, /\*\*What happened:\*\* temper stopped while the Architect was at work\./);
    assert.ok(needsYou.includes(`What temper could save of it is on the branch ${RUN}.`), needsYou);
    assert.ok(needsYou.endsWith([GOES_ON, LATER].join('\n\n')), needsYou);
    assert.equal(ticketStarted(t), false);
    await t.move('init', 'Ready');
    await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
    assert.deepEqual([sessionTickets(t), t.needsYou('init').length], [['KAN-1', 'KAN-1', 'KAN-3'], 1]);
  });

  const HALF = [writeFile(DESIGN, 'half'), bash('touch ../design-is-begun'), HANG];
  for (const [what, architect] of [['', [HALF]], [', also of a run that went on with an answer', [ASKS, HALF]]]) {
    test(`temper stop says that the work is saved on this machine, and nothing of GitHub${what}`, async () => {
      const t = await projectOf({ architect });
      const watcher = watch(t);
      if (architect.length > 1) {
        await waitFor(() => isAsked(t), "the Architect's question");
        await t.say('init', 'Answer: one file');
      }
      await waitFor(() => existsSync(join(worktreeOf(t), '..', 'design-is-begun')), 'the work of the Architect');
      await watcher.stop();
      const steps = readStopSteps(t.home).filter(({ kind }) => kind === 'step').map(({ text }) => text);
      assert.ok(steps.includes('Saving its unfinished work... saved on this machine.'), steps.join('\n'));
      assert.doesNotMatch(steps.join('\n'), /GitHub/);
      assert.deepEqual(branchesOnGithub(t), ['main', PROJECT]);
    });
  }
});

describe("the Architect's question", { concurrency: 1 }, () => {
  for (const [what, inBetween] of [['', () => {}], [', also after a restart', restart]]) {
    test(`stands on the Initiative, no ticket starts, and the answer brings it on${what}`, async () => {
      const t = await asked();
      const [needsYou] = t.needsYou('init');
      assert.match(needsYou, /\*\*What happened:\*\* The Architect asks you:\n```text\nOne file, or a database\?/);
      assert.deepEqual(needsYou.match(/^\*\*[A-Z][^*]*: .*\*\*$/gm), [
        '**A (recommended): Answer**', '**B: Go on without an answer**', '**C: Leave it for later**']);
      await polls(t, 2);
      assert.deepEqual([sessionTickets(t), t.columnNow('s')], [['KAN-1'], 'Ready']);
      inBetween(t);
      await t.say('init', 'Answer: one file');
      await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
      assert.deepEqual([sessionTickets(t), t.needsYou('init').length], [['KAN-1', 'KAN-1', 'KAN-3'], 1]);
    });
  }

  test('on a new computer the run starts again', async () => {
    const t = await asked();
    await goToNewComputer(t);
    await t.say('init', 'Answer: one file');
    await pollUntil(t, () => isAsked(t, 2), 'the second NEEDS YOU');
    const needsYou = t.needsYou('init')[1];
    assert.match(needsYou, /temper no longer has its unfinished work on this card, which was only on the computer it ran on\. It starts again from the beginning, and reads your answers on this card\./);
    assert.ok(needsYou.endsWith(choiceText('A (recommended)', 'Build it with temper', ['Move the card to Ready'], 'temper starts on the card.')), needsYou);
    await t.move('init', 'Ready');
    await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
    assert.deepEqual([sessionTickets(t), t.needsYou('init').length], [['KAN-1', 'KAN-1', 'KAN-3'], 2]);
  });

  test('a run that cannot go on says nothing of commits that GitHub lacks', async () => {
    const t = await asked();
    git(['-C', worktreeOf(t), 'checkout', '-q', '-b', 'other']);
    await t.say('init', 'Answer: one file');
    await pollUntil(t, () => isAsked(t, 2), 'the second NEEDS YOU');
    assert.match(t.needsYou('init')[1], /temper could not go on with the card/);
    assert.doesNotMatch(t.needsYou('init')[1], /GitHub/);
  });

  test('a run whose branch cannot be proven starts again too', async () => {
    const t = await asked();
    git(['-C', worktreeOf(t), 'reset', '-q', '--hard', 'origin/main']);
    commitFiles(worktreeOf(t), { 'src/unknown.js': 'whose?\n' });
    restart(t);
    await t.say('init', 'Answer: one file');
    await pollUntil(t, () => isAsked(t, 2), 'the second NEEDS YOU');
    assert.match(t.needsYou('init')[1], /temper no longer has its unfinished work on this card/);
    await t.move('init', 'Ready');
    await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
    assert.deepEqual([sessionTickets(t), t.needsYou('init').length], [['KAN-1', 'KAN-1', 'KAN-3'], 2]);
  });
});

describe('the folder of a run that starts again', { concurrency: 1 }, () => {
  const readyAgain = async (t) => {
    restart(t);
    await t.say('init', 'Answer: one file');
    await pollUntil(t, () => isAsked(t, 2), 'the second NEEDS YOU');
    await t.move('init', 'Ready');
  };

  function stopInRebase(folder, branch, backend) {
    commitFiles(folder, { 'both.txt': 'one\n' });
    git(['-C', folder, 'checkout', '-q', '--detach', 'HEAD~1']);
    commitFiles(folder, { 'both.txt': 'two\n' });
    const onto = git(['-C', folder, 'rev-parse', 'HEAD']).trim();
    git(['-C', folder, 'checkout', '-q', branch]);
    assert.throws(() => git(['-C', folder, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'rebase', backend, onto]));
    assert.equal(git(['-C', folder, 'branch', '--show-current']).trim(), '');
  }

  const staysWithItsFiles = async (t) => {
    writeFileSync(join(worktreeOf(t), 'mine.txt'), 'mine\n');
    await readyAgain(t);
    await pollUntil(t, () => ticketStarted(t) || isAsked(t, 3), 'the third NEEDS YOU');
    assert.equal(existsSync(join(worktreeOf(t), 'mine.txt')), true);
    assert.match(t.needsYou('init')[2], /kan-1-ship-it\W* is already there\. It may hold work, so leave it/);
  };

  test('is made anew when its worktree is on no branch', async () => {
    const t = await asked();
    git(['-C', worktreeOf(t), 'checkout', '-q', '--detach']);
    const others = [join(worktreeOf(t), '..', 'kan-9-other'), join(t.home, 'elsewhere', 'kan-1-ship-it')];
    for (const folder of others) git(['-C', t.clone(), 'worktree', 'add', '-q', '--detach', folder]);
    await readyAgain(t);
    await pollUntil(t, () => ticketStarted(t) || isAsked(t, 3), "the ticket's Architect to start");
    assert.deepEqual([sessionTickets(t), t.needsYou('init').length], [['KAN-1', 'KAN-1', 'KAN-3'], 2]);
    assert.deepEqual(others.map((folder) => existsSync(folder)), [true, true]);
  });

  test('is left alone when it is on another branch', async () => {
    const t = await asked();
    git(['-C', worktreeOf(t), 'checkout', '-q', '-b', 'feat/KAN-1-ship-it']);
    await staysWithItsFiles(t);
    assert.equal(git(['-C', worktreeOf(t), 'branch', '--show-current']).trim(), 'feat/KAN-1-ship-it');
  });

  for (const backend of ['--merge', '--apply']) {
    test(`is left alone in the middle of a rebase of another branch, ${backend}`, async () => {
      const t = await asked();
      git(['-C', worktreeOf(t), 'checkout', '-q', '-b', 'feat/KAN-1-ship-it']);
      stopInRebase(worktreeOf(t), 'feat/KAN-1-ship-it', backend);
      await staysWithItsFiles(t);
    });
  }

  test('is left alone when somebody locked it', async () => {
    const t = await asked();
    git(['-C', worktreeOf(t), 'checkout', '-q', '--detach']);
    git(['-C', t.clone(), 'worktree', 'lock', '--reason', 'mine', worktreeOf(t)]);
    await staysWithItsFiles(t);
  });

  test("is made anew in the middle of a rebase of the run's own branch", async () => {
    const t = await asked();
    stopInRebase(worktreeOf(t), RUN, '--merge');
    await readyAgain(t);
    await pollUntil(t, () => ticketStarted(t) || isAsked(t, 3), "the ticket's Architect to start");
    assert.deepEqual([sessionTickets(t), t.needsYou('init').length], [['KAN-1', 'KAN-1', 'KAN-3'], 2]);
  });
});

describe('Kaneo refuses the label for good', { concurrency: 1 }, () => {
  for (const [what, begin] of [['', projectOf], [', after a restart', killedBeforeTheLabel]]) {
    test(`the card is Blocked once, and goes on with no second Architect${what}`, async () => {
      const t = await begin();
      t.fetch = refusingTheLabel(400);
      await pollUntil(t, () => isAsked(t), 'NEEDS YOU');
      await polls(t, 4);
      const [needsYou, ...others] = t.needsYou('init');
      assert.deepEqual([others, t.columnNow('init'), ticketStarted(t)], [[], 'Blocked', false]);
      assert.match(needsYou, /\*\*What happened:\*\* temper could not go on with the card:\n```text\nit is 400\n```\n\*\*Built so far:\*\* the design\./);
      assert.ok(needsYou.endsWith([
        choiceText('A (recommended)', 'Go on with the card',
          ['Put the cause right, if there is something to put right', 'Move the card to Ready'], 'temper goes on where it stopped.'),
        LATER,
      ].join('\n\n')), needsYou);
      assert.match(t.comment('init', 'STATUS'), /temper has stopped, and the card waits for you/);
      t.fetch = globalThis.fetch;
      await t.move('init', 'Ready');
      await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
      assert.deepEqual([sessionTickets(t), t.needsYou('init').length], [['KAN-1', 'KAN-3'], 1]);
      assert.match(t.comment('init', 'STATUS'), /the project is designed/);
    });
  }

  test('and the user moves the card to Backlog at the same moment: it stays there', async () => {
    const t = await killedBeforeTheLabel();
    t.fetch = async (url, init) => {
      if (isLabelRequest(init)) await t.move('init', 'Backlog');
      return refusingTheLabel(400)(url, init);
    };
    await pollUntil(t, () => t.columnNow('init') !== 'In Progress', 'the move');
    await polls(t, 2);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init')], ['Backlog', []]);
  });
});

describe('the push of the design', { concurrency: 1 }, () => {
  test('somebody pushes to the project branch at the same moment: both commits are there', async () => {
    const t = await projectOf();
    const host = t.hosts['o/app'];
    const pushToGithub = host.push;
    let isFirst = true;
    host.push = (...args) => {
      if (isFirst) push(t, { 'theirs.txt': 'theirs\n' }, PROJECT, PROJECT);
      isFirst = false;
      return pushToGithub(...args);
    };
    await pollUntil(t, () => isDesigned(t), 'the design');
    assert.deepEqual(commitsOfProject(t), ['chore(KAN-1): design the project', 'work']);
    assert.deepEqual([designOnGithub(t), t.needsYou('init')], [designText('***'), []]);
  });

  test('GitHub took it and its answer was lost: one commit', async () => {
    const t = await projectOf();
    const host = t.hosts['o/app'];
    const pushToGithub = host.push;
    host.push = (...args) => {
      host.push = pushToGithub;
      pushToGithub(...args);
      throw new HostError(new Error('connection reset'));
    };
    await waitFor(async () => {
      await poll(t).catch((err) => assert.ok(err instanceof HostError, err));
      return isDesigned(t);
    }, 'the design', OURS);
    assert.deepEqual([commitsOfProject(t), t.needsYou('init')], [['chore(KAN-1): design the project'], []]);
  });

  test('GitHub declines it: the user allows it, also after a restart, and no second Architect works', async () => {
    const t = await projectOf();
    push(t, {}, PROJECT);
    const hook = join(remoteOf(t), 'hooks', 'pre-receive');
    fakeBin(join(remoteOf(t), 'hooks'), 'pre-receive', '#!/bin/sh\necho "error: GH013: a rule" >&2\nexit 1\n');
    await pollUntil(t, () => isAsked(t), 'NEEDS YOU');
    const [needsYou] = t.needsYou('init');
    assert.ok(needsYou.includes(`GitHub refused to take the project's design on ${PROJECT}:`), needsYou);
    assert.match(needsYou, /GH013: a rule/);
    const allow = `Allow temper's token to push to ${PROJECT} on GitHub`;
    assert.ok(needsYou.endsWith([
      choiceText('A (recommended)', 'Go on with the card', [allow, 'Move the card to Ready'], 'temper goes on where it stopped.'),
      LATER,
    ].join('\n\n')), needsYou);
    rmSync(hook);
    restart(t);
    await t.move('init', 'Ready');
    await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
    assert.deepEqual([sessionTickets(t), designOnGithub(t)], [['KAN-1', 'KAN-3'], designText('***')]);
  });
});

describe('a mistake in the tree', { concurrency: 1 }, () => {
  test('holds the design too, until it is put right', async () => {
    const t = await projectOf({ cards: withoutCard('lastQa') });
    await polls(t, 3);
    assert.deepEqual([sessionTickets(t), t.columnNow('init')], [[], 'In Progress']);
    setClock(t, MIN);
    await pollUntil(t, () => isAsked(t), 'the question about the tree');
    const { id: projectId } = t.kan.project;
    const description = lastQaCard(['epic']).description ?? '';
    const qa = fake.state.addTask({ projectId, title: 'Test it', column: 'Ready', labels: ['type:qa'], description });
    fake.state.addRelation(t.tasks.init.id, qa.id, 'subtask');
    fake.state.addRelation(t.tasks.epic.id, qa.id, 'blocks');
    await pollUntil(t, () => sessionTickets(t).length === 1, 'the Architect to start');
    assert.deepEqual(sessionTickets(t), ['KAN-1']);
  });

  test('that comes while the Architect works does not stop it', async () => {
    const t = await projectOf({ architect: [[HANG]] });
    await pollUntil(t, () => sessionTickets(t).length === 1, 'the Architect to start');
    removeLastQa(t);
    await poll(t);
    setClock(t, MIN);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init')], ['In Progress', []]);
  });

  test('that comes while the question waits does not stop the run once the user brings it on', async () => {
    const t = await asked();
    removeLastQa(t);
    restart(t);
    writePause(t.home, 'update');
    await t.move('init', 'Ready');
    await polls(t, 3);
    setClock(t, MIN);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init').length], ['In Progress', 1]);
    clearPause(t.home);
    await pollUntil(t, () => isDesigned(t), 'the design');
    assert.deepEqual([sessionTickets(t), t.needsYou('init').length], [['KAN-1', 'KAN-1'], 1]);
  });

  test('that comes while the question waits is asked about after the run', async () => {
    const t = await asked();
    removeLastQa(t);
    await polls(t, 2);
    setClock(t, MIN);
    await polls(t, 2);
    assert.equal(t.needsYou('init').length, 1);
    await t.say('init', 'Answer: one file');
    await pollUntil(t, () => isDesigned(t), 'the design');
    assert.deepEqual([sessionTickets(t), t.needsYou('init').length], [['KAN-1', 'KAN-1'], 1]);
    await polls(t, 1);
    setClock(t, 2 * MIN + 1);
    await pollUntil(t, () => isAsked(t, 2), 'the question about the tree');
    assert.match(t.needsYou('init')[1], /QA card/);
    assert.equal(ticketStarted(t), false);
  });
});

describe('what the user does with the Initiative', { concurrency: 1 }, () => {
  test('Backlog stops the Architect, and Ready brings it on', async () => {
    const t = await projectOf({ architect: [[HANG], DESIGNS] });
    await pollUntil(t, () => sessionTickets(t).length === 1, 'the Architect to start');
    await t.move('init', 'Backlog');
    await polls(t, 4);
    assert.deepEqual([t.columnNow('init'), sessionTickets(t), t.needsYou('init')], ['Backlog', ['KAN-1'], []]);
    await t.move('init', 'Ready');
    await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
    assert.deepEqual(sessionTickets(t), ['KAN-1', 'KAN-1', 'KAN-3']);
  });

  test('Done stops the Architect, and nothing is said of commits that GitHub lacks', async () => {
    const t = await projectOf({ architect: [[writeFile(DESIGN, 'half'), commit(DESIGN), HANG]] });
    await pollUntil(t, () => sessionTickets(t).length === 1, 'the Architect to start');
    await t.move('init', 'Done');
    await polls(t, 4);
    assert.deepEqual([t.columnNow('init'), t.needsYou('init')], ['Done', []]);
    assert.doesNotMatch(t.comments('init').join('\n'), /GitHub/);
  });

  test('Backlog and Ready while the label fails: the card still says that the project is designed', async () => {
    const t = await projectOf();
    t.fetch = refusingTheLabel(500);
    await waitFor(async () => {
      await poll(t).catch((err) => assert.equal(err.status, 500));
      return designOnGithub(t) !== null;
    }, 'the design to be pushed', OURS);
    await t.move('init', 'Backlog');
    await polls(t, 3);
    t.fetch = globalThis.fetch;
    await t.move('init', 'Ready');
    await pollUntil(t, () => ticketStarted(t), "the ticket's Architect to start");
    await t.move('init', 'Ready');
    await polls(t, 3);
    assert.deepEqual([sessionTickets(t), t.needsYou('init')], [['KAN-1', 'KAN-3'], []]);
    assert.match(t.comment('init', 'STATUS'), /the project is designed/);
  });

  test('Blocked by the user once it is designed, it gets no comment', async () => {
    const t = await projectOf({ architect: [DESIGNS] });
    await pollUntil(t, () => isDesigned(t), 'the design');
    await kill(t);
    await t.move('s', 'Backlog');
    await t.move('init', 'Blocked');
    const before = t.comments('init').length;
    await polls(t, 4);
    assert.deepEqual([t.comments('init').length, t.needsYou('init'), t.columnNow('init')], [before, [], 'Blocked']);
  });
});
