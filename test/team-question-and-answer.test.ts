import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { CardEvent, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { answersFor, talkIn } from '../lib/team/core/decisions/questions.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { noteFileText } from '../lib/team/core/note.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import { startMessage } from '../lib/team/core/start-message.ts';
import type { Handoff, Invocation, Note, NoteFile, RetryNote, Role } from '../lib/team/core/types.ts';
import { reviewInput } from './helpers/review-input.ts';

const QUESTIONS = ['Which file quotes a field?', 'Does the header row quote too?'];
const ANSWER = 'quoteField in lib/export/csv.ts quotes every field, the header row too.';
const SO_FAR: RoundSoFar = {
  startCommit: '9b2e0d1',
  sessions: ['s1'],
  failedTries: [],
  model: 'Sonnet',
  reason: 'the task is small',
};

function invocation(role: Role, noteFile: NoteFile): Invocation {
  return {
    ...reviewInput(role),
    ticket: 'KAN-12',
    slug: 'export-csv',
    task: 2,
    round: 1,
    sessionId: 's1',
    base: 'main',
    cardType: 'story',
    docsOnly: false,
    projectDesign: null,
    gates: STORY_FACTS.gates,
    ...noteFile,
  };
}

function brief(name: string): string {
  return readFileSync(new URL(`../lib/team/briefs/${name}.md`, import.meta.url), 'utf8');
}

function messageFor(run: Invocation): string {
  return startMessage({ shared: brief('shared'), role: brief(run.role) }, run);
}

function startingLines(message: string): string[] {
  const shown = /```text\n(from: [\s\S]*?)\n```/.exec(message);
  assert.ok(shown, message);
  return shown[1].split('\n').slice(0, -1);
}

function written(starting: string[], ...lines: string[]): string {
  return [...starting, 'summary: Did the job.', ...lines, 'done'].join('\n');
}

function read(run: Invocation, text: string): Handoff {
  const facts = { ...STORY_FACTS, changedFiles: [], committedFiles: [], note: run.note };
  const handoff = readHandoff(handoffName(run), text, facts);
  assert.ok(!('refused' in handoff), 'refused' in handoff ? handoff.refused : '');
  return handoff;
}

test("an Engineer's two questions come back from the Architect with their answer", () => {
  const engineer = invocation('engineer', { note: null, notePath: null, retryNotes: [] });
  const engineerMessage = messageFor(engineer);
  const toArchitect = /`(to: architect)`/.exec(engineerMessage);
  assert.ok(toArchitect, engineerMessage);
  const asking = startingLines(engineerMessage).map((line) => (line.startsWith('to: ') ? toArchitect[1] : line));
  const asked = read(engineer, written(asking, 'question:', ...QUESTIONS.map((question) => `- ${question}`)));
  assert.ok(asked.kind === 'question' && asked.to === 'architect');

  const [first, ...rest] = asked.questions;
  const question: Note = {
    from: asked.role,
    to: asked.to,
    about: { role: asked.role, task: asked.task, round: asked.round },
    reason: 'question',
    questions: [first, ...rest],
  };
  const architect = invocation('architect', { note: question, notePath: 'n.md', retryNotes: [] });
  const reply = read(architect, written(startingLines(messageFor(architect)), `answer: ${ANSWER}`));
  assert.ok(reply.kind === 'done' && typeof reply.fields.answer === 'string');

  const events: CardEvent[] = [
    { kind: 'asked', handoff: asked, soFar: SO_FAR, endCommit: '4f1c2ab' },
    { kind: 'answered', handoff: reply, startCommit: '9b2e0d1', endCommit: '4f1c2ab' },
  ];
  const answers = answersFor(asked, talkIn(events));
  assert.equal(
    noteFileText(null, answers),
    [
      'Answered:',
      'from: architect',
      'to: engineer',
      'about: engineer, task 2, round 1',
      'question:',
      ...QUESTIONS.map((text) => `- ${text}`),
      `answer: ${ANSWER}`,
    ].join('\n'),
  );

  const again = invocation('engineer', { note: null, notePath: 'n.md', retryNotes: [answers[0]] });
  assert.match(messageFor(again), /Its first line is `Answered:`\./);
});

for (const role of ['architect', 'tech-lead'] as const) {
  test(`the ${role} decides with an answer alone, to the watcher and about the work in its note`, () => {
    const about = { role: 'engineer', task: 2, round: 3 } as const;
    const why = 'the Reviewer has blocked 3 times in a row on task 2';
    const open: [string] = ['blocking: R1 lib/export/csv.ts:12 a comma is not quoted'];
    const needed: Note = { from: 'watcher', to: role, about, reason: 'decision-needed', mayMakeCard: false, why, open };
    const decider = invocation(role, { note: needed, notePath: 'n.md', retryNotes: [] });
    const message = messageFor(decider);
    assert.match(message, /Its first line is `Decision needed:`\./);
    assert.match(message, /^Give answer alone when the (?:design|plan) stays the same\./m);
    assert.deepEqual(startingLines(message), [`from: ${role}`, 'to: watcher', 'about: engineer, task 2, round 3']);

    const report = read(decider, written(startingLines(message), `answer: ${ANSWER}`));
    assert.ok(report.kind === 'done' && typeof report.fields.answer === 'string');
    const decision: RetryNote = {
      reason: 'decision',
      newCard: null,
      from: role,
      to: 'engineer',
      about,
      why,
      answer: report.fields.answer,
    };
    assert.match(noteFileText(null, [decision]) ?? '', /^Decided:\n[^]*\nanswer: quoteField in /);
  });
}
