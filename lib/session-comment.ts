import { COMMENT_MAX, MARKER } from './board.ts';
import type { KeyRecord } from './keys.ts';
import { summaryLines } from './session-record.ts';
import type { Summary } from './session-record.ts';

// `readable`: why the readable record is not attached.
export type Transcript = { links?: { name: string; url: string }[]; note?: string; readable?: string };

// Kaneo counts the marker and the space after it.
const ROOM = COMMENT_MAX - MARKER.length - 1;
const MORE = '(more in the readable record)';
const CUT_TO_FIT = '(cut to fit)';
const READABLE_NAME = /\.log\.(?:part\d+of\d+\.)?md$/;
const iso = (ms: number | string) => new Date(ms).toISOString();

function keyLine(k: KeyRecord) {
  return `Keys: ${k.name} (id ${k.id}, starts ${k.start}) ${iso(k.createdAt)} → ${k.deletedAt == null ? 'not deleted' : iso(k.deletedAt)}`;
}

type Cut = { maxTimeline?: number; maxSilences?: number };

// `attached`: the readable record is linked, so what the summary leaves out can be found there.
function summaryBlock(summary: Summary | null | undefined, cut: Cut, attached: boolean) {
  if (!summary || !(summary.slowest.length || summary.silences.length || summary.timeline.length)) return [];
  const lines = summaryLines(summary, { timeZone: 'UTC', ...cut }).filter((l) => l !== '## Summary');
  const cutShort = (cut.maxTimeline ?? Infinity) < summary.timeline.length || (cut.maxSilences ?? Infinity) < summary.silences.length;
  return ['Summary:', '```', ...lines, '```', ...(cutShort ? [attached ? MORE : CUT_TO_FIT] : [])];
}

function transcriptLine(transcript?: Transcript | null) {
  const readable = transcript?.readable ? `; readable record not attached — ${transcript.readable}` : '';
  if (transcript?.links?.length) return `Transcript: ${transcript.links.map((l) => `[${l.name}](${l.url})`).join(', ')}${readable}`;
  return `Transcript: ${transcript?.note ?? 'none found'}`;
}

// The lines a role session's comment carries below its own: the versions it ran with, a mid-session update, its
// summary, the Kaneo keys it held and where its transcript is. Fitted to the room left: the summary gives way first.
export function sessionNotes({ versions, warning, keys = [], transcript, summary, room = ROOM }: {
  versions?: string; warning?: string | null; keys?: KeyRecord[]; transcript?: Transcript | null;
  summary?: Summary | null; room?: number;
}) {
  const attached = !transcript?.readable && !!transcript?.links?.some((l) => READABLE_NAME.test(l.name));
  const render = (cut: Cut) => [
    ...summaryBlock(summary, cut, attached),
    ...(versions ? [versions] : []),
    ...(warning ? [warning] : []),
    ...(keys.length ? keys.map(keyLine) : ['Keys: none']),
    transcriptLine(transcript),
  ];
  let cut: Cut = {};
  let lines = render(cut);
  const fits = () => lines.join('\n').length <= room;
  for (let n = (summary?.timeline.length ?? 0) - 1; n >= 0 && !fits(); n--) lines = render(cut = { ...cut, maxTimeline: n });
  for (let n = (summary?.silences.length ?? 0) - 1; n >= 0 && !fits(); n--) lines = render(cut = { ...cut, maxSilences: n });
  return lines;
}
