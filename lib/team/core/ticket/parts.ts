import { fencedText } from '../markdown.ts';

export type Entry = { separator: string; lead: string | null; continued: string; passages: Passage[] };
export type Passage = { text: string; isFenced: boolean };

const GOES_ON = '\nContinued in the next part.';
const LAST_ONE_UNIT_CHARACTER = 0xffff;

export function partsThatFit(entries: readonly Entry[], room: number): string[] {
  const parts: string[] = [];
  for (const entry of entries) {
    const text = [...(entry.lead === null ? [] : [entry.lead]), ...entry.passages.map(passageText)].join('\n');
    const lastPart = parts.at(-1);
    const addition = `${entry.separator}${text}`;
    if (lastPart !== undefined && lastPart.length + addition.length <= room) {
      parts[parts.length - 1] = `${lastPart}${addition}`;
    } else if (text.length <= room) {
      parts.push(text);
    } else {
      parts.push(...cutEntry(entry, room));
    }
  }
  return parts;
}

function cutEntry({ lead, continued, passages }: Entry, room: number): string[] {
  const finished: string[] = [];
  let part = lead === null ? '' : `${lead}\n`;
  let hasPiece = false;
  for (const { text, isFenced } of passages) {
    let rest = text;
    while (rest !== '') {
      const separator = hasPiece ? '\n' : '';
      const roomLeft = room - part.length - separator.length - GOES_ON.length;
      const piece = longestPiece({ text: rest, isFenced }, roomLeft, !hasPiece);
      if (piece !== '') {
        part += `${separator}${passageText({ text: piece, isFenced })}`;
        rest = rest.slice(piece.length);
        hasPiece = true;
      } else if (hasPiece) {
        finished.push(`${part}${GOES_ON}`);
        part = `${continued}\n`;
        hasPiece = false;
      } else {
        throw new Error('the room for a part is too small to hold any of an entry');
      }
    }
  }
  return [...finished, part];
}

function longestPiece({ text, isFenced }: Passage, room: number, mayCutLines: boolean): string {
  let piece = startOfText(text, room, mayCutLines);
  while (piece !== '' && passageText({ text: piece, isFenced }).length > room) {
    piece = startOfText(text, piece.length - 1, mayCutLines);
  }
  return piece;
}

function startOfText(text: string, most: number, mayCutLines: boolean): string {
  if (most <= 0) return '';
  if (text.length <= most) return text;
  const lineEnd = text.lastIndexOf('\n', most - 1) + 1;
  if (lineEnd > 0 || !mayCutLines) return text.slice(0, lineEnd);
  const cutsCharacterInHalf = (text.codePointAt(most - 1) ?? 0) > LAST_ONE_UNIT_CHARACTER;
  return text.slice(0, cutsCharacterInHalf ? most - 1 : most);
}

function passageText({ text, isFenced }: Passage): string {
  return isFenced ? fencedText(text) : text;
}
