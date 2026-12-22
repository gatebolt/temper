import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handoffName, parseHandoffName } from '../lib/team/core/handoff-name.ts';

test('handoffName: task, role, round and session joined as the file name', () => {
  assert.equal(handoffName({ task: 2, role: 'engineer', round: 1, sessionId: 'abc' }), '2.engineer.r1.abc.md');
});

test("parseHandoffName: a card handoff's path is read from its last segment", () => {
  assert.deepEqual(parseHandoffName('.scratch/x/handoffs/card.tech-lead.r1.s-9.md'), {
    task: 'card',
    role: 'tech-lead',
    round: 1,
    sessionId: 's-9',
  });
});

test('parseHandoffName: a numbered task is read as a number', () => {
  assert.deepEqual(parseHandoffName('12.qa.r3.abc.md'), { task: 12, role: 'qa', round: 3, sessionId: 'abc' });
});

const REFUSED = [
  ['an unknown role', '2.designer.r1.a.md'],
  ['task 0', '0.engineer.r1.a.md'],
  ['round 0', '2.engineer.r0.a.md'],
  ['a missing .md', '2.engineer.r1.a'],
  ['a round without r', '2.engineer.1.a.md'],
];

for (const [what, name] of REFUSED) {
  test(`parseHandoffName: ${what} is refused, naming the file`, () => {
    const parsed = parseHandoffName(`.scratch/x/handoffs/${name}`);
    assert.ok('refused' in parsed, JSON.stringify(parsed));
    assert.ok(parsed.refused.startsWith(`${name}: `), parsed.refused);
  });
}
