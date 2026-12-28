import { isDeepStrictEqual } from 'node:util';
import { COMMENT_MAX, MARKER, UploadRefused, type Board, type Comment } from '../board.ts';
import { redact } from '../events.ts';
import { BotLoginError } from '../kaneo-auth.ts';
import { KaneoError } from '../kaneo.ts';
import { withJsonForms } from '../transcripts.ts';
import { isLaterPartOf, progressHeading, ticketComments, type TicketComment } from './core/ticket/comments.ts';
import { withoutWorkUnderWay } from './core/ticket/older-build.ts';
import type { CardStory } from './core/ticket/story.ts';

export type TicketWriter = { write(story: CardStory): Promise<void> };
type CommentAsRead = { id: string; heading: string; text: string };
type ProgressPart = { buildStarted: string; part: number; updatedAt: string; lines: string[] };

const START = `${MARKER} `;
const ROOM = COMMENT_MAX - START.length;
const NOTHING_MORE = 'There is nothing more in this part.';
const REFUSED_FOR_GOOD: readonly number[] = [400, 404, 413, 415, 422];
const NOT_OURS_OR_GONE: readonly number[] = [403, 404];

export function ticketWriter(board: Board, cardId: string, secrets: () => string[]): TicketWriter {
  let knowsTheCard = false;
  let idsByHeading = new Map<string, string[]>();
  const writtenTexts = new Map<string, string>();
  let asRead: CommentAsRead[] = [];

  async function readCard(): Promise<void> {
    const comments = await board.comments({ id: cardId });
    idsByHeading = idsByFirstLine(comments);
    writtenTexts.clear();
    // A comment that stays the same is not written again, so its time says when it last changed.
    asRead = comments.flatMap(withoutMarker);
    for (const { id, heading, text } of asRead) {
      const isOnlyOne = isDeepStrictEqual(idsByHeading.get(heading), [id]);
      if (isOnlyOne) writtenTexts.set(heading, text);
    }
    knowsTheCard = true;
  }

  async function editOurs({ heading, text }: TicketComment): Promise<boolean> {
    // An edit whose answer is lost may still have been made.
    writtenTexts.delete(heading);
    for (const id of idsByHeading.get(heading) ?? []) {
      if (await tryToEdit(board, id, text)) {
        idsByHeading.set(heading, [id]);
        writtenTexts.set(heading, text);
        return true;
      }
    }
    idsByHeading.delete(heading);
    return false;
  }

  async function make({ heading, text }: TicketComment): Promise<void> {
    // A comment whose answer is lost may still be on the card, so the next write reads the card again.
    knowsTheCard = false;
    const { id } = await board.comment(cardId, text);
    knowsTheCard = true;
    idsByHeading.set(heading, [id]);
    writtenTexts.set(heading, text);
  }

  const isWritten = ({ heading, text }: TicketComment) => writtenTexts.get(heading) === text;

  return {
    async write(story) {
      const comments = ticketComments(redactedStory(story, secrets()), ROOM);
      if (!knowsTheCard) await readCard();
      for (const comment of comments) {
        if (!isWritten(comment) && !(await editOurs(comment))) await make(comment);
      }
      for (const comment of emptiedParts(comments, [...idsByHeading.keys()])) {
        if (!isWritten(comment)) await editOurs(comment);
      }
      // Last, as temper can be killed in between, and the older PROGRESS then still says where the card is.
      await correctOlderBuilds(board, asRead, story);
    },
  };
}

export function isKaneoFailure(err: unknown): err is KaneoError | UploadRefused | BotLoginError {
  return err instanceof KaneoError || err instanceof UploadRefused || err instanceof BotLoginError;
}

export function refusedForGood(err: unknown): boolean {
  return isKaneoFailure(err) && REFUSED_FOR_GOOD.includes(err.status);
}

// Redacted before it is cut into parts: half a secret would not be recognised.
export function redactedStory(story: CardStory, secrets: string[]): CardStory {
  const forms = withJsonForms(secrets);
  return JSON.parse(
    JSON.stringify(story, (_key, value: unknown) => (typeof value === 'string' ? redact(value, forms) : value)),
  );
}

// Null when temper never wrote one, or when a part of it is missing.
export function progressOnCard(comments: readonly Comment[], botId: string): string[] | null {
  const parts = [...new Map(partsOfNewestBuild(comments, botId).map((one) => [one.part, one])).values()]
    .filter(({ lines }) => !lines.includes(NOTHING_MORE))
    .toSorted((a, b) => a.part - b.part);
  if (parts.length === 0 || parts.some(({ part }, index) => part !== index + 1)) return null;
  return parts.flatMap(({ lines }) => lines);
}

export function progressChangedAt(comments: readonly Comment[], botId: string): number | null {
  const last = partsOfNewestBuild(comments, botId).at(-1);
  return last === undefined ? null : Date.parse(last.updatedAt);
}

function partsOfNewestBuild(comments: readonly Comment[], botId: string): ProgressPart[] {
  const written = comments.filter(({ userId }) => userId === botId).flatMap(progressPart);
  const newestBuild = written
    .map(({ buildStarted }) => buildStarted)
    .toSorted()
    .at(-1);
  return written
    .filter(({ buildStarted }) => buildStarted === newestBuild)
    .toSorted((a, b) => a.updatedAt.localeCompare(b.updatedAt));
}

function progressPart({ content, updatedAt = '' }: Comment): ProgressPart[] {
  if (!content.startsWith(START)) return [];
  const [firstLine, ...rest] = content.slice(START.length).split('\n');
  const heading = progressHeading(firstLine);
  // An empty line stands between the explanation and what it explains.
  return heading === null ? [] : [{ ...heading, updatedAt, lines: rest.slice(rest.indexOf('') + 1) }];
}

function withoutMarker({ id, content }: Comment): CommentAsRead[] {
  if (!content.startsWith(START)) return [];
  const text = content.slice(START.length);
  return [{ id, heading: text.split('\n')[0], text }];
}

function idsByFirstLine(comments: readonly Comment[]): Map<string, string[]> {
  const ids = new Map<string, string[]>();
  for (const { id, content } of comments) {
    if (!content.startsWith(START)) continue;
    const [firstLine] = content.slice(START.length).split('\n');
    ids.set(firstLine, [...(ids.get(firstLine) ?? []), id]);
  }
  return ids;
}

// Kaneo lets only its author edit a comment, which tells temper's from one a person started with the same line.
async function tryToEdit(board: Board, id: string, text: string): Promise<boolean> {
  try {
    await board.editComment(id, text);
    return true;
  } catch (err) {
    if (err instanceof KaneoError && NOT_OURS_OR_GONE.includes(err.status)) return false;
    throw err;
  }
}

// By id, as somebody can have copied one. One that Kaneo refuses is not tried again.
async function correctOlderBuilds(board: Board, asRead: CommentAsRead[], story: CardStory): Promise<void> {
  for (const comment of asRead) {
    const corrected = withoutWorkUnderWay(comment.heading, comment.text, story);
    if (corrected === comment.text) continue;
    await editUnlessRefused(board, comment.id, corrected);
    comment.text = corrected;
  }
}

async function editUnlessRefused(board: Board, id: string, text: string): Promise<void> {
  try {
    await tryToEdit(board, id, text);
  } catch (err) {
    if (!refusedForGood(err)) throw err;
  }
}

function emptiedParts(comments: readonly TicketComment[], headingsOnCard: readonly string[]): TicketComment[] {
  const needed = new Set(comments.map(({ heading }) => heading));
  return headingsOnCard
    .filter((line) => !needed.has(line) && comments.some(({ heading }) => isLaterPartOf(heading, line)))
    .map((heading) => ({ heading, text: `${heading}\n${NOTHING_MORE}` }));
}
