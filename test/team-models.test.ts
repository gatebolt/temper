import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_FIX_MODEL, engineerModel, reviewerModel, ROLE_MODEL } from '../lib/team/core/decisions/models.ts';

test('ROLE_MODEL: the Architect and the Tech lead run on Opus, the rest on Sonnet', () => {
  assert.deepEqual(ROLE_MODEL, {
    researcher: 'Sonnet',
    architect: 'Opus',
    'tech-lead': 'Opus',
    'tech-writer': 'Sonnet',
    qa: 'Sonnet',
    check: 'Sonnet',
    investigator: 'Sonnet',
  });
});

for (const [planned, round, expected] of [
  ['Haiku', 1, 'Haiku'],
  ['Haiku', 2, 'Sonnet'],
  ['Haiku', 3, 'Opus'],
  ['Haiku', 4, 'Opus'],
  ['Sonnet', 1, 'Sonnet'],
  ['Sonnet', 2, 'Opus'],
  ['Sonnet', 3, 'Opus'],
  ['Opus', 1, 'Opus'],
  ['Opus', 2, 'Opus'],
] as const) {
  test(`engineerModel: a task planned for ${planned} is built by ${expected} in round ${round}`, () => {
    assert.equal(engineerModel(planned, round), expected);
  });
}

for (const [engineer, expected] of [
  ['Haiku', 'Sonnet'],
  ['Sonnet', 'Opus'],
  ['Opus', 'Opus'],
] as const) {
  test(`reviewerModel: ${expected} reviews what ${engineer} built`, () => {
    assert.equal(reviewerModel(engineer), expected);
  });
}

test('CARD_FIX_MODEL: a fix for the whole card starts at Sonnet', () => {
  assert.equal(CARD_FIX_MODEL, 'Sonnet');
});
