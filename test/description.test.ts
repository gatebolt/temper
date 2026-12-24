import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withSection } from '../lib/description.ts';

test('a section that is not there is added at the end', () => {
  assert.equal(withSection('Do it.\n', 'Review record', 'All good.'), 'Do it.\n\n## Review record\n\nAll good.');
  assert.equal(withSection('', 'Review record', 'All good.'), '## Review record\n\nAll good.');
});

test('a section that is there is replaced, and what is around it stays', () => {
  const before = 'Do it.\n\n## Review record\n\nOld.\nOlder.\n\n## Time and cost\n\n| Ticket |';
  const after = 'Do it.\n\n## Review record\n\nNew.\n\n## Time and cost\n\n| Ticket |';
  assert.equal(withSection(before, 'Review record', 'New.'), after);
  assert.equal(withSection(after, 'Review record', 'New.'), after);
});
