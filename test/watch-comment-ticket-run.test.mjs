import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { criteriaOf } from '../lib/team/core/criteria.ts';
import { commentTicketText } from '../lib/team/core/project/comment-ticket.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { HANG, report } from './helpers/build-rig.mjs';
import { atEachWrite } from './helpers/each-write.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { goToNewComputer } from './helpers/new-computer.mjs';
import { kill, pullRequests, rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { BOT_PASSWORD, fake, git, lastQaCard, setup, story } from './helpers/watch-setup.mjs';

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
const VAGUE = "This doesn't feel right.";
const ASKS = session(asksUser('tech-lead', 'What should be different?'));
const ANSWER = 'say which file it wrote, by its name';
const NOTHING_LEFT = { branches: '', onGithub: ['main', 'project/KAN-1-ship-it'], pullRequests: [] };
const TRIES = { tries: 150, everyMs: 5 };

afterEach(stopWatchers);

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
    const why = 'after-from: nobody wrote "make it blue": quote the user word for word';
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

  for (const [what, inBetween] of [['', () => {}], [', also after a restart', restart]]) {
    test(`the user writes the criteria and moves it to Ready: the team builds that, and nothing was pushed${what}`, async () => {
      const t = await ticketFrom(VAGUE, { lead: ASKS });
      await askedAgain(t, 1);
      const byUser = `${taskOf(t).description}\n\n## Acceptance criteria\n\n- [ ] C1: it is blue`;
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

const refused = () => Response.json({ message: 'it is 500' }, { status: 500 });
const answerLost = async (url, init) => {
  await globalThis.fetch(url, init);
  throw new TypeError('ECONNRESET');
};

describe('Kaneo fails at each write of the end', { concurrency: 1 }, () => {
  const isOverIn = (t, column) =>
    t.columnNow('c') === column && taskOf(t).description.includes('We understood: ') && memoOf(t.opts).build === null;

  const OF_BUG = { lead: ofKind('bug'), column: 'Ready', writes: ['/task/status/', '/task/title/', '/task/description/', '/label'] };
  const OF_NOTHING = { lead: session(report(NOTHING)), column: 'Done', writes: ['/task/status/', '/task/description/'] };
  const hasReported = (t) => /^- tech-lead, the whole card, round 1: passed, /m.test(t.comment('c', 'PROGRESS'));

  // From the report of the Tech lead on, and until the run is over.
  async function endedThrough(instead, afterFailure, { lead, column, writes }) {
    const t = await ticketFrom(WANTS, { lead, next: { [`${TICKET} investigator card`]: [HANG] } });
    await pollUntil(t, () => isStarted(t, LEAD), 'the Tech lead to start');
    let hasFailed = false;
    const seen = atEachWrite(t, (url, init) => {
      hasFailed = true;
      return instead(url, init);
    });
    const failing = t.fetch;
    t.fetch = (...request) => (hasReported(t) ? failing : globalThis.fetch)(...request);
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

  test('and temper is killed, when nothing has to change: the ticket is Done, and says why once', async () => {
    const t = await endedThrough(refused, kill, OF_NOTHING);
    assert.equal(taskOf(t).description.split('We understood: ').length, 2);
    assert.deepEqual([t.needsYou('c'), rolesThatRan(t)], [[], [LEAD]]);
  });
});
