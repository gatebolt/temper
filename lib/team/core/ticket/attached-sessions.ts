import { MAX_RECORD_PARTS } from '../../../record-parts.ts';
import { withoutFencedBlocksOrComments } from '../markdown.ts';
import { attachedLink, reportsHeading } from './comments.ts';
import type { Link } from './story.ts';

export type AttachedSession = { id: string; readableRecord: Link[]; parts: number; missingParts: number[] };

type LogFile = { id: string; link: Link; part: number; parts: number; isReadable: boolean };

const LOG_FILE =
  /^(?<id>[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.(?<kind>log|jsonl)(?:\.part(?<part>\d+)of(?<parts>\d+))?\.(?:md|gz)$/;

// The sessions whose logs the REPORTS among `comments` link, in the order they ran.
export function attachedSessions(comments: readonly string[]): AttachedSession[] {
  const links = reportsInOrder(comments).flatMap(attachedLinks);
  const logFiles = withoutRepeats(links).flatMap(logFileOf);
  const ids = [...new Set(logFiles.map(({ id }) => id))];
  return ids.map((id) => ({ id, ...recordIn(logFiles.filter((file) => file.id === id && file.isReadable)) }));
}

function recordIn(files: readonly LogFile[]): Omit<AttachedSession, 'id'> {
  const parts = files[0]?.parts ?? 0;
  const attached = new Set(files.map(({ part }) => part));
  return {
    readableRecord: files.toSorted((a, b) => a.part - b.part).map(({ link }) => link),
    parts,
    missingParts: Array.from({ length: parts }, (_, i) => i + 1).filter((part) => !attached.has(part)),
  };
}

function reportsInOrder(comments: readonly string[]): string[] {
  return comments
    .flatMap((text) => {
      const heading = reportsHeading(text.split('\n')[0]);
      return heading === null ? [] : [{ ...heading, text }];
    })
    .toSorted((a, b) => a.buildStarted.localeCompare(b.buildStarted) || a.part - b.part)
    .map(({ text }) => text);
}

// What a role wrote is in a fence, and can look like a link that temper made.
function attachedLinks(text: string): Link[] {
  const lines = withoutFencedBlocksOrComments(text.split('\n'));
  if ('refused' in lines) return [];
  return lines.map(attachedLink).filter((link) => link !== null);
}

function withoutRepeats(links: readonly Link[]): Link[] {
  return [...new Map(links.map((link) => [link.url, link])).values()];
}

function logFileOf(link: Link): LogFile[] {
  const { id, kind, part = 1, parts = 1 } = LOG_FILE.exec(link.name)?.groups ?? {};
  const isReadable = kind === 'log';
  if (id === undefined || (isReadable && Number(parts) > MAX_RECORD_PARTS)) return [];
  return [{ id, link, part: Number(part), parts: Number(parts), isReadable }];
}
