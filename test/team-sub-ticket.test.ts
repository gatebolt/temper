import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstLineOf, isPieceOf, splitInWords, subTicketText } from '../lib/team/core/ticket/sub-ticket.ts';

const DESCRIPTION = [
  'Exports the rows.',
  '',
  '## Acceptance criteria',
  '',
  '- [ ] C1: a header row',
  '- [x] C2: commas are quoted',
  '  - and quotes are doubled',
  '',
].join('\n');
const PARENT = { ticket: 'KAN-1', description: DESCRIPTION };
const EXPORT = { points: 3, name: 'Export', criteria: ['C1', 'C2'] };
const IMPORT = { points: 5, name: 'Import', criteria: ['C3'] };
const SPLIT = { session: 'a-session', points: '8', pieces: [EXPORT, IMPORT] };

test('a sub-ticket has its line, its points and its criteria as the parent has them', () => {
  assert.equal(
    subTicketText(PARENT, SPLIT, 1),
    `Piece 1 of KAN-1, made by temper (split a-session).
temper builds it on the branch of KAN-1, where all pieces share one pull request and all questions are asked.

Points: 3

## Acceptance criteria

- [ ] C1: a header row
- [x] C2: commas are quoted
  - and quotes are doubled`,
  );
});

test('a criterion that the user has taken off the parent is named without its text', () => {
  const text = subTicketText(PARENT, SPLIT, 2);
  assert.equal(text.split('\n').at(-1), '- [ ] C3: its text is no longer on KAN-1');
});

test('a sub-ticket is known by its first line, for its own parent alone', () => {
  const text = subTicketText(PARENT, SPLIT, 2);
  assert.ok(text.startsWith(firstLineOf(PARENT, 'a-session', 2)));
  assert.ok(isPieceOf(PARENT, text));
  assert.ok(isPieceOf(PARENT, text.replaceAll('\n', '\r\n')));
  assert.equal(isPieceOf({ ticket: 'KAN-10' }, text), false);
  assert.equal(isPieceOf(PARENT, subTicketText({ ...PARENT, ticket: 'KAN-10' }, SPLIT, 1)), false);
  assert.equal(isPieceOf(PARENT, `See this:\n${text}`), false);
  assert.equal(isPieceOf(PARENT, 'Piece 1 of KAN-1, as we agreed.'), false);
});

const made = (ticket: string, name: string, points: number) => ({ ticket, name, points });

test('the split in words names each sub-ticket, its points and the points of the card', () => {
  const two = [made('KAN-41', 'Export', 3), made('KAN-42', 'Import', 5)];
  assert.equal(
    splitInWords('8', two),
    'Split into KAN-41 (Export, 3 points) and KAN-42 (Import, 5 points), because it was 8 points',
  );
  assert.equal(
    splitInWords('13', [...two, made('KAN-43', 'Read *[this](x)*', 1)]),
    'Split into KAN-41 (Export, 3 points), KAN-42 (Import, 5 points) and KAN-43 (Read \\*\\[this\\](x)\\*, 1 point), because it was 13 points',
  );
});
