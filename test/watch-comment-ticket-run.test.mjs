import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { afterEach, describe, test } from 'node:test';
import { criteriaOf } from '../lib/team/core/criteria.ts';
import { commentTicketText } from '../lib/team/core/project/comment-ticket.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { DONE, HANG, report } from './helpers/build-rig.mjs';
import { atEachWrite } from './helpers/each-write.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { goToNewComputer } from './helpers/new-computer.mjs';
import { gate } from './helpers/role-rig.mjs';
import { kill, pullRequests, rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { BOT_PASSWORD, fake, git, lastQaCard, MIN, setup, story } from './helpers/watch-setup.mjs';

const TICKET = 'KAN-3';
const LEAD = 'tech-lead card';
const TITLE = 'Name the written file after an export';
const UNDERSTOOD = 'The message after an export must name the file that was written.';
const WANTS = 'Please tell me which file it wrote.';
const [CHANGE, NOTHING] = ROLE_SPECS['tech-lead'].examples.flatMap(({ facts }, at) => (facts.cardType === 'comment' ? [at] : []));
const CODE_IN_EXAMPLE = 'lib/export/csv.ts:31';
const IN_REPO = [CODE_IN_EXAMPLE, 'README.md:1'];
const understands = (...edits) => session(report(CHANGE, IN_REPO, IN_REPO, IN_REPO, ...edits));
const ofKind = (kind) => understands(['kind: improvement', `kind: ${kind}`]);
const quoting = (quote) => understands(['"tell me which file it wrote"', `"${quote}"`]);
const usageLimit = (resetsAt) => [
  { raw: JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt } }) },
  { apiError: 'rate_limit', resultEvent: { ...DONE.resultEvent, is_error: true, result: 'You have hit your limit' } },
];
const VAGUE = "This doesn't feel right.";
const ASKS = session(asksUser('tech-lead', 'What should be different?'));
const ANSWER = 'say which file it wrote, by its name';
const NOTHING_LEFT = { branches: '', onGithub: ['main', 'project/KAN-1-ship-it'], pullRequests: [] };
const withCriteria = (description) => `${description}\n\n## Acceptance criteria\n\n- [ ] C1: it is blue`;
const TRIES = { tries: 150, everyMs: 5 };

afterEach(stopWatchers);

const refused = () => Response.json({ message: 'it is 500' }, { status: 500 });
const answerLost = async (url, init) => {
  await globalThis.fetch(url, init);
  throw new TypeError('ECONNRESET');
};

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let n = 0; n < times; n += 1) await poll(t); };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, TRIES);
// Through the failures of Kaneo that the test makes.
const pollThrough = (t, isTrue, what) => waitFor(async () => (await poll(t).catch(() => {}), isTrue()), what, TRIES);
const restart = (t) => { t.opts = { ...t.opts }; };

const taskOf = (t) => fake.state.tasks.find(({ id }) => id === t.tasks.c.id);
const typesOf = (t) => t.labelsNow('c').filter((name) => name.startsWith('type:') || name === 'docs-only').sort();
const isBlocked = (t, times = 1) => t.columnNow('c') === 'Blocked' && t.needsYou('c').length === times && memoOf(t.opts).build === null;
const isStarted = (t, worker, times = 1) => rolesThatRan(t).filter((name) => name === worker).length === times;
const askedAgain = (t, times) => pollUntil(t, () => isBlocked(t, times), `question ${times}`);
const leftInClone = (t) => ({
  branches: git(['-C', t.clone(), 'branch', '--list', 'run/*']),
  onGithub: git(['--git-dir', t.repos['o/app'].remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/']).split('\n'),
  pullRequests: pullRequests(t),
});

// As temper makes it: under the Initiative of a project that is ready to merge, and not linked to the last QA card.
async function ticketFrom(text, { lead, next = {}, id = 'comment-1' }) {
  const comment = { id, author: 'ana', text, place: null };
  const made = commentTicketText({ number: 44, url: 'https://github.com/o/app/pull/44' }, [comment]);
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['designed'] },
      story({ parent: 'init', column: 'Done' }),
      { key: 'c', type: 'improvement', parent: 'init', ...made },
      lastQaCard(['s'], { column: 'Done' }),
    ],
    script: { [`${TICKET} ${LEAD}`]: lead, [`${TICKET} architect card`]: [HANG], ...next },
  });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  return t;
}

const untilTeamStarts = (t, worker = 'architect card') => pollUntil(t, () => isStarted(t, worker), `${worker} to start`);

describe('a clear comment', { concurrency: 1 }, () => {
  test('is understood by the Tech lead, and then the team builds the ticket', async () => {
    const t = await ticketFrom(WANTS, { lead: understands() });
    let seenBefore;
    await pollUntil(t, () => {
      if (typesOf(t).length > 0 && t.columnNow('c') === 'Ready' && taskOf(t).title === TITLE) seenBefore = leftInClone(t);
      return isStarted(t, 'architect card');
    }, 'the Architect to start');
    assert.deepEqual(seenBefore, NOTHING_LEFT);
    assert.deepEqual(rolesThatRan(t), [LEAD, 'architect card']);
    const { title, description } = taskOf(t);
    assert.deepEqual([title, typesOf(t), criteriaOf(description)], [TITLE, ['type:improvement'], ['C1']]);
    assert.ok(description.includes(`> ${WANTS}\n`), description);
    assert.ok(description.includes(`We understood: ${UNDERSTOOD}\n`), description);
    assert.deepEqual(t.needsYou('c'), []);
    assert.ok(t.comments('c').some((text) => text.includes('Claimed: the Tech lead reads the comment')));
  });

  for (const [kind, labels, first] of [
    ['bug', ['type:bug'], 'investigator card'],
    ['docs', ['docs-only', 'type:chore'], 'tech-writer card'],
  ]) {
    test(`that is about ${kind} becomes a card of that type, which starts with ${first}`, async () => {
      const t = await ticketFrom(WANTS, { lead: ofKind(kind), next: { [`${TICKET} ${first}`]: [HANG] } });
      await untilTeamStarts(t, first);
      assert.deepEqual([rolesThatRan(t), typesOf(t), t.needsYou('c')], [[LEAD, first], labels, []]);
    });
  }

  test('with a quote that nobody wrote is refused, and the Tech lead tries again', async () => {
    const t = await ticketFrom(WANTS, { lead: [quoting('make it blue'), understands()] });
    const why = 'after-from: "make it blue" is no quote of the user: give at least two whole words of theirs, word for word';
    await pollUntil(t, () => t.comment('c', 'NOTES').includes(why), 'the reason for the second try');
    await untilTeamStarts(t);
    assert.deepEqual(rolesThatRan(t), [LEAD, LEAD, 'architect card']);
  });

  test('that holds a secret, or a report that does, shows none of it on the card', async () => {
    const lead = understands([UNDERSTOOD, `It must name ${BOT_PASSWORD}.`]);
    const t = await ticketFrom(WANTS, { lead });
    await untilTeamStarts(t);
    assert.ok(taskOf(t).description.includes('We understood: It must name \\*\\*\\*.'), taskOf(t).description);
    assert.ok(!JSON.stringify([taskOf(t), t.comments('c')]).includes(BOT_PASSWORD));
  });

  test('keeps the title and the type that the user has given the ticket meanwhile', async () => {
    const t = await ticketFrom(WANTS, { lead: [ASKS, ofKind('docs')] });
    await askedAgain(t, 1);
    await t.kan.board.updateCard(t.tasks.c.id, { title: 'My title' });
    await t.kan.board.label(t.tasks.c.id, 'type:story');
    await t.kan.board.unlabel(t.tasks.c.id, 'type:improvement');
    await t.say('c', `Answer: ${WANTS}`);
    await untilTeamStarts(t);
    assert.deepEqual([taskOf(t).title, typesOf(t)], ['My title', ['type:story']]);
  });
});

describe('a comment that is not clear', { concurrency: 1 }, () => {
  test('Blocks the ticket with the question, nobody builds, and the answer brings the same ticket on', async () => {
    const t = await ticketFrom(VAGUE, { lead: [ASKS, quoting(ANSWER)] });
    await askedAgain(t, 1);
    const [needsYou] = t.needsYou('c');
    assert.match(needsYou, /temper can't tell yet what your comment asks for:\n```text\nWhat should be different\?\n```/);
    assert.match(needsYou, /\*\*A \(recommended\): Say what should change\*\*[^]*\*\*B: Change nothing\*\*/);
    await polls(t, 3);
    assert.deepEqual([rolesThatRan(t), pullRequests(t)], [[LEAD], []]);
    await t.say('c', `Answer: ${ANSWER}`);
    await untilTeamStarts(t);
    assert.deepEqual(rolesThatRan(t), [LEAD, LEAD, 'architect card']);
    assert.ok(taskOf(t).description.includes(`("${ANSWER}")`), taskOf(t).description);
    assert.equal(t.needsYou('c').length, 1);
  });

  test('two meanings are A and B, and the Tech lead is told the letter', async () => {
    const question = 'Which do you mean?\n- Meaning: the name of the file\n- Meaning: its whole path';
    const asks = session(report(0, [
      /(?<=\nsummary: .*\n)[^]*(?=\ndone\n$)/.exec(ROLE_SPECS['tech-lead'].examples[0].text)[0], `question:\n- ${question}`,
    ], ['to: watcher', 'to: user']));
    const t = await ticketFrom(WANTS, { lead: [asks, understands()] });
    await askedAgain(t, 1);
    assert.match(t.needsYou('c')[0],
      /\*\*A \(recommended\): the name of the file\*\*\n1\. Comment `Answer: A`[^]*\*\*B: its whole path\*\*\n1\. Comment `Answer: B`/);
    await t.say('c', 'Answer: B');
    await pollUntil(t, () => /its whole path[^]*B/.test(t.comment('c', 'NOTES')), 'the Tech lead to be told');
    await untilTeamStarts(t);
  });

  test('on a new computer the run starts again, and a quote from the older answer counts', async () => {
    const t = await ticketFrom(VAGUE, { lead: [ASKS, ASKS, quoting(ANSWER)] });
    await askedAgain(t, 1);
    await t.say('c', `Answer: ${ANSWER}`);
    await askedAgain(t, 2);
    await goToNewComputer(t);
    await t.move('c', 'Ready');
    await untilTeamStarts(t);
    assert.deepEqual(criteriaOf(taskOf(t).description), ['C1']);
  });

  test('the user writes the criteria and an answer while temper is away: the team builds it, and nothing more is asked', async () => {
    const t = await ticketFrom(VAGUE, { lead: ASKS });
    await askedAgain(t, 1);
    restart(t);
    const byUser = withCriteria(taskOf(t).description);
    await t.kan.board.updateCard(t.tasks.c.id, { description: byUser });
    await t.say('c', `Answer: ${ANSWER}`);
    await untilTeamStarts(t);
    assert.deepEqual([rolesThatRan(t), taskOf(t).description.includes(byUser)], [[LEAD, 'architect card'], true]);
    assert.equal(t.needsYou('c').length, 1);
  });

  for (const [what, inBetween] of [['', () => {}], [', also after a restart', restart]]) {
    test(`the user writes the criteria and moves it to Ready: the team builds that, and nothing was pushed${what}`, async () => {
      const t = await ticketFrom(VAGUE, { lead: ASKS });
      await askedAgain(t, 1);
      const byUser = withCriteria(taskOf(t).description);
      await t.kan.board.updateCard(t.tasks.c.id, { description: byUser });
      inBetween(t);
      await t.move('c', 'Ready');
      await untilTeamStarts(t);
      assert.deepEqual([rolesThatRan(t), taskOf(t).description.includes(byUser)], [[LEAD, 'architect card'], true]);
      const { branches, onGithub } = leftInClone(t);
      assert.deepEqual([branches, onGithub.filter((name) => name.startsWith('run/'))], ['', []]);
      assert.equal(t.needsYou('c').length, 1);
    });
  }
});

describe('what the user writes while the Tech lead works', { concurrency: 1 }, () => {
  // The Tech lead reports once the gate is open.
  async function atWork(text, first, ...later) {
    const t = await ticketFrom(text, { lead: [] });
    const { closed, open } = gate(t);
    const script = { [`${TICKET} ${LEAD}`]: [[closed, ...first], ...later], [`${TICKET} architect card`]: [HANG] };
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(script));
    await pollUntil(t, () => isStarted(t, LEAD), 'the Tech lead to start');
    return { t, open };
  }

  test('criteria are built, also when the report says that nothing has to change', async () => {
    const { t, open } = await atWork('Thanks!', session(report(NOTHING)));
    const byUser = withCriteria(taskOf(t).description);
    await t.kan.board.updateCard(t.tasks.c.id, { description: byUser });
    open();
    await untilTeamStarts(t);
    assert.deepEqual([rolesThatRan(t), taskOf(t).description, t.needsYou('c')], [[LEAD, 'architect card'], byUser, []]);
  });

  test('an answer can be quoted in that same report', async () => {
    const { t, open } = await atWork(VAGUE, quoting(ANSWER));
    await t.say('c', `Answer: ${ANSWER}`);
    open();
    await untilTeamStarts(t);
    assert.deepEqual([rolesThatRan(t), t.needsYou('c')], [[LEAD, 'architect card'], []]);
  });

  test('an answer can be quoted in the second try', async () => {
    const { t, open } = await atWork(VAGUE, quoting('make it blue'), quoting(ANSWER));
    await t.say('c', `Answer: ${ANSWER}`);
    open();
    await untilTeamStarts(t);
    assert.deepEqual([rolesThatRan(t), t.needsYou('c')], [[LEAD, LEAD, 'architect card'], []]);
  });

  test('an answer from the time that temper waited for Claude can be quoted', async () => {
    const resetsAt = Math.floor((Date.now() + 60 * MIN) / 1000);
    const t = await ticketFrom(VAGUE, { lead: [usageLimit(resetsAt), quoting(ANSWER)] });
    await pollUntil(t, () => t.status().waitsFor !== null, 'temper to wait for Claude');
    await t.say('c', `Answer: ${ANSWER}`);
    writeFileSync(t.clockFile, String(120 * MIN));
    await untilTeamStarts(t);
    assert.deepEqual(t.needsYou('c'), []);
  });
});

test('the words of the Tech lead are no words of the user', async () => {
  const own = quoting('You only say that the export works well.');
  const t = await ticketFrom('Thanks!', { lead: [session(report(NOTHING)), own, own] });
  await pollUntil(t, () => t.columnNow('c') === 'Done' && memoOf(t.opts).build === null, 'the ticket to be Done');
  await t.move('c', 'Ready');
  await askedAgain(t, 1);
  assert.match(t.needsYou('c')[0], /after-from: "You only say that the export works well\." is no quote of the user/);
  assert.deepEqual(rolesThatRan(t), [LEAD, LEAD, LEAD]);
});

test('a ticket that was Done for nothing is read again when the user answers, also after a lost reply and a kill', async () => {
  const t = await ticketFrom('Thanks!', { lead: [session(report(NOTHING)), quoting(ANSWER)] });
  let isLost = false;
  t.fetch = async (url, init) => {
    const isMoveToDone = /\/task\/status\//.test(String(url)) && /"done"/i.test(String(init?.body));
    if (!isMoveToDone || isLost) return globalThis.fetch(url, init);
    isLost = true;
    return answerLost(url, init);
  };
  await waitFor(async () => (await poll(t).catch(() => {}), isLost), 'the lost reply', TRIES);
  await kill(t);
  assert.equal(t.columnNow('c'), 'Done');
  await t.say('c', `Answer: ${ANSWER}`);
  await t.move('c', 'Ready');
  await untilTeamStarts(t);
  assert.deepEqual(rolesThatRan(t), [LEAD, LEAD, 'architect card']);
});

test('Kaneo never moves the ticket to Done: the ticket says so, and Ready lets temper read it again', async () => {
  const t = await ticketFrom('Thanks!', { lead: session(report(NOTHING)) });
  const isMoveToDone = (url, init) => String(url).includes('/task/status/') && /"done"/i.test(String(init?.body));
  t.fetch = (...request) => (isMoveToDone(...request)
    ? Response.json({ message: 'no such column' }, { status: 400 }) : globalThis.fetch(...request));
  await askedAgain(t, 1);
  assert.match(t.needsYou('c')[0], /no such column/);
  assert.doesNotMatch(t.needsYou('c')[0], /worktree/);
  t.fetch = globalThis.fetch;
  await t.move('c', 'Ready');
  await pollUntil(t, () => t.columnNow('c') === 'Done' && memoOf(t.opts).build === null, 'the ticket to be Done');
  assert.equal(t.needsYou('c').length, 1);
});

test('a comment that asks for nothing puts the ticket in Done, without a pull request', async () => {
  const t = await ticketFrom('Thanks!', { lead: session(report(NOTHING)) });
  await pollUntil(t, () => t.columnNow('c') === 'Done' && memoOf(t.opts).build === null, 'the ticket to be Done');
  await polls(t, 3);
  assert.deepEqual([rolesThatRan(t), leftInClone(t)], [[LEAD], NOTHING_LEFT]);
  assert.match(taskOf(t).description, /\n\nWe understood: nothing has to change\. You only say that the export works well\.$/);
  assert.match(t.comment('c', 'STATUS'), /the comment is understood\. \*\*Next:\*\* nothing: this card is done/);
});

test('a ticket that the user moves to Backlog during the look stays there as it was', async () => {
  const t = await ticketFrom(WANTS, { lead: [HANG] });
  const before = taskOf(t).description;
  await pollUntil(t, () => isStarted(t, LEAD), 'the Tech lead to start');
  await t.move('c', 'Backlog');
  await pollUntil(t, () => memoOf(t.opts).build === null, 'the ticket to be let go');
  await polls(t, 3);
  assert.deepEqual([t.columnNow('c'), taskOf(t).description, taskOf(t).title], ['Backlog', before, 'Your comment on pull request #44']);
});

describe('Kaneo fails when temper reads what the user said', { concurrency: 1 }, () => {
  const isReadOfComments = (t, url, init) =>
    (init?.method ?? 'GET') === 'GET' && String(url).includes(`/comment/${t.tasks.c.id}`);

  test('once, as the memory of the Tech lead is full: a fresh session goes on', async () => {
    const t = await ticketFrom(WANTS, { lead: [[{ compact: 210_000 }, HANG], understands()] });
    let failures = 0;
    t.fetch = async (url, init) => {
      const isFull = /the memory of .* was full/.test(t.events());
      if (failures > 0 || !isFull || !isReadOfComments(t, url, init)) return globalThis.fetch(url, init);
      failures += 1;
      return refused();
    };
    await pollThrough(t, () => isStarted(t, 'architect card'), 'the Architect to start');
    assert.deepEqual([failures, rolesThatRan(t), t.needsYou('c')], [1, [LEAD, LEAD, 'architect card'], []]);
  });

  test('every other time, from the start of the first try to the end of the second: the run goes on all the same', async () => {
    const t = await ticketFrom(WANTS, { lead: [quoting('make it blue'), understands()] });
    let reads = 0;
    t.fetch = async (url, init) => {
      if (!isReadOfComments(t, url, init)) return globalThis.fetch(url, init);
      reads += 1;
      return reads % 2 === 1 ? refused() : globalThis.fetch(url, init);
    };
    await pollThrough(t, () => isStarted(t, 'architect card'), 'the Architect to start');
    assert.ok(reads > 4, String(reads));
    assert.deepEqual([rolesThatRan(t), t.needsYou('c')], [[LEAD, LEAD, 'architect card'], []]);
  });
});

describe('Kaneo fails at each write of the end', { concurrency: 1 }, () => {
  const isOverIn = (t, column) =>
    t.columnNow('c') === column && taskOf(t).description.includes('We understood: ') && memoOf(t.opts).build === null;

  const OF_BUG = { lead: ofKind('bug'), column: 'Ready', writes: ['/task/status/', '/task/title/', '/task/description/', '/label'] };
  const OF_NOTHING = { lead: session(report(NOTHING)), column: 'Done', writes: ['/task/status/', '/task/description/'], last: '/task/status/' };
  const hasReported = (t) => /^- tech-lead, the whole card, round 1: passed, /m.test(t.comment('c', 'PROGRESS'));

  // From the report of the Tech lead on, and until the run is over. After `last`, a new run can start.
  async function endedThrough(instead, afterFailure, { lead, column, writes, last = null }) {
    const t = await ticketFrom(WANTS, { lead, next: { [`${TICKET} investigator card`]: [HANG] } });
    await pollUntil(t, () => isStarted(t, LEAD), 'the Tech lead to start');
    let hasFailed = false;
    const seen = atEachWrite(t, (url, init) => {
      hasFailed = true;
      return instead(url, init);
    });
    const failing = t.fetch;
    const isPastLast = () => last !== null && [...seen].some((name) => name.includes(last));
    t.fetch = (...request) => (hasReported(t) && !isPastLast() ? failing : globalThis.fetch)(...request);
    await waitFor(async () => {
      await poll(t).catch(() => {});
      if (hasFailed) await afterFailure(t);
      hasFailed = false;
      return isOverIn(t, column);
    }, 'the end of the run', TRIES);
    assert.ok(writes.every((path) => [...seen].some((name) => name.includes(path))), [...seen].join('\n'));
    return t;
  }

  for (const [how, instead] of [['refuses it', refused], ['does it and loses the answer', answerLost]]) {
    for (const [then, afterFailure] of [['temper goes on', () => {}], ['temper is killed', kill]]) {
      test(`${how}, and ${then}: one text, one type, and the team builds it`, async () => {
        const t = await endedThrough(instead, afterFailure, OF_BUG);
        await pollThrough(t, () => isStarted(t, 'investigator card'), 'the Investigator to start');
        const { title, description } = taskOf(t);
        assert.deepEqual([title, typesOf(t), criteriaOf(description)], [TITLE, ['type:bug'], ['C1']]);
        assert.equal(description.split('We understood: ').length, 2);
        assert.deepEqual([t.needsYou('c'), rolesThatRan(t).filter((name) => name === LEAD).length], [[], 1]);
      });
    }
  }

  test('and temper is killed, when nothing has to change: the ticket is Done and says why once, though the comment can be read again', async () => {
    const t = await endedThrough(refused, kill, OF_NOTHING);
    assert.equal(taskOf(t).description.split('We understood: ').length, 2);
    assert.deepEqual([t.needsYou('c'), rolesThatRan(t).every((name) => name === LEAD)], [[], true]);
  });
});
