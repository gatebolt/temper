import assert from 'node:assert/strict';
import { test } from 'node:test';
import { engineerTier, reviewerTier, ROLE_TIER, stepUp } from '../lib/team/models.ts';
import type { PlanTask, Tier } from '../lib/team/types.ts';

const TIERS: Tier[] = ['basic', 'standard', 'strong'];

function task(tier: Tier): PlanTask {
  return { n: 1, name: 'Thing', tier, reason: 'why', files: ['lib/a.ts'] };
}

test('a basic engineer is reviewed by standard', () => {
  assert.equal(reviewerTier(task('basic'), 1), 'standard');
});

test('a standard engineer is reviewed by strong', () => {
  assert.equal(reviewerTier(task('standard'), 1), 'strong');
});

test('a strong engineer is reviewed by strong', () => {
  assert.equal(reviewerTier(task('strong'), 1), 'strong');
});

test('round 2 steps a basic engineer to standard, reviewed by strong', () => {
  assert.equal(engineerTier(task('basic'), 2), 'standard');
  assert.equal(reviewerTier(task('basic'), 2), 'strong');
});

test('strong stays strong on every round', () => {
  for (let round = 1; round <= 4; round++) {
    assert.equal(engineerTier(task('strong'), round), 'strong');
    assert.equal(reviewerTier(task('strong'), round), 'strong');
  }
});

test('the reviewer is never the engineer tier below strong', () => {
  for (const tier of TIERS) {
    for (let round = 1; round <= 4; round++) {
      const engineer = engineerTier(task(tier), round);
      if (engineer === 'strong') continue;
      assert.notEqual(reviewerTier(task(tier), round), engineer, `${tier} round ${round}`);
    }
  }
});

test('stepUp moves one tier and stops at strong', () => {
  assert.equal(stepUp('basic'), 'standard');
  assert.equal(stepUp('standard'), 'strong');
  assert.equal(stepUp('strong'), 'strong');
});

test('role tiers: tech lead strong, qa, investigator and check standard', () => {
  assert.deepEqual(ROLE_TIER, {
    'tech-lead': 'strong',
    qa: 'standard',
    investigator: 'standard',
    check: 'standard',
  });
});
