import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handoffFor, handoffName, parseHandoff, parseHandoffName, REQUIRED } from '../lib/team/handoff.ts';
import type { Handoff } from '../lib/team/types.ts';

const ok = (r: ReturnType<typeof parseHandoff>): Handoff => {
  assert.ok(!('error' in r), 'error' in r ? r.error : '');
  return r;
};

test('a handoff name round-trips', () => {
  assert.equal(handoffName(3, 'engineer', 2, 's-1'), '3.engineer.r2.s-1.md');
  assert.deepEqual(parseHandoffName('3.engineer.r2.s-1.md'), { task: 3, role: 'engineer', round: 2, sessionId: 's-1' });
  assert.deepEqual(parseHandoffName('card.tech-lead.r1.abc.md'), {
    task: 'card',
    role: 'tech-lead',
    round: 1,
    sessionId: 'abc',
  });
  assert.equal(parseHandoffName('nonsense.md'), null);
  assert.equal(parseHandoffName('0.engineer.r1.s.md'), null);
});

test('a handoff without a done line is no handoff', () => {
  const r = parseHandoff('1.engineer.r1.s.md', 'commit: abc\ntests: pass\n');
  assert.ok('error' in r && /done/.test(r.error));
});

test('done must be the last non-empty line', () => {
  const r = parseHandoff('1.engineer.r1.s.md', 'commit: a\ntests: b\ndone\nmore: x\n');
  assert.ok('error' in r && /done/.test(r.error));
});

test('an engineer handoff carries its fields and name parts', () => {
  const h = ok(parseHandoff('2.engineer.r1.s-9.md', 'commit: abc\ntests:\n- a\n- b\n\ndone\n'));
  assert.equal(h.task, 2);
  assert.equal(h.role, 'engineer');
  assert.equal(h.round, 1);
  assert.equal(h.sessionId, 's-9');
  assert.deepEqual(h.fields, { commit: 'abc', tests: ['a', 'b'] });
  assert.equal(h.stuck, null);
});

test('a reviewer handoff needs verdict and findings', () => {
  const r = parseHandoff('1.reviewer.r1.s.md', 'findings: none\ndone\n');
  assert.ok('error' in r && /verdict/.test(r.error));
  assert.deepEqual(REQUIRED.reviewer, ['verdict', 'findings']);
  ok(parseHandoff('1.reviewer.r1.s.md', 'verdict: clean\nfindings: none\ndone\n'));
});

test('an unparseable file name is an error', () => {
  const r = parseHandoff('x.md', 'done\n');
  assert.ok('error' in r);
});

test('an investigator report needs path A|B|C and affects', () => {
  const base = 'affects: every card\ncause: c\nevidence: e\ndone\n';
  const bad = parseHandoff('card.investigator.r1.s.md', `path: D\n${base}`);
  assert.ok('error' in bad && /path/.test(bad.error));
  const good = ok(parseHandoff('card.investigator.r1.s.md', `path: B\n${base}`));
  assert.equal(good.fields.affects, 'every card');
});

test("an investigator's look is optional, and working or stuck when given", () => {
  const base = 'path: C\naffects: this card\ncause: c\nevidence: e\n';
  assert.equal(ok(parseHandoff('1.investigator.r1.s.md', `${base}done\n`)).fields.look, undefined);
  assert.equal(ok(parseHandoff('1.investigator.r1.s.md', `${base}look: working\ndone\n`)).fields.look, 'working');
  assert.equal(ok(parseHandoff('1.investigator.r1.s.md', `${base}look: stuck\ndone\n`)).fields.look, 'stuck');
  const bad = parseHandoff('1.investigator.r1.s.md', `${base}look: maybe\ndone\n`);
  assert.ok('error' in bad && /look must be one of working\|stuck/.test(bad.error));
});

test('a tech lead needs failing-test for a bug is left to the caller; base keys are required', () => {
  const r = parseHandoff('card.tech-lead.r1.s.md', 'points: 3\ndone\n');
  assert.ok('error' in r && /plan/.test(r.error));
});

test('qa level and result are checked', () => {
  const body = (l: string, res: string) => `level: ${l}\nresult: ${res}\ncriteria: c\nscreenshots: none\ndone\n`;
  assert.ok('error' in parseHandoff('card.qa.r1.s.md', body('4', 'pass')));
  assert.ok('error' in parseHandoff('card.qa.r1.s.md', body('2', 'maybe')));
  ok(parseHandoff('card.qa.r1.s.md', body('2', 'pass')));
});

test('question and stuck items are collected', () => {
  const h = ok(
    parseHandoff(
      '1.engineer.r1.s.md',
      'commit: a\ntests: t\nquestion: which db?\nquestion:\n- what port?\n- which host?\nstuck: ENOENT: no such file\ndone\n',
    ),
  );
  assert.deepEqual(h.questions, ['which db?', 'what port?', 'which host?']);
  assert.equal(h.stuck, 'ENOENT: no such file');
  assert.equal(h.fields.question, undefined);
});

test('only the handoff of the given session counts', () => {
  const mk = (round: number, sessionId: string): Handoff => ({
    task: 1,
    role: 'engineer',
    round,
    sessionId,
    fields: {},
    questions: [],
    stuck: null,
  });
  const list = [mk(1, 's-a'), mk(2, 's-b')];
  assert.equal(handoffFor(list, 's-a')?.round, 1);
  assert.equal(handoffFor(list, 's-z'), null);
});

test('a multi-line stuck error is kept whole', () => {
  const h = ok(
    parseHandoff(
      '1.engineer.r1.s.md',
      'commit: a\ntests: t\nstuck: Error: boom\n- at foo (a.ts:1)\n- at bar (b.ts:2)\ndone\n',
    ),
  );
  assert.equal(h.stuck, 'Error: boom\nat foo (a.ts:1)\nat bar (b.ts:2)');
  assert.equal(h.fields.stuck, undefined);
});

test('a scalar value followed by items keeps both', () => {
  const h = ok(parseHandoff('1.reviewer.r1.s.md', 'verdict: blocking\nfindings: x\n- y\ndone\n'));
  assert.deepEqual(h.fields.findings, ['x', 'y']);
});

test('a UUID session id round-trips', () => {
  const id = '3f2b9c1e-8a4d-4e7b-9c2a-1b2c3d4e5f60';
  assert.equal(parseHandoffName(handoffName(3, 'engineer', 1, id))?.sessionId, id);
});

test('CRLF line endings parse', () => {
  const h = ok(parseHandoff('1.engineer.r1.s.md', 'commit: abc\r\ntests:\r\n- a\r\n- b\r\ndone\r\n'));
  assert.deepEqual(h.fields, { commit: 'abc', tests: ['a', 'b'] });
});
