import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { bash, commit, GATE, GOOD_WORK, HANG, report, writeFile } from './helpers/build-rig.mjs';
import { cleanCheckOf, edit, session } from './helpers/fix-sessions.mjs';
import { answersComments, comments, momentsOn, repliesOn } from './helpers/pr-conversation.mjs';
import { pullRequests, rolesThatRan } from './helpers/team-watcher.mjs';
import {
  cardOfType, inReview, pollUntil, polls, promptsOf, takeDocsOnlyOff, timesRan, untilRole, untilStopped,
} from './helpers/typed-cards.mjs';

const WRITER = 'tech-writer card';
const CHECK = 'check card';
const DOCS_EXAMPLE = 3;
const COMMENTS_EXAMPLE = 4;
const WHICH_NODE = 'Which Node version does this need?';
const WHY_PNPM = 'Why pnpm and not npm?';
const ANSWER = 'Say that the flag comes later.';
const NOTHING_CHANGED = 'docs: none — nothing user-facing changed';
const STEPS = '# a repo\n\nInstall it with pnpm.';
const WRITES = session(writeFile('README.md', STEPS), commit('README.md'), report(DOCS_EXAMPLE));
const ANSWERS_BOTH = session(writeFile('README.md', `${STEPS} It needs Node 26.`), commit('README.md'), report(COMMENTS_EXAMPLE,
  edit('tech-writer', /- P2 — .*/, '- P2 — unclear — do you mean the install step?', COMMENTS_EXAMPLE)));
const NEEDS_CODE = session(report(1, [NOTHING_CHANGED,
  `${NOTHING_CHANGED}\nfindings:\n- blocking: W1 lib/cli.ts:1 the comment asks for a new flag`]));
const CHECKS_CLEAN = session(bash(GATE), report(0,
  ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', `- ${GATE} — it runs`]));

async function commentedChore(writerSessions, others = {}) {
  const work = { [WRITER]: [WRITES, ...writerSessions], [CHECK]: [CHECKS_CLEAN, cleanCheckOf(GATE)], ...others };
  const t = await cardOfType('chore', work, ['docs-only']);
  t.setGh({ permissions: { owner: 'admin', ana: 'write' } });
  await inReview(t);
  comments(t, 1, WHICH_NODE);
  comments(t, 2, WHY_PNPM);
  return t;
}

describe('comments on the pull request of a docs-only Chore', () => {
  test('go to the Tech writer, who changes the docs and answers on the same pull request', async () => {
    const t = await commentedChore([ANSWERS_BOTH]);
    await pollUntil(t, () => momentsOn(t).includes('ready'), 'the last reply');
    assert.deepEqual(rolesThatRan(t), [WRITER, CHECK, WRITER, CHECK]);
    assert.match(promptsOf(t, WRITER)[1], /Its first line is `Changes requested:`\./);
    assert.deepEqual([t.columnNow('s'), pullRequests(t).length, t.needsYou('s')], ['In Review', 1, []]);
    assert.deepEqual(momentsOn(t), ['read', 'ready']);
    const [read, ready] = repliesOn(t);
    assert.match(read, /temper: Tech writer: the install steps now say that Node 26 is needed\.\n/);
    assert.match(read, /temper: Tech writer: do you mean the install step\? Please answer in a new comment\./);
    assert.doesNotMatch(read, /Engineer|Tech lead/);
    assert.match(ready, /the team is done\. The Tech writer's question about the comment above is still open\./);
  });

  test('that need code stop the card, and come back to the Tech writer with the answer of the user', async () => {
    const t = await commentedChore([NEEDS_CODE, [HANG]]);
    await untilStopped(t);
    await polls(t, 3);
    assert.deepEqual(rolesThatRan(t), [WRITER, CHECK, WRITER]);
    assert.match(t.needsYou('s')[0], /The Tech writer needs a change in code, and this card is docs-only:/);
    assert.deepEqual(momentsOn(t), ['stopped']);
    assert.match(repliesOn(t)[0], /the team has stopped/);
    await t.say('s', `Answer: ${ANSWER}`);
    await untilRole(t, WRITER, 3);
    await polls(t, 3);
    assert.deepEqual([timesRan(t, WRITER), timesRan(t, CHECK)], [3, 1]);
    const notes = t.comment('s', 'NOTES');
    for (const comment of [WHICH_NODE, WHY_PNPM]) assert.equal(notes.split(comment).length - 1, 2, comment);
    assert.ok(notes.includes(`answer: ${ANSWER}`), notes);
    assert.deepEqual(momentsOn(t), ['stopped']);
  });

  test('that need code go to the whole team once docs-only is off, and the Tech lead answers them', async () => {
    const answersThem = answersComments('no change — the plan has the version', 'unclear — which step do you mean?');
    const t = await commentedChore([NEEDS_CODE], {
      'tech-lead card': [session(...GOOD_WORK['tech-lead card']), answersThem], 'engineer 1': [HANG],
    });
    await untilStopped(t);
    await pollUntil(t, () => momentsOn(t).includes('stopped'), 'the reply that the team has stopped');
    await takeDocsOnlyOff(t);
    await t.say('s', `Answer: ${ANSWER}`);
    await untilRole(t, 'engineer 1');
    await pollUntil(t, () => momentsOn(t).includes('read'), 'the reply of the Tech lead');
    assert.deepEqual(rolesThatRan(t),
      [WRITER, CHECK, WRITER, 'architect card', 'tech-lead card', 'tech-lead card', 'engineer 1']);
    const reply = repliesOn(t).at(-1);
    assert.match(reply, /temper: Tech lead: no change needed: the plan has the version\./);
    assert.match(reply, /temper: Tech lead: which step do you mean\? /);
  });
});
