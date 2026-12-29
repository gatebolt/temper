import { criteriaTexts } from '../criteria.ts';
import type { SplitToMake } from '../decisions/pieces.ts';
import { asPlainText } from '../markdown.ts';
import type { SplitPiece } from '../split.ts';

type Parent = { ticket: string; description: string };
type MadePiece = Pick<SplitPiece, 'name' | 'points'> & { ticket: string };

const FIRST_LINE = /^Piece \d+ of (\S+), made by temper \(split \S+\)\.$/;

// temper finds a sub-ticket again by this line alone.
export function firstLineOf({ ticket }: Pick<Parent, 'ticket'>, session: string, n: number): string {
  return `Piece ${n} of ${ticket}, made by temper (split ${session}).`;
}

export function isPieceOf({ ticket }: Pick<Parent, 'ticket'>, description: string): boolean {
  return FIRST_LINE.exec(firstLineIn(description))?.[1] === ticket;
}

export function isTextOfSubTicket(description: string): boolean {
  return FIRST_LINE.test(firstLineIn(description));
}

export function firstLineIn(description: string): string {
  return description.split('\n')[0].trim();
}

export function subTicketText(parent: Parent, { session, pieces }: SplitToMake, n: number): string {
  const { points, criteria } = pieces[n - 1];
  const texts = criteriaTexts(parent.description);
  return [
    firstLineOf(parent, session, n),
    `temper builds it on the branch of ${parent.ticket}, where all pieces share one pull request and all questions are asked.`,
    '',
    `Points: ${points}`,
    '',
    '## Acceptance criteria',
    '',
    ...criteria.map((id) => texts.get(id) ?? `- [ ] ${id}: its text is no longer on ${parent.ticket}`),
  ].join('\n');
}

export function splitInWords(points: string, made: readonly MadePiece[]): string {
  const each = made.map(({ ticket, name, points: size }) => `${ticket} (${asPlainText(name)}, ${pointsInWords(size)})`);
  return `Split into ${each.slice(0, -1).join(', ')} and ${each.at(-1)}, because it was ${points} points`;
}

export function tooLateInWords(ticket: string): string {
  return `You brought ${ticket} back too late, as the docs of this card have begun. temper goes on without it`;
}

function pointsInWords(points: number): string {
  return points === 1 ? '1 point' : `${points} points`;
}
